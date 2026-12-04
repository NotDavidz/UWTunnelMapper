// UI wiring for the tunnel mapper: search fields, the pop-up panel (directions and classes), the status bar,
// location, weather and legacy mode.
(function () {
  const $ = sel => document.querySelector(sel);
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const store = {
    get: k => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} }
  };

  const data = window.CAMPUS_DATA, net = window.UWNetwork, W = window.UWWeather, R = window.UWRouting, S = window.UWSchedule, L = window.UWLocate;
  const graph = R.createGraph(data, net);
  const NICE_FACTOR = 1.1;                                 // at or below this outdoor weight, it counts as good walking weather
  const nameOf = c => (data.codes[c] && data.codes[c].name) || (graph.places[c] && graph.places[c].name) || c;
  const query = new URLSearchParams(location.search);
  const phone = matchMedia("(max-width: 820px)");
  const fmtM = m => m >= 1000 ? (m / 1000).toFixed(1) + " km" : Math.round(m) + " m";

  const state = {
    live: null,                                            // conditions from the weather service
    override: { weather: "auto", time: "auto" },
    conditions: { weather: "clear", time: W.timeFromClock(new Date()) },
    mode: "weather",
    lastRoute: null,                                       // { start, end } of the shown route
    lastResult: null,                                      // the route itself
    schedule: null, day: null, scheduleView: "day",
    loc: null, locError: null                              // { xy, acc } from the GPS, when turned on
  };

  // ------------------------------------------------------------------ map
  const map = UWMap.createMap($("#map"), data, graph, { onPick: pickBuilding, floorShort: net.floorShort, animate: query.get("noanim") !== "1" });
  $("#zoom-in").onclick = () => map.zoomIn();
  $("#zoom-out").onclick = () => map.zoomOut();
  $("#zoom-fit").onclick = () => map.fit();

  // suggestions: buildings, then transit stops
  $("#building-list").innerHTML = [...graph.codes.filter(c => !graph.closed(c)), ...graph.placeCodes]
    .map(c => `<option value="${c}">${esc(nameOf(c))}</option>`).join("");

  // ------------------------------------------------------------------ conditions
  function currentModel() { return R.costModel(state.mode, state.conditions); }

  function setConditions(next) {
    const c = W.normalize({ ...state.conditions, ...next });
    state.conditions = { ...state.conditions, ...c };
    document.body.dataset.weather = c.weather;
    document.body.dataset.time = c.time;
    $("#wx-icon").textContent = W.icon(c);
    $("#wx-label").textContent = W.describe(c);
    const live = state.live && state.override.weather === "auto";
    const manual = state.override.weather !== "auto" || state.override.time !== "auto";
    $("#wx-temp").textContent = live && Number.isFinite(state.live.tempC) ? `${Math.round(state.live.tempC)}°C` : "";
    const chipEl = $("#wx-chip");
    chipEl.classList.toggle("manual", manual);
    chipEl.title = manual ? "Conditions set by hand. Click to change or go back to live weather."
      : state.live ? "Live weather from Open-Meteo. Click to set conditions by hand."
      : "Live weather is unavailable; using clear weather and your clock. Click to set conditions by hand.";
    const f = W.outdoorFactor(c);
    $("#wx-explain").textContent = f > NICE_FACTOR
      ? `Weather-aware routes count each metre outdoors as ${f}× a metre inside, so they stay in the tunnels unless going out saves a lot.`
      : `Good walking weather: outdoor metres count only ${f}×, so weather-aware routes go outside when it is clearly shorter.`;
    rerender();
  }

  function applyOverride() {
    const o = state.override, live = state.live || { weather: "clear", time: W.timeFromClock(new Date()) };
    setConditions({ weather: o.weather === "auto" ? live.weather : o.weather, time: o.time === "auto" ? live.time : o.time });
  }

  async function loadLiveWeather() {
    try {
      const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), 6000);
      const res = await fetch(W.API_URL, { signal: ctrl.signal });
      clearTimeout(t);
      if (!res.ok) throw new Error(res.status);
      state.live = W.fromOpenMeteo((await res.json()).current);
    } catch {
      state.live = null;
    }
    applyOverride();
  }

  // weather popover
  const chip = $("#wx-chip"), pop = $("#wx-popover");
  chip.onclick = () => { pop.hidden = !pop.hidden; chip.setAttribute("aria-expanded", String(!pop.hidden)); };
  document.addEventListener("click", e => { if (!pop.hidden && !pop.contains(e.target) && !chip.contains(e.target)) { pop.hidden = true; chip.setAttribute("aria-expanded", "false"); } });
  $("#wx-weather").onchange = e => { state.override.weather = e.target.value; applyOverride(); };
  $("#wx-time").onchange = e => { state.override.time = e.target.value; applyOverride(); };

  // ------------------------------------------------------------------ search fields
  const startIn = $("#start"), endIn = $("#end"), msg = $("#field-msg");

  function check(input) {
    const v = input.value.trim().toUpperCase().split(/\s/)[0];
    let ok = false, problem = "";
    if (!v) { /* empty */ }
    else if (!graph.adj[v]) problem = `${v} is not a building or stop on the map`;
    else if (graph.closed(v)) problem = `${v} is closed right now`;
    else ok = true;
    input.parentElement.classList.toggle("invalid", !!problem);
    input.parentElement.classList.toggle("valid", ok);
    input.parentElement.querySelector(".field-clear").hidden = !input.value;
    return { code: ok ? v : null, problem };
  }
  function validate() {
    const a = check(startIn), b = check(endIn);
    let text = a.problem || b.problem;
    if (!text && a.code && b.code && a.code === b.code) text = "Start and destination are the same";
    msg.textContent = text;
    msg.hidden = !text;
    return { a: a.code, b: b.code };
  }
  // find the route as soon as both fields hold valid, different places
  let typingTimer = null;
  const autoRoute = () => {
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => {
      const { a, b } = validate();
      if (a && b && a !== b && !(state.lastRoute && state.lastRoute.start === a && state.lastRoute.end === b)) findRoute(a, b);
    }, 250);
  };
  startIn.addEventListener("input", () => { validate(); autoRoute(); });
  endIn.addEventListener("input", () => { validate(); autoRoute(); });
  $("#route-form").addEventListener("submit", e => {
    e.preventDefault();
    const { a, b } = validate();
    if (a && b && a !== b) findRoute(a, b);
    else if (document.activeElement === startIn) endIn.focus();
  });
  for (const btn of document.querySelectorAll(".field-clear")) btn.onclick = () => {
    $("#" + btn.dataset.for).value = "";
    validate();
    if (state.lastRoute) clearRoute(false);
    $("#" + btn.dataset.for).focus();
  };
  $("#swap").onclick = () => { [startIn.value, endIn.value] = [endIn.value, startIn.value]; const { a, b } = validate(); if (a && b && a !== b) findRoute(a, b); };

  function pickBuilding(code) {
    if (!startIn.value || (startIn.value && endIn.value)) {
      if (startIn.value && endIn.value) { startIn.value = code; endIn.value = ""; }
      else startIn.value = code;
    } else endIn.value = code;
    const { a, b } = validate();
    if (a && b && a !== b) findRoute(a, b);
    else if (state.lastRoute) clearRoute(false);
  }

  function clearRoute(clearFields = true) {
    if (clearFields) { startIn.value = ""; endIn.value = ""; }
    validate();
    state.lastRoute = null;
    state.lastResult = null;
    $("#route-result").innerHTML = "";
    map.clearRoute();
    history.replaceState(null, "", location.pathname + queryString({ from: null, to: null }));
    expandStatus(false);
    updateStatus();
  }
  $("#clear-both").onclick = () => { clearRoute(); startIn.focus(); };

  function queryString(changes) {
    const q = new URLSearchParams(location.search);
    for (const k in changes) changes[k] == null ? q.delete(k) : q.set(k, changes[k]);
    const s = q.toString();
    return s ? "?" + s : "";
  }

  // route preference: a slider with three stops, from most indoor to most direct
  const MODE_ORDER = ["indoor", "weather", "shortest"];
  const slider = $("#mode-slider");
  function setMode(mode, redraw = true) {
    state.mode = MODE_ORDER.includes(mode) ? mode : "weather";
    slider.value = String(MODE_ORDER.indexOf(state.mode));
    slider.setAttribute("aria-valuetext", R.MODES[state.mode]);
    slider.parentElement.style.setProperty("--pos", MODE_ORDER.indexOf(state.mode) / 2);
    for (const b of document.querySelectorAll(".mode-labels button")) b.classList.toggle("on", b.dataset.mode === state.mode);
    if (redraw) rerender();
  }
  slider.addEventListener("input", () => setMode(MODE_ORDER[+slider.value]));
  for (const b of document.querySelectorAll(".mode-labels button")) b.onclick = () => setMode(b.dataset.mode);

  // ------------------------------------------------------------------ directions
  const times = n => n === 1 ? "once" : n === 2 ? "twice" : `${n} times`;
  const floorName = f => net.floorName(f);

  function findRoute(a, b, quiet = false) {
    state.lastRoute = { start: a, end: b };
    history.replaceState(null, "", location.pathname + queryString({ from: a, to: b }));
    const model = currentModel();
    const r = R.route(graph, a, b, model);
    const out = $("#route-result");
    if (!r) {
      map.clearRoute();
      state.lastResult = null;
      out.innerHTML = `<div class="card card-error">No route between ${esc(a)} and ${esc(b)} (check closures).</div>`;
      updateStatus();
      return;
    }
    state.lastResult = r;
    // the full path opens out of the status bar on a computer; on a phone, tap the status bar for it
    if (!quiet && panelOpen()) closePanel(false);
    layoutInsets();
    map.showRoutes([r]);
    const shortest = R.route(graph, a, b, R.costModel("shortest"));
    const factor = model.outdoorFactor;
    let note = "";
    const extra = shortest ? r.distance - shortest.distance : 0;
    if (state.mode === "weather" && extra > 0 && r.outdoorDistance < shortest.outdoorDistance) {
      const why = factor > NICE_FACTOR ? `to keep you inside (${esc(W.describe(state.conditions).toLowerCase())})` : "but keeps you inside more";
      note = `Shortest walk is ${fmtM(shortest.distance)} with ${fmtM(shortest.outdoorDistance)} outdoors. This route is ${fmtM(extra)} longer ${why}.`;
    } else if (state.mode === "weather" && extra > 0 && r.timesOutside < shortest.timesOutside) {
      note = `Shortest walk is ${fmtM(shortest.distance)} but goes outside ${times(shortest.timesOutside)}. This route is ${fmtM(extra)} longer and goes outside ${times(r.timesOutside)}, so fewer stairs and doors.`;
    } else if (state.mode === "weather" && extra > 0 && r.floorsClimbed < shortest.floorsClimbed) {
      note = `Shortest walk is ${fmtM(shortest.distance)} but climbs ${shortest.floorsClimbed} floor${shortest.floorsClimbed === 1 ? "" : "s"}. This route is ${fmtM(extra)} longer with fewer stairs.`;
    } else if (state.mode === "weather" && factor <= NICE_FACTOR && r.outdoorDistance > 0) {
      note = "Nice out, so this route takes the outdoor shortcut. Pick “Stay inside” to avoid it.";
    } else if (state.mode === "indoor" && r.outdoorDistance > 0) {
      note = "There is no fully indoor way between these places, so this route goes outside as little as it can.";
    }
    // summary, one line of reasoning, then the path as a timeline
    const facts = [fmtM(r.distance), r.outdoorDistance ? `${fmtM(r.outdoorDistance)} outside` : "all indoors",
      r.floorsClimbed ? `${r.floorsClimbed} floor${r.floorsClimbed === 1 ? "" : "s"} of stairs` : ""].filter(Boolean);
    out.innerHTML = `
      <div class="card route-card">
        <div class="route-head">
          <span class="big">${r.minutes} min</span>
          <span class="route-facts">${facts.map(f => `<span>${esc(f)}</span>`).join("")}</span>
        </div>
        ${note ? `<p class="note">${note}</p>` : ""}
        <ol class="steps path">${stepsHtml(r)}</ol>
      </div>`;
    for (const li of out.querySelectorAll(".step[data-from]")) {
      const on = () => map.highlightLeg(li.dataset.from, li.dataset.to), off = () => map.highlightLeg(null, null);
      li.addEventListener("mouseenter", on); li.addEventListener("focus", on);
      li.addEventListener("mouseleave", off); li.addEventListener("blur", off);
    }
    updateStatus();
    if (!quiet && !phone.matches) expandStatus(true);         // on a computer the full path opens straight away
  }

  // The path as a timeline: one row per building (code, then its name on one line) and, between them, one
  // row per move (tunnel, bridge, outside, stairs) with an icon and its distance.
  function stepsHtml(r) {
    const climbs = [...r.climbs];
    const stop = (code, cls, note) => `
      <li class="step path-stop${cls}"><span class="path-mark" aria-hidden="true"></span>
        <span class="path-text"><b>${esc(code)}</b><span class="path-name">${esc(note || nameOf(code))}</span></span></li>`;
    const move = (cls, icon, main, extra, attrs = "") => `
      <li class="step path-move ${cls}"${attrs}><span class="path-mark" aria-hidden="true"></span>
        <span class="path-text"><span class="path-ico" aria-hidden="true">${icon}</span><span class="path-how">${main}</span>${extra ? `<span class="path-extra">${extra}</span>` : ""}</span></li>`;
    const stairsAt = code => {
      const i = climbs.findIndex(c => c.code === code);
      if (i < 0) return "";
      const c = climbs.splice(i, 1)[0], n = Math.abs(c.to - c.from);
      return move("step-stairs", c.to > c.from ? "⬆" : "⬇", `Stairs ${c.to > c.from ? "up" : "down"} ${n} floor${n === 1 ? "" : "s"}`, `${floorName(c.from)} to ${floorName(c.to)}`);
    };
    let html = stop(r.start, " path-start");
    r.legs.forEach((l, i) => {
      const nextOut = r.legs[i + 1] && r.legs[i + 1].kind === "outdoor";
      html += stairsAt(l.from);
      const attrs = ` tabindex="0" data-from="${l.from}" data-to="${l.to}"`;
      if (l.kind === "outdoor") {
        const intoStop = graph.isPlace(l.to), fromStop = graph.isPlace(l.from), prevOut = i > 0 && r.legs[i - 1].kind === "outdoor";
        const extra = [prevOut || fromStop ? "" : "out the door", nextOut || intoStop ? "" : "then back in"].filter(Boolean).join(", ");
        html += move("step-outdoor", "🚶", `Walk outside · ${fmtM(l.walk)}`, extra, attrs);
      } else {
        const known = l.fromFloor != null && l.toFloor != null;
        const kind = known && Math.max(l.fromFloor, l.toFloor) >= 2 ? "Bridge" : "Tunnel";
        html += move("step-tunnel", known && kind === "Bridge" ? "🌉" : known ? "🚇" : "🏛", `${known ? kind : "Indoors"} · ${fmtM(l.len)}`,
          known ? `${floorName(l.fromFloor)} to ${floorName(l.toFloor)}` : "", attrs);
      }
      const passing = l.kind === "outdoor" && nextOut;
      html += stop(l.to, l.to === r.end ? " path-end" : "", passing ? (graph.isPlace(l.to) ? "walk past the stop" : "walk past, or through the ground floor") : "");
    });
    return html;
  }

  // ------------------------------------------------------------------ schedule
  function loadSchedule(text, persist = true) {
    const parsed = S.parse(text);
    const box = $("#schedule-result");
    if (!parsed.classes.length) {
      state.schedule = null;
      box.innerHTML = `<div class="card card-error">No classes found. Copy the whole Class Schedule page from Quest (Ctrl+A, Ctrl+C) and paste it in, or upload an .ics file.</div>`;
      return;
    }
    state.schedule = parsed;
    if (persist) store.set("uwtm-schedule", text);
    const days = S.daysUsed(parsed);
    const today = ["Su", "M", "T", "W", "Th", "F", "Sa"][new Date().getDay()];
    state.day = days.includes(state.day) ? state.day : days.includes(today) ? today : days[0];
    $("#schedule-input").hidden = true;
    renderSchedule();
  }

  $("#schedule-read").onclick = () => loadSchedule($("#schedule-text").value);
  $("#schedule-sample").onclick = () => { $("#schedule-text").value = window.UW_SAMPLE_SCHEDULE; loadSchedule(window.UW_SAMPLE_SCHEDULE, false); };
  $("#schedule-file").onchange = async e => {
    const f = e.target.files[0];
    if (!f) return;
    const text = await f.text();
    $("#schedule-text").value = text;
    loadSchedule(text);
    e.target.value = "";
  };

  const onScheduleTab = () => panelOpen();
  function renderSchedule() {
    const sc = state.schedule, out = $("#schedule-result");
    if (!sc) return;
    const days = S.daysUsed(sc);
    const plan = S.planDay(graph, sc, state.day, currentModel());
    const nClasses = sc.classes.length;
    let body = "";
    if (state.scheduleView === "day") {
      const items = [];
      plan.meetings.forEach((m, i) => {
        if (i > 0) {
          const st = plan.steps[i - 1];
          if (st.route) {
            items.push(`<li class="walk ${st.tight ? "walk-tight" : ""}">
              <span class="walk-icon" aria-hidden="true">🚶</span>
              <span>${st.route.minutes} min · ${fmtM(st.route.distance)}${st.route.outdoorDistance ? ` · ${fmtM(st.route.outdoorDistance)} outside` : " · indoors"}
              ${st.tight ? `<b class="warn">Tight: ${st.gap} min between classes</b>` : `<span class="muted">${st.gap} min free</span>`}</span></li>`);
          } else {
            items.push(`<li class="walk walk-none"><span class="walk-icon" aria-hidden="true">·</span><span class="muted">${esc(st.reason)}</span></li>`);
          }
        }
        const onMap = m.building && graph.adj[m.building];
        items.push(`<li class="cls">
          <span class="cls-time">${S.formatTime(m.start)}<br><span class="muted">${S.formatTime(m.end)}</span></span>
          <span class="cls-body"><b>${esc(m.course)}</b> ${m.component ? `<span class="tag">${esc(m.component)}</span>` : ""}<br>
          <span class="${onMap ? "" : "muted"}">${esc(m.room)}${m.building && !onMap ? " · not on tunnel map" : ""}</span></span></li>`);
      });
      body = plan.meetings.length ? `<ol class="timeline">${items.join("")}</ol>` : `<p class="muted">No classes on ${S.DAY_NAMES[state.day]}.</p>`;
      const routes = plan.steps.filter(s => s.route).map(s => s.route);
      const stops = plan.meetings.map(m => m.building).filter(b => b && graph.adj[b]).filter((b, i, a) => b !== a[i - 1]);
      if (onScheduleTab()) { layoutInsets(); if (routes.length || stops.length) map.showRoutes(routes, { stops, numbered: true }); else map.clearRoute(); }
    } else {
      const t = plan.tree;
      body = t.codes.length < 2
        ? `<p class="muted">Need classes in at least two tunnel-map buildings on ${S.DAY_NAMES[state.day]}.</p>`
        : `<p class="small">The shortest set of walks that links all ${t.codes.length} of your buildings: <b>${fmtM(t.distance)}</b> in total. Learn these and you can get between any two of your classes.</p>
           <ul class="tree-list">${t.edges.map(e => `<li><b>${esc(e.start)}</b> ↔ <b>${esc(e.end)}</b> <span class="muted">${fmtM(e.distance)}${e.outdoorDistance ? ` · ${fmtM(e.outdoorDistance)} outside` : ""}</span></li>`).join("")}</ul>
           ${t.unreachable.length ? `<p class="warn small">Not reachable: ${t.unreachable.map(esc).join(", ")}</p>` : ""}`;
      if (onScheduleTab()) { layoutInsets(); if (t.edges.length) map.showRoutes(t.edges, { stops: t.codes }); else map.clearRoute(); }
    }
    const offMap = [...new Set(sc.classes.flatMap(c => c.meetings.map(m => m.building)).filter(b => b && !graph.adj[b]))];
    out.innerHTML = `
      <div class="card">
        <div class="sched-head">
          <div><b>${esc(sc.term || "Your schedule")}</b> <span class="muted">· ${nClasses} class${nClasses === 1 ? "" : "es"}</span></div>
          <div class="sched-actions"><button type="button" class="link-btn" id="sched-edit">Change</button><button type="button" class="link-btn" id="sched-forget">Forget</button></div>
        </div>
        <div class="chips" role="tablist" aria-label="Day">${days.map(d => `<button type="button" role="tab" class="chip" aria-selected="${d === state.day}" data-day="${d}">${d}</button>`).join("")}</div>
        <div class="segmented compact" role="radiogroup" aria-label="View">
          <label><input type="radio" name="sview" value="day" ${state.scheduleView === "day" ? "checked" : ""}><span>Class to class</span></label>
          <label><input type="radio" name="sview" value="tree" ${state.scheduleView === "tree" ? "checked" : ""}><span>Connect all buildings</span></label>
        </div>
        ${body}
        ${offMap.length ? `<p class="muted small">Not on the tunnel map: ${offMap.map(esc).join(", ")}</p>` : ""}
      </div>`;
    for (const b of out.querySelectorAll(".chip")) b.onclick = () => { state.day = b.dataset.day; renderSchedule(); };
    for (const r of out.querySelectorAll('input[name="sview"]')) r.onchange = e => { state.scheduleView = e.target.value; renderSchedule(); };
    $("#sched-edit").onclick = () => { $("#schedule-input").hidden = false; $("#schedule-text").focus(); };
    $("#sched-forget").onclick = () => { store.set("uwtm-schedule", null); state.schedule = null; out.innerHTML = ""; $("#schedule-text").value = ""; $("#schedule-input").hidden = false; map.clearRoute(); updateStatus(); };
    updateStatus();
  }

  // ------------------------------------------------------------------ the classes panel
  // Hidden until you open My classes. On a computer it slides in from the right; on a phone it is a
  // sheet that rises above the status bar (tap or drag the handle for half or full height).
  const panel = $("#panel"), appEl = $("#app"), grab = $("#sheet-grab");
  const panelOpen = () => panel.dataset.open === "true";

  function openPanel(redraw = true) {
    expandStatus(false);
    panel.dataset.open = "true";
    appEl.dataset.panel = "open";
    if (phone.matches && !panel.dataset.sheet) panel.dataset.sheet = "half";
    layoutInsets();
    if (redraw) rerender();
  }
  function closePanel(redraw = true) {
    if (!panelOpen()) return;
    panel.dataset.open = "false";
    appEl.dataset.panel = "closed";
    delete panel.dataset.sheet;
    layoutInsets();
    if (redraw) { if (state.lastResult) map.showRoutes([state.lastResult]); else map.clearRoute(); }   // back to the current route
  }
  $("#panel-close").onclick = () => closePanel();
  $("#classes-btn").onclick = () => panelOpen() ? closePanel() : openPanel();
  grab.onclick = () => { panel.dataset.sheet = panel.dataset.sheet === "full" ? "half" : "full"; layoutInsets(); };
  // drag the handle down to close the sheet, up to make it full height
  {
    let drag = null;
    grab.addEventListener("pointerdown", e => { drag = { y: e.clientY, moved: false }; });
    addEventListener("pointermove", e => {
      if (!drag) return;
      const dy = e.clientY - drag.y;
      if (Math.abs(dy) > 12) drag.moved = true;
      if (drag.moved) panel.style.transform = `translateY(${Math.max(-40, dy)}px)`;
    });
    addEventListener("pointerup", e => {
      if (!drag) return;
      const dy = e.clientY - drag.y, moved = drag.moved;
      drag = null;
      panel.style.transform = "";
      if (!moved) return;
      const swallow = ev => { ev.stopPropagation(); ev.preventDefault(); };
      grab.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => grab.removeEventListener("click", swallow, { capture: true }), 50);
      if (dy > 80) { if (panel.dataset.sheet === "full") panel.dataset.sheet = "half"; else closePanel(); }
      else if (dy < -40) panel.dataset.sheet = "full";
      layoutInsets();
    });
  }

  // tell the map which parts of it are covered, so routes are fitted into what you can see
  function layoutInsets() {
    const mapBox = $(".map-wrap").getBoundingClientRect();
    if (!mapBox.height) return;
    const card = $("#route-form").getBoundingClientRect(), bar = $("#statusbar").getBoundingClientRect();
    appEl.style.setProperty("--sb-h", Math.round(mapBox.bottom - bar.top) + "px");   // the phone sheet sits on top of the status bar
    const insets = { top: Math.max(0, card.bottom - mapBox.top) + 8, bottom: Math.max(0, mapBox.bottom - bar.top) + 8, left: 0, right: 0 };
    // on a wide screen the search card only covers the top-left corner: treat it as covering the left edge
    // instead of the top, whichever leaves the bigger area for the route
    if (!phone.matches && card.height) {
      const asLeft = Math.max(0, card.right - mapBox.left) + 8;
      if ((mapBox.width - asLeft) * (mapBox.height - insets.bottom) > mapBox.width * (mapBox.height - insets.top - insets.bottom)) { insets.left = asLeft; insets.top = 8; }
    }
    if (panelOpen()) {
      if (phone.matches) insets.bottom = Math.max(insets.bottom, mapBox.bottom - panelTopIfOpen() + 8);
      else insets.right = panel.getBoundingClientRect().width;
    }
    map.setInsets(insets);
  }
  // the sheet animates in, so work out where its top will settle rather than where it is mid-slide
  function panelTopIfOpen() {
    const app = appEl.getBoundingClientRect(), bar = $("#statusbar").getBoundingClientRect();
    const h = panel.dataset.sheet === "full" ? app.height - 8 - (app.bottom - bar.top) : app.height * 0.5;
    return bar.top - h;
  }
  addEventListener("resize", () => { layoutInsets(); map.refit(); });
  new ResizeObserver(() => layoutInsets()).observe($("#statusbar"));
  phone.addEventListener("change", () => { layoutInsets(); map.refit(); });

  function rerender() {
    if (onScheduleTab()) { if (state.schedule) renderSchedule(); else map.clearRoute(); }
    else if (state.lastRoute) findRoute(state.lastRoute.start, state.lastRoute.end, true);
    else map.clearRoute();
    updateStatus();
  }

  // ------------------------------------------------------------------ status bar (always on screen)
  const sb = { el: $("#statusbar"), icon: $("#sb-icon"), title: $("#sb-title"), sub: $("#sb-sub"), action: $("#sb-action") };
  let sbAction = null, sbMain = null;
  const sbExpand = $("#sb-expand");
  const statusExpanded = () => sb.el.dataset.expanded === "true";
  // the status bar grows upward to show the full path; the map refits into what is left
  function expandStatus(on) {
    on = !!on && !!state.lastResult;
    if (on === statusExpanded()) return;
    sb.el.dataset.expanded = String(on);
    appEl.dataset.routeOpen = String(on);
    for (const b of [sbExpand, $("#sb-main")]) b.setAttribute("aria-expanded", String(on));
    sbExpand.setAttribute("aria-label", on ? "Hide the full route" : "Show the full route");
    if (on && panelOpen()) closePanel();
    // refit now, and again once the status bar has finished growing or shrinking
    requestAnimationFrame(() => { layoutInsets(); map.refit(); });
    setTimeout(() => { layoutInsets(); map.refit(); }, 380);
    updateStatus();
  }
  sbExpand.onclick = () => expandStatus(!statusExpanded());
  function setStatus({ kind, icon, title, sub, action, main }) {
    sb.el.dataset.kind = kind;
    sb.icon.textContent = icon;
    sb.title.textContent = title;
    sb.sub.textContent = sub || "";
    sbAction = action || null;
    sb.action.hidden = !action;
    if (action) sb.action.textContent = action.label;
    sbExpand.hidden = !state.lastResult;                 // the chevron opens the full path
    sbMain = main || null;
  }
  sb.action.onclick = () => sbAction && sbAction.run();
  $("#sb-main").onclick = () => sbMain ? sbMain() : (panelOpen() ? closePanel() : startIn.focus());   // with a route: show or hide the full path

  const todayCode = d => ["Su", "M", "T", "W", "Th", "F", "Sa"][d.getDay()];
  const nowMinutes = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
  const countdown = mins => mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${mins % 60} min`;
  function nextClass() {
    if (!state.schedule) return null;
    const list = S.meetingsOn(state.schedule, todayCode(new Date())), now = nowMinutes();
    const i = list.findIndex(m => m.end > now);
    if (i < 0) return null;
    return { m: list[i], prev: list[i - 1] || null, now, inClass: list[i].start <= now };
  }
  const openSteps = () => expandStatus(!statusExpanded());
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  // The next thing to do on a route, for the status bar: e.g. "MC → QNC bridge" / "3rd floor → 2nd floor".
  // left: metres still to go on this leg, when your location is known
  function nextStep(r, i, left) {
    const leg = r.legs[i];
    const climb = r.climbs.find(c => c.code === leg.from && (i > 0 || c.from != null));
    const stairs = climb ? `${climb.to > climb.from ? "Up" : "Down"} to the ${floorName(climb.to)} in ${leg.from}` : "";
    const dist = left != null ? `${fmtM(left)} left` : fmtM(leg.kind === "outdoor" ? leg.walk : leg.len);
    let title, sub;
    if (leg.kind === "outdoor") {
      title = `Walk outside: ${leg.from} → ${leg.to}`;
      sub = dist;
    } else {
      const known = leg.fromFloor != null && leg.toFloor != null;
      title = `${leg.from} → ${leg.to} ${!known ? "(indoors)" : Math.max(leg.fromFloor, leg.toFloor) >= 2 ? "bridge" : "tunnel"}`;
      sub = known ? `${cap(floorName(leg.fromFloor))} → ${floorName(leg.toFloor)}${left != null ? " · " + dist : ""}` : dist;
    }
    return { title, sub: stairs ? `${stairs} · ${sub}` : sub };
  }
  function routeHere(from, to) { startIn.value = from; endIn.value = to; validate(); findRoute(from, to); }

  function updateStatus() {
    const r = state.lastResult, loc = state.loc;
    const acc = loc ? ` · GPS ±${Math.round(loc.acc)} m` : "";
    const where = loc ? L.whereAmI(data, graph, loc.xy) : null;
    const offCampus = loc && Math.hypot(loc.xy[0] - campusCentre[0], loc.xy[1] - campusCentre[1]) > L.ON_CAMPUS_M;
    if (r && loc && !offCampus) {
      const prog = L.progress(r, loc.xy, loc.acc), g = L.guidance(r, prog, nameOf, floorName);
      const s = g.kind === "step" ? nextStep(r, prog.legIndex, prog.legLeft) : g;
      return setStatus({ kind: g.kind, icon: g.kind === "arrived" ? "✅" : g.kind === "off" ? "⚠️" : "🧭", title: s.title, sub: s.sub + acc, main: openSteps,
        action: g.kind === "off" && where ? { label: `Reroute from ${where.code}`, run: () => routeHere(where.code, r.end) }
          : g.kind === "arrived" ? { label: "Done", run: () => clearRoute() } : null });
    }
    if (r) {
      // only the next thing to do; the full path is one tap away
      const s = r.legs.length ? nextStep(r, 0) : { title: `You're at ${r.end}`, sub: nameOf(r.end) };
      return setStatus({ kind: "route", icon: r.legs[0] && r.legs[0].kind === "outdoor" ? "🚶" : "🏛", title: s.title, sub: s.sub, main: openSteps });
    }
    if (state.locError && !loc) return setStatus({ kind: "error", icon: "📍", title: watchId != null ? "Finding you…" : "Couldn't get your location", sub: state.locError });
    const nc = nextClass();
    if (nc) {
      const { m, prev, now, inClass } = nc;
      let sub = `${S.formatTime(m.start)}, ${m.room}`, action = null;
      const from = where && where.code && !graph.isPlace(where.code) ? where.code : prev && prev.building;
      if (!inClass && from && m.building && from !== m.building && graph.adj[from] && graph.adj[m.building]) {
        const w = R.route(graph, from, m.building, currentModel());
        if (w) { sub = `${w.minutes} min walk from ${from} · leave by ${S.formatTime(Math.max(prev ? prev.end : 0, m.start - w.minutes - 1))}`; action = { label: "Route there", run: () => routeHere(from, m.building) }; }
      }
      return setStatus({ kind: "class", icon: "📚", title: inClass ? `${m.course} now, until ${S.formatTime(m.end)}` : `${m.course} in ${countdown(m.start - now)} · ${m.building || "room TBA"}`,
        sub, action, main: () => openPanel() });
    }
    if (loc) {
      if (offCampus) return setStatus({ kind: "here", icon: "📍", title: "You're off campus", sub: "Your location shows on the map near UW" + acc });
      const inOrNear = where.inside ? `You're in ${where.code}` : where.distance < L.NEAR_BUILDING_M ? `You're near ${where.code}` : `Closest: ${where.code}`;
      return setStatus({ kind: "here", icon: "📍", title: inOrNear, sub: nameOf(where.code) + acc,
        action: { label: "Start here", run: () => { startIn.value = where.code; validate(); endIn.focus(); autoRoute(); } } });
    }
    const wx = W.icon(state.conditions);
    setStatus({ kind: "idle", icon: wx, title: "Pick two buildings or stops", sub: `${W.describe(state.conditions)} · tap the map or type a code above` });
  }
  setInterval(updateStatus, 30000);

  // ------------------------------------------------------------------ your location
  // Only when you ask (the button), only in this browser: positions are not stored or sent anywhere.
  const campusCentre = L.campusCentre(graph);
  const locBtn = $("#locate-btn");
  let watchId = null, firstFix = true;
  function startLocating() {
    if (!navigator.geolocation) { state.locError = "This browser can't share its location"; updateStatus(); return; }
    state.locError = null;
    locBtn.setAttribute("aria-pressed", "true");
    locBtn.classList.add("searching");
    firstFix = true;
    watchId = navigator.geolocation.watchPosition(pos => {
      const xy = L.toMap(pos.coords.latitude, pos.coords.longitude, data.projection);
      state.loc = { xy, acc: pos.coords.accuracy || 0 };
      state.locError = null;
      locBtn.classList.remove("searching");
      map.showMe(xy, state.loc.acc);
      if (firstFix && !state.lastResult && Math.hypot(xy[0] - campusCentre[0], xy[1] - campusCentre[1]) < L.ON_CAMPUS_M) map.focus(xy);
      firstFix = false;
      updateStatus();
    }, err => {
      // a refused permission ends it; a timeout or lost signal is normal on the move, so keep listening
      if (err.code === 1) { stopLocating(false); state.locError = "Location permission was turned off"; }
      else if (!state.loc) state.locError = "Waiting for a GPS signal…";
      updateStatus();
    }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
  }
  function stopLocating(refresh = true) {
    if (watchId != null && navigator.geolocation) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    state.loc = null;
    locBtn.setAttribute("aria-pressed", "false");
    locBtn.classList.remove("searching");
    map.showMe(null);
    if (refresh) updateStatus();
  }
  locBtn.onclick = () => watchId == null ? startLocating() : stopLocating();

  // ------------------------------------------------------------------ legacy mode
  const legacyToggle = $("#legacy-toggle"), frame = $("#legacy-frame");
  function setLegacy(on) {
    legacyToggle.checked = on;
    document.body.classList.toggle("legacy", on);
    $("#app").hidden = on;
    frame.hidden = !on;
    if (on && !frame.src) frame.src = "legacy/index.html";
    store.set("uwtm-legacy", on ? "1" : null);
  }
  legacyToggle.onchange = () => setLegacy(legacyToggle.checked);

  // ------------------------------------------------------------------ keyboard
  document.addEventListener("keydown", e => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    if (e.key === "Escape") {
      if (!pop.hidden) { pop.hidden = true; chip.setAttribute("aria-expanded", "false"); chip.focus(); return; }
      if (typing) { document.activeElement.blur(); return; }
      if (statusExpanded()) expandStatus(false); else if (panelOpen()) closePanel(); else if (state.lastRoute) clearRoute();
    } else if (e.key === "/" && !typing && !document.body.classList.contains("legacy")) {
      e.preventDefault(); startIn.focus();
    }
  });

  // ------------------------------------------------------------------ offline support
  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    // If an older version of the app was running this page (an installed app, or a phone that kept old
    // files), reload once when the new service worker takes over, so every file comes from the same version.
    const hadOldWorker = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (hadOldWorker && !reloaded) { reloaded = true; location.reload(); }
    });
    addEventListener("load", () => navigator.serviceWorker.register("sw.js", { updateViaCache: "none" })
      .then(reg => reg.update()).catch(() => {}));
  }

  // ------------------------------------------------------------------ start
  appEl.dataset.panel = "closed";
  const qMode = query.get("mode");
  setMode(R.MODES[qMode] ? qMode : "weather", false);
  const qc = W.fromQuery(location.search);
  if (qc.weather) { state.override.weather = qc.weather; $("#wx-weather").value = qc.weather; }
  if (qc.time) { state.override.time = qc.time; $("#wx-time").value = qc.time; }
  setLegacy(query.has("legacy") ? query.get("legacy") !== "0" : store.get("uwtm-legacy") === "1");
  layoutInsets();
  applyOverride();
  if (state.override.weather === "auto" || state.override.time === "auto") loadLiveWeather();

  const saved = store.get("uwtm-schedule");
  if (saved) { $("#schedule-text").value = saved; loadSchedule(saved, false); }
  if (query.get("from")) startIn.value = query.get("from").toUpperCase();
  if (query.get("to")) endIn.value = query.get("to").toUpperCase();
  const { a, b } = validate();
  if (query.get("tab") === "schedule") openPanel();
  else if (a && b && a !== b) findRoute(a, b);
  updateStatus();

  // hooks for tests and the console
  window.UWApp = {
    graph, state, map,
    setConditions: c => { if (c.weather) state.override.weather = c.weather; if (c.time) state.override.time = c.time; $("#wx-weather").value = state.override.weather; $("#wx-time").value = state.override.time; applyOverride(); },
    getConditions: () => ({ ...state.conditions }),
    route: (x, y) => R.route(graph, x, y, currentModel()),
    loadSchedule, openPanel, closePanel, expandStatus, setMode, setLegacy, updateStatus, startLocating, stopLocating
  };
})();
