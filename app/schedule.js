// Course schedule import and day planning.
//
// Quest text: the approach follows UW Flow's schedule parser (github.com/UWFlow/uwflow,
// flow/api/parse/schedule, MIT licence): the student copies their whole "My Class Schedule" page
// in Quest and pastes it; each class starts at a class-number line ("(4896)" or "4896") and
// rooms are lines like "MC 2038". UW Flow looks the class numbers up in its database; we have
// no database, so we also read the course code, the component and the days/times lines.
// Both Quest layouts are handled: the "weekly" list (course line, class number, description,
// times, rooms) and the "list view" table (Class Nbr, Section, Component, Days & Times, Room, ...).
//
// Calendar files (.ics) exported by schedule tools are read too: SUMMARY, LOCATION, DTSTART/DTEND, RRULE BYDAY.
//
// Browser global `UWSchedule`; Node `require`.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./routing.js"));
  else root.UWSchedule = factory(root.UWRouting);
})(typeof self !== "undefined" ? self : this, function (UWRouting) {
  const DAYS = ["M", "T", "W", "Th", "F", "Sa", "Su"];
  const DAY_NAMES = { M: "Monday", T: "Tuesday", W: "Wednesday", Th: "Thursday", F: "Friday", Sa: "Saturday", Su: "Sunday" };
  const COMPONENTS = "LEC|TUT|LAB|SEM|TST|PRA|STU|CLN|ESS|FLD|DIS|OLN|PRJ|RDG|WRK|WSP|ORL|CLI";

  const RE = {
    term: /(Spring|Fall|Winter)\s+(\d{4})/,
    // "ME 235-001", "MSCI 200A-001", "CO 487 - Applied Cryptography"
    course: /^([A-Z]{2,6})\s?(\d{2,3}[A-Z]?)(?:-(\d{3}))?(?:\s+-\s+(.+))?$/,
    classNumber: /^\(?(\d{4,5})\)?$/,
    section: /^\d{3}$/,
    component: new RegExp("^(" + COMPONENTS + ")$"),
    componentInText: new RegExp("\\((" + COMPONENTS + ")\\)\\s*$"),
    // "TTh 2:30PM - 3:50PM", "MWF 10:30AM - 11:20AM", "Th 14:30 - 15:50"
    time: /^((?:Th|Su|Sa|M|T|W|F|S)+)\s+(\d{1,2}:\d{2}\s*(?:AM|PM)?)\s*-\s*(\d{1,2}:\d{2}\s*(?:AM|PM)?)$/i,
    // building code (letters/digits, at least one letter) + room number; or TBA / online
    room: /^([A-Z0-9]*[A-Z][A-Z0-9]*)\s+(\d+[A-Z]?)$|^(TBA|ONLN - Online|ONLINE)$/
  };

  // Quest building codes that differ from the tunnel map's codes
  const BUILDING_ALIASES = { LIB: "DP", "DP": "DP", PHYS: "PHY", "EV-1": "EV1", "EV-2": "EV2", "EV-3": "EV3" };

  function toMinutes(s) {
    const m = String(s).trim().toUpperCase().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/);
    if (!m) return null;
    let h = +m[1];
    const min = +m[2];
    if (m[3] === "PM" && h !== 12) h += 12;
    if (m[3] === "AM" && h === 12) h = 0;
    return h * 60 + min;
  }

  function formatTime(minutes) {
    const h = Math.floor(minutes / 60), m = minutes % 60, ap = h >= 12 ? "PM" : "AM";
    return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${ap}`;
  }

  function splitDays(s) {
    return (s.match(/Th|Su|Sa|M|T|W|F|S/g) || []).map(d => (d === "S" ? "Sa" : d));
  }

  function buildingOf(room) {
    if (!room) return null;
    const m = room.trim().toUpperCase().match(/^([A-Z0-9-]*[A-Z][A-Z0-9-]*)\s+\d/);
    if (!m) return null;
    return BUILDING_ALIASES[m[1]] || m[1];
  }

  // ---------------------------------------------------------------- Quest text
  function parseQuest(text) {
    const src = String(text || "").replace(/\r/g, "");
    const lines = src.split("\n").map(l => l.replace(/\s+/g, " ").trim()).filter(Boolean);
    const termMatch = src.match(RE.term);
    const classes = [];
    let course = null, block = null;

    const flush = () => {
      if (!block) return;
      if (block.times.length) {
        const seen = new Set();
        block.meetings = block.times.map((t, i) => {
          const room = block.rooms[i] || block.rooms[block.rooms.length - 1] || "TBA";
          return { days: t.days, start: t.start, end: t.end, room, building: buildingOf(room) };
        }).filter(m => {                               // Quest repeats rows for multi-date labs
          const k = [m.days.join(""), m.start, m.end, m.room].join("|");
          return !seen.has(k) && seen.add(k);
        });
        delete block.times; delete block.rooms;
        classes.push(block);
      }
      block = null;
    };

    for (const line of lines) {
      const cm = line.match(RE.course);
      if (cm && !RE.room.test(line)) {
        flush();
        course = { code: `${cm[1]} ${cm[2]}`, section: cm[3] || null, title: cm[4] || null };
        continue;
      }
      const nm = line.match(RE.classNumber);
      if (nm) {
        flush();
        block = { course: course ? course.code : "Unknown course", title: course ? course.title : null,
          classNumber: +nm[1], section: course ? course.section : null, component: null, times: [], rooms: [] };
        if (course) course.section = null;           // a section from the course line belongs to this block only
        continue;
      }
      if (!block) continue;
      if (RE.section.test(line) && !block.section && !block.times.length) { block.section = line; continue; }
      if (RE.component.test(line) && !block.component) { block.component = line; continue; }
      const inText = line.match(RE.componentInText);
      if (inText && !block.component) { block.component = inText[1]; if (!block.title) block.title = line.replace(RE.componentInText, "").trim(); continue; }
      const tm = line.match(RE.time);
      if (tm) {
        const start = toMinutes(tm[2]), end = toMinutes(tm[3]);
        if (start != null && end != null) block.times.push({ days: splitDays(tm[1]), start, end });
        continue;
      }
      if (/^TBA$/i.test(line) && !block.times.length) continue;   // "TBA" days/times with no room
      if (RE.room.test(line)) { block.rooms.push(line); continue; }
    }
    flush();
    return { source: "quest", term: termMatch ? `${termMatch[1]} ${termMatch[2]}` : null, classes };
  }

  // ---------------------------------------------------------------- iCalendar
  const ICS_DAYS = { MO: "M", TU: "T", WE: "W", TH: "Th", FR: "F", SA: "Sa", SU: "Su" };
  function parseIcs(text) {
    const unfolded = String(text || "").replace(/\r/g, "").replace(/\n[ \t]/g, "");
    const classes = [];
    for (const ev of unfolded.split("BEGIN:VEVENT").slice(1)) {
      const body = ev.split("END:VEVENT")[0];
      const field = name => { const m = body.match(new RegExp("^" + name + "(?:;[^:\\n]*)?:(.*)$", "m")); return m ? m[1].trim() : null; };
      const unescape = s => (s || "").replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\n/gi, " ").replace(/\\\\/g, "\\");
      const start = field("DTSTART"), end = field("DTEND");
      const hm = s => { const m = (s || "").match(/T(\d{2})(\d{2})/); return m ? +m[1] * 60 + +m[2] : null; };
      if (hm(start) == null || hm(end) == null) continue;
      const rrule = field("RRULE") || "";
      const byday = (rrule.match(/BYDAY=([A-Z,]+)/) || [])[1];
      let days = byday ? byday.split(",").map(d => ICS_DAYS[d.slice(-2)]).filter(Boolean) : [];
      if (!days.length) {
        const m = (start || "").match(/(\d{4})(\d{2})(\d{2})/);
        if (m) days = [["Su", "M", "T", "W", "Th", "F", "Sa"][new Date(+m[1], +m[2] - 1, +m[3]).getDay()]];
      }
      const summary = unescape(field("SUMMARY"));
      const room = unescape(field("LOCATION")).trim() || "TBA";
      const cm = summary.match(/([A-Z]{2,6})\s?(\d{2,3}[A-Z]?)/);
      const comp = summary.match(new RegExp("\\b(" + COMPONENTS + ")\\b"));
      classes.push({ course: cm ? `${cm[1]} ${cm[2]}` : summary || "Event", title: summary, classNumber: null, section: null,
        component: comp ? comp[1] : null,
        meetings: [{ days, start: hm(start), end: hm(end), room, building: buildingOf(room) }] });
    }
    return { source: "ics", term: null, classes };
  }

  // Detect the format and parse
  function parse(text) {
    if (/BEGIN:VCALENDAR/.test(text || "")) return parseIcs(text);
    return parseQuest(text);
  }

  // ---------------------------------------------------------------- planning
  // Every meeting on one weekday, in time order
  function meetingsOn(schedule, day) {
    const list = [];
    for (const c of schedule.classes) for (const m of c.meetings) {
      if (m.days.includes(day)) list.push({ course: c.course, component: c.component, title: c.title, ...m });
    }
    return list.sort((a, b) => a.start - b.start || a.end - b.end);
  }

  function daysUsed(schedule) {
    const used = new Set();
    for (const c of schedule.classes) for (const m of c.meetings) for (const d of m.days) used.add(d);
    return DAYS.filter(d => used.has(d));
  }

  // Walking plan between consecutive classes on one day.
  // Each step: { from, to, meeting (the next class), gap (minutes free), route | null, tight, reason }
  function planDay(graph, schedule, day, model) {
    const meetings = meetingsOn(schedule, day);
    const steps = [];
    const known = m => m.building && graph.adj[m.building] && !graph.closed(m.building);
    for (let i = 1; i < meetings.length; i++) {
      const prev = meetings[i - 1], next = meetings[i];
      const gap = next.start - prev.end;
      const step = { from: prev, to: next, gap, route: null, tight: false, reason: null };
      if (!prev.building || !next.building) step.reason = "Room to be announced";
      else if (prev.building === next.building) step.reason = "Same building";
      else if (!known(prev) || !known(next)) step.reason = `${known(prev) ? next.building : prev.building} is not on the tunnel map`;
      else {
        step.route = UWRouting.route(graph, prev.building, next.building, model);
        if (!step.route) step.reason = "No route found";
        else step.tight = step.route.minutes > gap;
      }
      steps.push(step);
    }
    const buildings = [...new Set(meetings.map(m => m.building).filter(Boolean))];
    return { day, meetings, steps, buildings,
      offMap: buildings.filter(b => !graph.adj[b]),
      tree: UWRouting.spanningTree(graph, buildings.filter(b => graph.adj[b]), model) };
  }

  return { DAYS, DAY_NAMES, parse, parseQuest, parseIcs, buildingOf, toMinutes, formatTime, splitDays, meetingsOn, daysUsed, planDay };
});
