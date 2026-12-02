const test = require("node:test");
const assert = require("node:assert/strict");
const { S, R, SAMPLE, graph } = require("./helpers.js");

// Quest "list view" layout: a course title line, then a table row per component
const LIST_VIEW = `Winter 2026 | Undergraduate | University of Waterloo
CS 341 - Algorithms
Status	Units	Grading	Deadlines
Enrolled
0.50
Class Nbr	Section	Component	Days & Times	Room	Instructor	Start/End Date
5867
001
LEC
MW 8:30AM - 9:50AM
MC 2017
A. Person
06/01/2026 - 07/04/2026
9289
101
TUT
F 8:30AM - 9:20AM
DC 1351
Staff
06/01/2026 - 07/04/2026
6394
201
TST
T 7:00PM - 8:50PM
TBA
Staff
24/02/2026 - 24/02/2026
CO 487 - Applied Cryptography
Class Nbr	Section	Component	Days & Times	Room	Instructor	Start/End Date
5211
001
LEC
TTh 4:00PM - 5:20PM
RCH 101
B. Person
06/01/2026 - 07/04/2026
`;

const ICS = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
SUMMARY:CS 246 LEC 002
LOCATION:MC 2065
DTSTART;TZID=America/Toronto:20260105T103000
DTEND;TZID=America/Toronto:20260105T112000
RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=20260407T000000Z
END:VEVENT
BEGIN:VEVENT
SUMMARY:MATH 239 LEC 001
LOCATION:E7 4053
DTSTART;TZID=America/Toronto:20260105T113000
DTEND;TZID=America/Toronto:20260105T122000
RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR
END:VEVENT
END:VCALENDAR`;

test("times and days parse", () => {
  assert.equal(S.toMinutes("2:30PM"), 870);
  assert.equal(S.toMinutes("12:00PM"), 720);
  assert.equal(S.toMinutes("12:10AM"), 10);
  assert.equal(S.toMinutes("14:30"), 870);
  assert.deepEqual(S.splitDays("TTh"), ["T", "Th"]);
  assert.deepEqual(S.splitDays("MWF"), ["M", "W", "F"]);
  assert.equal(S.formatTime(870), "2:30 PM");
});

test("room strings map to building codes", () => {
  assert.equal(S.buildingOf("MC 2038"), "MC");
  assert.equal(S.buildingOf("E7 4053"), "E7");
  assert.equal(S.buildingOf("DC 1350A"), "DC");
  assert.equal(S.buildingOf("TBA"), null);
  assert.equal(S.buildingOf("ONLN - Online"), null);
});

test("the weekly Quest layout (sample schedule) parses", () => {
  const s = S.parse(SAMPLE);
  assert.equal(s.term, "Winter 2026");
  assert.equal(s.classes.length, 8);
  const cs = s.classes.find(c => c.classNumber === 5123);
  assert.equal(cs.course, "CS 246");
  assert.equal(cs.section, "002");
  assert.equal(cs.component, "LEC");
  assert.deepEqual(cs.meetings, [{ days: ["M", "W", "F"], start: 630, end: 680, room: "MC 2065", building: "MC" }]);
  assert.deepEqual(S.daysUsed(s), ["M", "T", "W", "Th", "F"]);
});

test("the list-view Quest layout parses, including TBA rooms", () => {
  const s = S.parse(LIST_VIEW);
  assert.equal(s.classes.length, 4);
  assert.deepEqual(s.classes.map(c => [c.course, c.section, c.component, c.meetings[0].building]), [
    ["CS 341", "001", "LEC", "MC"], ["CS 341", "101", "TUT", "DC"], ["CS 341", "201", "TST", null], ["CO 487", "001", "LEC", "RCH"]
  ]);
  assert.deepEqual(s.classes[3].meetings[0].days, ["T", "Th"]);
});

test("calendar (.ics) files parse", () => {
  const s = S.parse(ICS);
  assert.equal(s.source, "ics");
  assert.equal(s.classes.length, 2);
  assert.deepEqual(s.classes[0].meetings[0], { days: ["M", "W", "F"], start: 630, end: 680, room: "MC 2065", building: "MC" });
  assert.equal(s.classes[1].course, "MATH 239");
});

test("text with no classes gives an empty schedule, not an error", () => {
  assert.deepEqual(S.parse("hello world").classes, []);
  assert.deepEqual(S.parse("").classes, []);
});

test("day plan routes between consecutive classes and flags tight transfers", () => {
  const s = S.parse(SAMPLE), model = R.costModel("weather", { weather: "clear", time: "day" });
  const wed = S.planDay(graph, s, "W", model);
  assert.deepEqual(wed.meetings.map(m => m.course), ["CS 246", "MATH 239", "CS 246", "SPCOM 223"]);
  assert.deepEqual(wed.steps.map(st => [st.from.building, st.to.building]), [["MC", "E7"], ["E7", "STC"], ["STC", "HH"]]);
  for (const st of wed.steps) assert.ok(st.route, `${st.from.building} → ${st.to.building}`);
  // a 10-minute gap with a longer walk is tight
  const tight = S.planDay(graph, { classes: [
    { course: "A", meetings: [{ days: ["M"], start: 600, end: 650, room: "EXP 1", building: "EXP" }] },
    { course: "B", meetings: [{ days: ["M"], start: 655, end: 700, room: "HH 1", building: "HH" }] }
  ] }, "M", model);
  assert.equal(tight.steps[0].tight, true);
});

test("day plan explains classes it cannot route", () => {
  const s = S.parse(SAMPLE), model = R.costModel("shortest");
  const mon = S.planDay(graph, s, "M", model);
  const opt = mon.steps.find(st => st.to.building === "OPT" || st.from.building === "OPT");
  assert.ok(opt && !opt.route && /not on the tunnel map/.test(opt.reason));
  assert.deepEqual(mon.offMap, ["OPT"]);
  assert.ok(mon.tree.edges.length >= 1);
});
