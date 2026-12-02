// UI wiring for the tunnel mapper: directions, class schedule, weather and legacy mode.
(function () {
  const $ = sel => document.querySelector(sel);
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const store = {
    get: k => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} }
  };

  const data = window.CAMPUS_DATA, net = window.UWNetwork, W = window.UWWeather, R = window.UWRouting, S = window.UWSchedule;
  const graph = R.createGraph(data, net);
  const NICE_FACTOR = 1.1;                                 // at or below this outdoor weight, it counts as good walking weather
  const nameOf = c => (data.codes[c] && data.codes[c].name) || c;
  const query = new URLSearchParams(location.search);

  const state = {
    live: null,                                            // conditions from the weather service
    override: { weather: "auto", time: "auto" },
    conditions: { weather: "clear", time: W.timeFromClock(new Date()) },
    mode: "weather",
    lastRoute: null,                                       // { start, end } of the shown route
    schedule: null, day: null, scheduleView: "day"
  };

  // ------------------------------------------------------------------ map
  const map = UWMap.createMap($("#map"), data, graph, { onPick: pickBuilding });
  $("#zoom-in").onclick = () => map.zoomIn();
  $("#zoom-out").onclick = () => map.zoomOut();
  $("#zoom-fit").onclick = () => map.fit();

  // building suggestions
  $("#building-list").innerHTML = graph.codes.filter(c => !graph.closed(c))
    .map(c => `<option value="${c}">${esc(nameOf(c))}</option>`).join("");

  // ------------------------------------------------------------------ conditions
  function currentModel() { return R.costModel(state.mode, state.conditions); }

  function setConditions(next, source) {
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
    setConditions({ weather: o.weather === "auto" ? live.weather : o.weather, time: o.time === "auto" ? live.time : o.time },
      o.weather === "auto" && o.time === "auto" ? "live" : "manual");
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

  // ------------------------------------------------------------------ directions
  const startIn = $("#start"), endIn = $("#end"), findBtn = $("#find");

  function check(input, msgEl) {
    const v = input.value.trim().toUpperCase().split(/\s/)[0];
    let ok = false, msg = "", cls = "";
    if (!v) { /* empty */ }
    else if (!graph.adj[v]) { msg = "Not a building on the tunnel map"; cls = "bad"; }
    else if (graph.closed(v)) { msg = `${v} is closed right now`; cls = "bad"; }
    else { ok = true; msg = nameOf(v); cls = "good"; }
    msgEl.textContent = msg;
    msgEl.className = "field-msg " + cls;
    input.parentElement.classList.toggle("invalid", cls === "bad");
    input.parentElement.classList.toggle("valid", ok);
    return ok ? v : null;
  }
  function validate() {
    const a = check(startIn, $("#start-msg")), b = check(endIn, $("#end-msg"));
    findBtn.disabled = !(a && b && a !== b);
    if (a && b && a === b) { $("#end-msg").textContent = "Start and destination are the same"; $("#end-msg").className = "field-msg bad"; }
    return { a, b };
  }
  startIn.addEventListener("input", validate);
  endIn.addEventListener("input", validate);

  function pickBuilding(code) {
    showTab("route");
    if (!startIn.value || (startIn.value && endIn.value)) {
      if (startIn.value && endIn.value) { startIn.value = code; endIn.value = ""; }
      else startIn.value = code;
    } else endIn.value = code;
    const { a, b } = validate();
    if (a && b && a !== b) findRoute(a, b);
    else { map.clearRoute(); $("#route-result").innerHTML = ""; }
  }

  $("#swap").onclick = () => { [startIn.value, endIn.value] = [endIn.value, startIn.value]; const { a, b } = validate(); if (state.lastRoute && a && b) findRoute(a, b); };
  $("#route-form").addEventListener("submit", e => { e.preventDefault(); const { a, b } = validate(); if (a && b && a !== b) findRoute(a, b); });
  $("#clear").onclick = clearRoute;
  for (const r of document.querySelectorAll('input[name="mode"]')) r.addEventListener("change", e => { state.mode = e.target.value; rerender(); });

  function clearRoute() {
    startIn.value = ""; endIn.value = "";
    validate();
    state.lastRoute = null;
    $("#route-result").innerHTML = "";
    map.clearRoute();
    history.replaceState(null, "", location.pathname + queryString({ from: null, to: null }));
  }

  function queryString(changes) {
    const q = new URLSearchParams(location.search);
    for (const k in changes) changes[k] == null ? q.delete(k) : q.set(k, changes[k]);
    const s = q.toString();
    return s ? "?" + s : "";
  }

  const fmtM = m => m >= 1000 ? (m / 1000).toFixed(1) + " km" : Math.round(m) + " m";

  function findRoute(a, b) {
    state.lastRoute = { start: a, end: b };
    history.replaceState(null, "", location.pathname + queryString({ from: a, to: b }));
    const model = currentModel();
    const r = R.route(graph, a, b, model);
    const out = $("#route-result");
    if (!r) {
      map.clearRoute();
      out.innerHTML = `<div class="card card-error">No route between ${esc(a)} and ${esc(b)} (check closures).</div>`;
      return;
    }
    map.showRoutes([r]);
    const shortest = R.route(graph, a, b, R.costModel("shortest"));
    const factor = model.outdoorFactor;
    let note = "";
    const extra = shortest ? r.distance - shortest.distance : 0;
    const times = n => n === 1 ? "once" : n === 2 ? "twice" : `${n} times`;
    if (state.mode === "weather" && extra > 0 && r.outdoorDistance < shortest.outdoorDistance) {
      // longer, but less of it outside
      const why = factor > NICE_FACTOR ? `to keep you inside (${esc(W.describe(state.conditions).toLowerCase())})` : "but keeps you inside more";
      note = `Shortest walk is ${fmtM(shortest.distance)} with ${fmtM(shortest.outdoorDistance)} outdoors. This route is ${fmtM(extra)} longer ${why}.`;
    } else if (state.mode === "weather" && extra > 0 && r.timesOutside < shortest.timesOutside) {
      // longer, but fewer trips in and out (stairs and doors)
      note = `Shortest walk is ${fmtM(shortest.distance)} but goes outside ${times(shortest.timesOutside)}. This route is ${fmtM(extra)} longer and goes outside ${times(r.timesOutside)}, so fewer stairs and doors.`;
    } else if (state.mode === "weather" && factor <= NICE_FACTOR && r.outdoorDistance > 0) {
      note = "Nice out, so this route takes the outdoor shortcut. Pick “Stay inside” to avoid it.";
    } else if (state.mode === "indoor" && r.outdoorDistance > 0) {
      note = "There is no fully indoor way between these buildings, so this route goes outside as little as it can.";
    }
    out.innerHTML = `
      <div class="card route-card">
        <div class="route-head">
          <div><span class="big">${r.minutes} min</span> <span class="muted">· ${fmtM(r.distance)}</span></div>
          <span class="pill ${r.outdoorDistance ? "pill-out" : "pill-in"}">${r.outdoorDistance
            ? `${fmtM(r.outdoorDistance)} outdoors · ${r.timesOutside === 1 ? "out once" : `out ${r.timesOutside}×`}` : "All indoors"}</span>
        </div>
        ${note ? `<p class="note">${note}</p>` : ""}
        <ol class="steps">
          <li class="step step-start"><span class="step-dot dot-start"></span><b>${esc(a)}</b> <span class="muted">${esc(nameOf(a))}</span></li>
          ${r.legs.map((l, i) => {
            const prevOut = i > 0 && r.legs[i - 1].kind === "outdoor", nextOut = r.legs[i + 1] && r.legs[i + 1].kind === "outdoor";
            const how = l.kind === "outdoor"
              ? `${prevOut ? "Keep walking outside" : "Go outside, walk"} ${fmtM(l.walk)}${nextOut ? "" : ", then back in"}`
              : `Tunnel / bridge · ${fmtM(l.len)}`;
            const passing = l.kind === "outdoor" && nextOut;
            return `
            <li class="step step-${l.kind}" tabindex="0" data-from="${l.from}" data-to="${l.to}">
              <span class="step-line"></span>
              <span class="step-how">${how}</span>
            </li>
            <li class="step"><span class="step-dot${l.to === b ? " dot-end" : ""}"></span><b>${esc(l.to)}</b> <span class="muted">${passing ? "walk past, or through the ground floor" : esc(nameOf(l.to))}</span></li>`;
          }).join("")}
        </ol>
      </div>`;
    for (const li of out.querySelectorAll(".step[data-from]")) {
      const on = () => map.highlightLeg(li.dataset.from, li.dataset.to), off = () => map.highlightLeg(null, null);
      li.addEventListener("mouseenter", on); li.addEventListener("focus", on);
      li.addEventListener("mouseleave", off); li.addEventListener("blur", off);
    }
  }

  // ------------------------------------------------------------------ schedule
  function loadSchedule(text, persist = true) {
    const parsed = S.parse(text);
    const msg = $("#schedule-result");
    if (!parsed.classes.length) {
      state.schedule = null;
      msg.innerHTML = `<div class="card card-error">No classes found. Copy the whole Class Schedule page from Quest (Ctrl+A, Ctrl+C) and paste it in, or upload an .ics file.</div>`;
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
      if (routes.length || stops.length) map.showRoutes(routes, { stops, numbered: true }); else map.clearRoute();
    } else {
      const t = plan.tree;
      body = t.codes.length < 2
        ? `<p class="muted">Need classes in at least two tunnel-map buildings on ${S.DAY_NAMES[state.day]}.</p>`
        : `<p class="small">The shortest set of walks that links all ${t.codes.length} of your buildings: <b>${fmtM(t.distance)}</b> in total. Learn these and you can get between any two of your classes.</p>
           <ul class="tree-list">${t.edges.map(e => `<li><b>${esc(e.start)}</b> ↔ <b>${esc(e.end)}</b> <span class="muted">${fmtM(e.distance)}${e.outdoorDistance ? ` · ${fmtM(e.outdoorDistance)} outside` : ""}</span></li>`).join("")}</ul>
           ${t.unreachable.length ? `<p class="warn small">Not reachable: ${t.unreachable.map(esc).join(", ")}</p>` : ""}`;
      if (t.edges.length) map.showRoutes(t.edges, { stops: t.codes }); else map.clearRoute();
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
    $("#sched-forget").onclick = () => { store.set("uwtm-schedule", null); state.schedule = null; out.innerHTML = ""; $("#schedule-text").value = ""; $("#schedule-input").hidden = false; map.clearRoute(); };
  }

  // ------------------------------------------------------------------ tabs, rerender
  function showTab(name) {
    const isRoute = name === "route";
    $("#tab-route").hidden = !isRoute; $("#tab-schedule").hidden = isRoute;
    $("#tab-btn-route").setAttribute("aria-selected", String(isRoute));
    $("#tab-btn-schedule").setAttribute("aria-selected", String(!isRoute));
    document.body.dataset.tab = name;
    rerender();
  }
  $("#tab-btn-route").onclick = () => showTab("route");
  $("#tab-btn-schedule").onclick = () => showTab("schedule");

  function rerender() {
    if (document.body.dataset.tab === "schedule") { if (state.schedule) renderSchedule(); else map.clearRoute(); }
    else if (state.lastRoute) findRoute(state.lastRoute.start, state.lastRoute.end);
    else map.clearRoute();
  }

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
      if (document.body.dataset.tab === "route") clearRoute();
      if (typing) document.activeElement.blur();
    } else if (e.key === "/" && !typing && !document.body.classList.contains("legacy")) {
      e.preventDefault(); showTab("route"); startIn.focus();
    }
  });

  // ------------------------------------------------------------------ start
  document.body.dataset.tab = "route";
  const qMode = query.get("mode");
  if (R.MODES[qMode]) { state.mode = qMode; document.querySelector(`input[name="mode"][value="${qMode}"]`).checked = true; }
  const qc = W.fromQuery(location.search);
  if (qc.weather) { state.override.weather = qc.weather; $("#wx-weather").value = qc.weather; }
  if (qc.time) { state.override.time = qc.time; $("#wx-time").value = qc.time; }
  setLegacy(query.has("legacy") ? query.get("legacy") !== "0" : store.get("uwtm-legacy") === "1");
  applyOverride();
  if (state.override.weather === "auto" || state.override.time === "auto") loadLiveWeather();

  const saved = store.get("uwtm-schedule");
  if (saved) { $("#schedule-text").value = saved; loadSchedule(saved, false); }
  if (query.get("from")) startIn.value = query.get("from").toUpperCase();
  if (query.get("to")) endIn.value = query.get("to").toUpperCase();
  const { a, b } = validate();
  if (query.get("tab") === "schedule") showTab("schedule");
  else if (a && b && a !== b) findRoute(a, b);

  // hooks for tests and the console
  window.UWApp = {
    graph, state, map,
    setConditions: c => { if (c.weather) state.override.weather = c.weather; if (c.time) state.override.time = c.time; $("#wx-weather").value = state.override.weather; $("#wx-time").value = state.override.time; applyOverride(); },
    getConditions: () => ({ ...state.conditions }),
    route: (x, y) => R.route(graph, x, y, currentModel()),
    loadSchedule, showTab, setLegacy
  };
})();
