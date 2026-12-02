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
    state.lastResult = null;
    updateIsland();
  }

  function queryString(changes) {
    const q = new URLSearchParams(location.search);
    for (const k in changes) changes[k] == null ? q.delete(k) : q.set(k, changes[k]);
    const s = q.toString();
    return s ? "?" + s : "";
  }

  const fmtM = m => m >= 1000 ? (m / 1000).toFixed(1) + " km" : Math.round(m) + " m";

  function findRoute(a, b, quiet = false) {
    state.lastRoute = { start: a, end: b };
    history.replaceState(null, "", location.pathname + queryString({ from: a, to: b }));
    const model = currentModel();
    const r = R.route(graph, a, b, model);
    const out = $("#route-result");
    if (!r) {
      map.clearRoute();
      out.innerHTML = `<div class="card card-error">No route between ${esc(a)} and ${esc(b)} (check closures).</div>`;
      state.lastResult = null; updateIsland();
      return;
    }
    if (!quiet) sheetTo("half");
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
    state.lastResult = r;
    updateIsland();
    if (!quiet) island.alert();
    if (!quiet && phone.matches) requestAnimationFrame(() => panel.scrollTo({ top: out.offsetTop + 16 - grab.offsetHeight - $(".tabs").offsetHeight - 10, behavior: "smooth" }));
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

  const onScheduleTab = () => document.body.dataset.tab === "schedule";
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
      if (!onScheduleTab()) { /* the map belongs to the Directions tab */ } else if (routes.length || stops.length) map.showRoutes(routes, { stops, numbered: true }); else map.clearRoute();
    } else {
      const t = plan.tree;
      body = t.codes.length < 2
        ? `<p class="muted">Need classes in at least two tunnel-map buildings on ${S.DAY_NAMES[state.day]}.</p>`
        : `<p class="small">The shortest set of walks that links all ${t.codes.length} of your buildings: <b>${fmtM(t.distance)}</b> in total. Learn these and you can get between any two of your classes.</p>
           <ul class="tree-list">${t.edges.map(e => `<li><b>${esc(e.start)}</b> ↔ <b>${esc(e.end)}</b> <span class="muted">${fmtM(e.distance)}${e.outdoorDistance ? ` · ${fmtM(e.outdoorDistance)} outside` : ""}</span></li>`).join("")}</ul>
           ${t.unreachable.length ? `<p class="warn small">Not reachable: ${t.unreachable.map(esc).join(", ")}</p>` : ""}`;
      if (!onScheduleTab()) { /* the map belongs to the Directions tab */ } else if (t.edges.length) map.showRoutes(t.edges, { stops: t.codes }); else map.clearRoute();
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
    $("#sched-forget").onclick = () => { store.set("uwtm-schedule", null); state.schedule = null; out.innerHTML = ""; $("#schedule-text").value = ""; $("#schedule-input").hidden = false; map.clearRoute(); updateIsland(); };
    updateIsland();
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
    else if (state.lastRoute) findRoute(state.lastRoute.start, state.lastRoute.end, true);
    else map.clearRoute();
    updateIsland();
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
    island.applyMode();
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

  // ------------------------------------------------------------------ phone bottom sheet
  // On narrow screens the panel is a sheet over the map with three heights: peek, half and full.
  const panel = $("#panel"), grab = $("#sheet-grab"), appEl = $("#app"), phone = matchMedia("(max-width: 820px)");
  const SHEET_ORDER = ["peek", "half", "full"];
  function sheetHeight(name) {
    const h = appEl.clientHeight || innerHeight;
    if (name === "full") return Math.max(240, h - (document.documentElement.dataset.island === "float" ? 60 : 12));   // keep the floating pill clear
    if (name === "half") return Math.round(h * 0.52);
    return Math.min(210, Math.round(h * 0.4));
  }
  function applySheetHeight(px) {
    appEl.style.setProperty("--sheet-h", px + "px");
    map.setInsets({ bottom: phone.matches ? px : 0 });
  }
  function sheetTo(name) {
    if (!phone.matches) { appEl.style.removeProperty("--sheet-h"); map.setInsets({ bottom: 0 }); return; }
    panel.dataset.sheet = name;
    applySheetHeight(sheetHeight(name));
    grab.setAttribute("aria-label", name === "full" ? "Shrink panel" : "Expand panel");
    const active = document.activeElement;                 // shrinking the sheet closes the keyboard
    if (name !== "full" && active && panel.contains(active) && /INPUT|TEXTAREA/.test(active.tagName)) active.blur();
  }
  // drag the grab handle or the tab bar; a tap on the handle steps through the heights
  {
    let drag = null;
    const startDrag = e => {
      if (!phone.matches) return;
      drag = { y: e.clientY, h: panel.getBoundingClientRect().height, moved: false, t: performance.now(), id: e.pointerId, from: e.currentTarget };
      // follow the pointer anywhere on screen: a fast drag leaves the handle before the first move event
      addEventListener("pointermove", moveDrag);
      addEventListener("pointerup", endDrag);
      addEventListener("pointercancel", endDrag);
    };
    const moveDrag = e => {
      if (!drag || e.pointerId !== drag.id) return;
      const dy = e.clientY - drag.y;
      if (!drag.moved && Math.abs(dy) < 6) return;
      if (!drag.moved) { drag.moved = true; panel.classList.add("dragging"); }
      applySheetHeight(Math.max(120, Math.min(sheetHeight("full"), drag.h - dy)));
    };
    const endDrag = e => {
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag; drag = null;
      removeEventListener("pointermove", moveDrag);
      removeEventListener("pointerup", endDrag);
      removeEventListener("pointercancel", endDrag);
      panel.classList.remove("dragging");
      if (!d.moved) return;
      // snap to the height nearest where the sheet would coast to (a flick carries it further)
      const h = panel.getBoundingClientRect().height, v = (h - d.h) / Math.max(1, performance.now() - d.t);   // px per ms, + = taller
      const coast = h + Math.max(-3, Math.min(3, v)) * 150;
      sheetTo(SHEET_ORDER.reduce((a, n) => Math.abs(sheetHeight(n) - coast) < Math.abs(sheetHeight(a) - coast) ? n : a, "peek"));
      const swallow = ev => { ev.stopPropagation(); ev.preventDefault(); };
      d.from.addEventListener("click", swallow, { capture: true, once: true });          // a drag is not a tap
      setTimeout(() => d.from.removeEventListener("click", swallow, { capture: true }), 50);
    };
    for (const h of [grab, $(".tabs")]) h.addEventListener("pointerdown", startDrag);
    grab.addEventListener("click", () => {
      const i = SHEET_ORDER.indexOf(panel.dataset.sheet);
      sheetTo(SHEET_ORDER[i === 2 ? 0 : i + 1]);
    });
  }
  // typing needs room above the keyboard; picking a tab should show its content
  for (const el of [startIn, endIn, $("#schedule-text")]) el.addEventListener("focus", () => sheetTo("full"));
  for (const id of ["#tab-btn-route", "#tab-btn-schedule"]) $(id).addEventListener("click", () => { if (panel.dataset.sheet === "peek") sheetTo("half"); });
  function layoutForScreen() {
    const mode = island.applyMode();                       // first: it can change the top safe area
    document.documentElement.style.setProperty("--topbar-h", $(".topbar").offsetHeight + "px");
    map.setInsets({ top: mode === "float" ? 52 : 0 });
    sheetTo(panel.dataset.sheet || "peek");
  }
  addEventListener("resize", layoutForScreen);
  // the top bar's height depends on the status bar and fonts; keep the floating pill just below it
  new ResizeObserver(() => document.documentElement.style.setProperty("--topbar-h", $(".topbar").offsetHeight + "px")).observe($(".topbar"));
  phone.addEventListener("change", layoutForScreen);

  // ------------------------------------------------------------------ status pill (Dynamic Island style)
  const island = UWIsland.create($("#island"));
  const todayCode = d => ["Su", "M", "T", "W", "Th", "F", "Sa"][d.getDay()];
  const nowMinutes = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };

  // the class happening now, or the next one today
  function nextClass() {
    if (!state.schedule) return null;
    const list = S.meetingsOn(state.schedule, todayCode(new Date())), now = nowMinutes();
    const i = list.findIndex(m => m.end > now);
    if (i < 0) return null;
    return { m: list[i], prev: list[i - 1] || null, now, inClass: list[i].start <= now };
  }
  // small line icons in the style of iOS Live Activities
  const ICON = {
    walk: '<svg class="isl-ico isl-accent" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="13" cy="4" r="2.2"/><path d="M10.6 7.3 7.5 9.2 6.6 13h2l.6-2.6 1.2-.6-1.5 7.4L5.8 21h2.4l2.3-3.1 1.6 1.7V23h2v-4.3l-2.1-2.4.6-3 1.3 1.6H17v-2h-2.5l-2-2.5-.6-2.4a1.8 1.8 0 0 0-1.3-.7Z"/></svg>',
    book: '<svg class="isl-ico isl-accent" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 3h11a3 3 0 0 1 3 3v15H7a2 2 0 0 1-2-2V3Zm2 14v2h10v-2H7Zm2-11v2h6V6H9Z"/></svg>'
  };
  const countdown = mins => mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h`;

  function updateIsland() {
    const r = document.body.dataset.tab === "route" && state.lastRoute && state.lastResult;
    const nc = !r && nextClass();
    const wxIcon = W.icon(state.conditions);
    if (r) {
      const out = r.outdoorDistance, inside = Math.max(0, r.distance - out);
      island.set({
        kind: "route", label: `Route ${r.start} to ${r.end}, ${r.minutes} minutes`,
        lead: ICON.walk,
        trail: `<span class="${out ? "isl-warn" : "isl-ok"}">${r.minutes}m</span>`,
        body: `
          <div class="isl-title">${esc(r.start)} → ${esc(r.end)}</div>
          <div class="isl-sub">${esc(nameOf(r.end))}</div>
          <div class="isl-row">
            <div class="isl-stat"><b>${r.minutes} min</b><span>Walk</span></div>
            <div class="isl-stat"><b>${fmtM(r.distance)}</b><span>Distance</span></div>
            <div class="isl-stat"><b>${out ? fmtM(out) : "0 m"}</b><span>${out ? (r.timesOutside === 1 ? "Outside · once" : `Outside · ${r.timesOutside}×`) : "Outside"}</span></div>
          </div>
          <div class="isl-bar" aria-hidden="true"><i style="width:${(inside / r.distance * 100).toFixed(1)}%;background:#f5c542"></i><i style="width:${(out / r.distance * 100).toFixed(1)}%;background:#6db3ff"></i></div>
          <div class="isl-sub" style="margin-top:8px">${wxIcon} ${esc(W.describe(state.conditions))}${out ? "" : " · all indoors"}</div>`,
        actions: [{ label: "Steps", primary: true, run: () => sheetTo("full") }, { label: "End", run: clearRoute }]
      });
    } else if (nc) {
      const { m, prev, now, inClass } = nc;
      let walk = "";
      if (!inClass && prev && prev.building && m.building && prev.building !== m.building && graph.adj[prev.building] && graph.adj[m.building]) {
        const w = R.route(graph, prev.building, m.building, currentModel());
        if (w) walk = `Walk from ${esc(prev.building)}: ${w.minutes} min · leave by ${S.formatTime(Math.max(prev.end, m.start - w.minutes - 1))}`;
      }
      island.set({
        kind: "class", label: `${m.course} ${inClass ? "now" : "next"}`,
        lead: ICON.book,
        trail: inClass ? `<span class="isl-dot" title="now"></span>` : countdown(m.start - now),
        body: `
          <div class="isl-title">${esc(m.course)} ${m.component ? `<span class="isl-sub">${esc(m.component)}</span>` : ""}</div>
          <div class="isl-sub">${inClass ? "Now" : `In ${countdown(m.start - now)}`} · ${esc(m.building || "room TBA")}</div>
          <div class="isl-sub">${S.formatTime(m.start)} – ${S.formatTime(m.end)} · ${esc(m.room)}</div>
          <div class="isl-sub" style="margin-top:8px">${inClass ? `In class until ${S.formatTime(m.end)}` : walk || `Starts in ${countdown(m.start - now)}`}</div>`,
        actions: m.building && graph.adj[m.building] && prev && prev.building && graph.adj[prev.building] && prev.building !== m.building
          ? [{ label: "Route there", primary: true, run: () => { showTab("route"); startIn.value = prev.building; endIn.value = m.building; validate(); findRoute(prev.building, m.building); } }]
          : [{ label: "My classes", primary: true, run: () => { showTab("schedule"); sheetTo("half"); } }]
      });
    } else {
      const live = state.live && state.override.weather === "auto" && Number.isFinite(state.live.tempC);
      island.set({
        kind: "idle", label: W.describe(state.conditions),
        lead: `<span>${wxIcon}</span>`,
        trail: live ? `${Math.round(state.live.tempC)}°` : `<span class="isl-accent">UW</span>`,
        body: `
          <div class="isl-title">${wxIcon} ${esc(W.describe(state.conditions))}</div>
          <div class="isl-sub">${esc($("#wx-explain").textContent)}</div>`,
        actions: [{ label: "Plan a route", primary: true, run: () => { showTab("route"); sheetTo("full"); startIn.focus(); } }]
      });
    }
  }
  setInterval(updateIsland, 30000);

  // ------------------------------------------------------------------ offline support
  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }

  // ------------------------------------------------------------------ start
  document.body.dataset.tab = "route";
  layoutForScreen();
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
    loadSchedule, showTab, setLegacy, island, sheetTo, updateIsland
  };
})();
