// A Live-Activity-style status pill.
// In the installed iPhone app (standalone, with a Dynamic Island) it sits exactly over the hardware island
// and shows content on either side of it, so the two read as one shape. Tap to expand into a card.
// Everywhere else it floats at the top of the map (phones) or is off (desktop):
//   - notch iPhones (top safe area about 44-50 px): a notch is not an island, so the pill floats below the top bar
//   - Android (punch-hole or notch): the system draws the status bar outside the page, so the pill floats
//   - landscape phones and tablets: the desktop layout, padded by the side safe areas
// Its position comes from the phone's own top safe area, not fixed pixels, because status bars differ by model.
// Testing switches (they only simulate; real phones are detected):
//   ?island=1        installed app on a Dynamic Island iPhone (top safe area 59 px)
//   ?island=0        turn the pill off
//   ?standalone=1    pretend to be the installed app
//   ?safetop=N       pretend the top safe area is N px (e.g. 47 for a notch iPhone, 62 for an iPhone 16 Pro)
(function (root) {
  const ISLAND_SAFE_TOP = 51;      // Dynamic Island iPhones report 59-62 px; notch iPhones 44-50 px
  const Q = new URLSearchParams(location.search);
  const simulatedTop = Q.has("safetop") ? Number(Q.get("safetop")) : Q.get("island") === "1" ? 59 : null;

  function safeTop() {
    if (simulatedTop != null) return simulatedTop;
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;top:0;height:env(safe-area-inset-top,0px);visibility:hidden;pointer-events:none";
    document.body.appendChild(probe);
    const h = probe.getBoundingClientRect().height;
    probe.remove();
    return h;
  }
  const isStandalone = () => Q.get("standalone") === "1" || Q.get("island") === "1" ||
    matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

  function detectMode() {
    if (Q.get("island") === "0") return "off";
    const portraitPhone = matchMedia("(max-width: 820px)").matches;
    if (isStandalone() && portraitPhone && safeTop() >= ISLAND_SAFE_TOP) return "island";
    if (portraitPhone) return "float";
    return "off";
  }

  function create(el) {
    const pill = el.querySelector(".island-pill"), body = el.querySelector(".island-body");
    const lead = el.querySelector(".isl-lead"), trail = el.querySelector(".isl-trail");
    let content = null, alertTimer = null;

    function applyMode() {
      const root = document.documentElement;
      if (simulatedTop != null) root.style.setProperty("--safe-top", simulatedTop + "px");
      const mode = detectMode();
      root.dataset.island = mode;
      if (isStandalone()) root.dataset.standalone = "1"; else delete root.dataset.standalone;
      el.hidden = mode === "off" || document.body.classList.contains("legacy");
      return mode;
    }

    function setExpanded(on) {
      el.classList.toggle("expanded", on);
      pill.setAttribute("aria-expanded", String(on));
      if (!on) clearTimeout(alertTimer);
    }

    // content: { kind, lead, trail, body, actions: [{ label, run, primary }] }
    function set(c) {
      content = c;
      el.dataset.kind = c.kind;
      lead.innerHTML = c.lead;
      trail.innerHTML = c.trail;
      body.innerHTML = c.body + (c.actions && c.actions.length
        ? `<div class="isl-actions">${c.actions.map((a, i) => `<button type="button" class="isl-btn${a.primary ? " primary-isl" : ""}" data-i="${i}">${a.label}</button>`).join("")}</div>` : "");
      body.querySelectorAll(".isl-btn").forEach(b => b.onclick = e => { e.stopPropagation(); const a = content.actions[+b.dataset.i]; setExpanded(false); a.run(); });
      pill.setAttribute("aria-label", c.label || "Status");
    }

    // expand briefly, the way a Live Activity announces an update
    function alert(ms = 2600) {
      if (el.hidden) return;
      setExpanded(true);
      clearTimeout(alertTimer);
      alertTimer = setTimeout(() => setExpanded(false), ms);
    }

    pill.addEventListener("click", e => { e.stopPropagation(); clearTimeout(alertTimer); setExpanded(!el.classList.contains("expanded")); });
    body.addEventListener("click", e => e.stopPropagation());
    document.addEventListener("click", () => setExpanded(false));
    document.addEventListener("keydown", e => { if (e.key === "Escape") setExpanded(false); });
    addEventListener("resize", applyMode);

    return { set, alert, applyMode, expand: () => setExpanded(true), collapse: () => setExpanded(false),
      get mode() { return document.documentElement.dataset.island; }, get content() { return content; } };
  }

  root.UWIsland = { create, detectMode };
})(self);
