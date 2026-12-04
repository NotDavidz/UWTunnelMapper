// Real-geography campus map: draws CAMPUS_DATA as SVG, pans and zooms, highlights routes, shows where you
// are, and grows the network from the middle of campus when it first appears.
// Coordinates are map metres (x east, y south), used directly as SVG user units.
(function (root) {
  const NS = "http://www.w3.org/2000/svg";
  const el = (tag, attrs, parent, text) => {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (text !== undefined) n.textContent = text;
    if (parent) parent.appendChild(n);
    return n;
  };
  const d = pts => "M" + pts.map(p => p[0] + "," + p[1]).join("L");
  const MAIN_ROADS = { "Ring Road": 9, "University Avenue West": 13, "Columbia Street West": 13, "Phillip Street": 9 };
  // how far a finger or mouse may wander and still count as a tap, not a pan (touch screens jitter more)
  const TAP_SLOP = { touch: 10, pen: 6, mouse: 4 };

  // opts: { onPick(code), animate }
  function createMap(svg, data, graph, opts) {
    const onPick = opts.onPick || (() => {});
    const codes = graph.codes, placeCodes = graph.placeCodes || [];
    const at = c => graph.pos(c);
    const xs = codes.map(c => at(c)[0]), ys = codes.map(c => at(c)[1]);
    const PAD = 110;                                  // room for labels at the edges
    const home = { x: Math.min(...xs) - PAD, y: Math.min(...ys) - PAD, w: Math.max(...xs) - Math.min(...xs) + 2 * PAD, h: Math.max(...ys) - Math.min(...ys) + 2 * PAD };
    let view = { ...home };

    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    svg.innerHTML = "";
    const world = el("g", { class: "world" }, svg);
    const L = name => el("g", { class: "layer-" + name }, world);
    const lyr = { ground: L("ground"), roads: L("roads"), paths: L("paths"), rail: L("rail"), buildings: L("buildings"),
      links: L("links"), route: L("route"), me: L("me"), stops: L("stops"), nodes: L("nodes"), labels: L("labels") };

    el("rect", { x: home.x - 4000, y: home.y - 4000, width: home.w + 8000, height: home.h + 8000, class: "ground" }, lyr.ground);

    // roads: main named roads wide, the rest thin
    for (const r of data.roads) {
      const w = MAIN_ROADS[r.name];
      el("path", { d: d(r.pts), class: w ? "road road-main" : "road", style: `stroke-width:${w || 4}px` }, lyr.roads);
    }
    for (const p of data.paths) el("path", { d: d(p.pts), class: "footpath" }, lyr.paths);
    for (const p of data.mainPaths || []) el("path", { d: d(p), class: "footpath footpath-main" }, lyr.paths);
    for (const r of data.rail) if (r.kind === "light_rail") el("path", { d: d(r.pts), class: "ion" }, lyr.rail);

    // all buildings; tunnel-system ones stand out
    for (const b of data.buildings) {
      for (const poly of b.code ? (b.polys || [b.poly]) : [b.poly]) {
        const shape = el("polygon", { points: poly.map(p => p.join(",")).join(" "), class: b.code ? "bld bld-tunnel" : "bld" }, lyr.buildings);
        if (b.name) el("title", {}, shape, b.name + (b.code ? ` (${b.code})` : ""));
      }
    }

    // network links: tunnels straight between buildings; outdoor links along their footpaths (curated ones always shown)
    const linkEls = [];
    for (const e of graph.edges) {
      if (e.kind === "outdoor" && !e.curated) continue;
      const cls = ["link", e.kind === "tunnel" ? "link-tunnel" : "link-outdoor", e.closed ? "link-closed" : ""].join(" ");
      const p = el("path", { d: d(e.pts), class: cls, "data-a": e.a, "data-b": e.b, pathLength: 1 }, lyr.links);
      linkEls.push(p);
      // floors are not drawn on the map: the directions and the status bar name them when they matter
    }

    // transit stops you can route to
    const BADGE = { ion: ["ION", "stop-ion"], hub: ["GO", "stop-go"], grt: ["GRT", "stop-grt"] };
    const stopEls = {};
    for (const c of placeCodes) {
      const p = graph.places[c], [txt, cls] = BADGE[p.kind] || BADGE.grt;
      const g = el("g", { class: "stop " + cls, "data-code": c, "data-x": p.xy[0], "data-y": p.xy[1], tabindex: 0, role: "button", "aria-label": `${c}, ${p.name}` }, lyr.stops);
      el("rect", { x: -11, y: -7, width: 22, height: 14, rx: 4 }, g);
      el("text", { y: 3.2, "text-anchor": "middle" }, g, txt);
      el("title", {}, g, `${p.name}${p.routes && p.routes.length ? " · routes " + p.routes.join(", ") : ""}`);
      g.addEventListener("click", ev => { ev.stopPropagation(); onPick(c); });
      g.addEventListener("keydown", ev => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); onPick(c); } });
      stopEls[c] = g;
    }

    // buildings in the network: clickable nodes with labels
    const nodeEls = {}, labelEls = {};
    for (const c of codes) {
      const [x, y] = at(c), closed = graph.closed(c);
      const g = el("g", { class: "node" + (closed ? " node-closed" : ""), "data-code": c, transform: `translate(${x},${y})`,
        tabindex: closed ? -1 : 0, role: "button", "aria-label": `${c}, ${data.codes[c].name || ""}${closed ? " (closed)" : ""}` }, lyr.nodes);
      el("circle", { r: 16, class: "hit" }, g);            // invisible, finger-sized tap target
      el("circle", { r: 7, class: "dot" }, g);
      el("title", {}, g, `${c} · ${data.codes[c].name || ""}${closed ? " · closed" : ""}`);
      if (!closed) {
        g.addEventListener("click", ev => { ev.stopPropagation(); onPick(c); });
        g.addEventListener("keydown", ev => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); onPick(c); } });
      }
      nodeEls[c] = g;
      labelEls[c] = el("text", { x, y, class: "node-label" + (closed ? " node-closed" : "") }, lyr.labels, c);
    }

    // label placement: try a few offsets around the node, avoid other labels and nodes
    function placeLabels(u) {
      const size = 12 * u, placed = [];
      const nodeBoxes = codes.map(c => { const [x, y] = at(c), r = 9 * u; return [x - r, y - r, x + r, y + r]; });
      const hit = (a, b) => !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
      for (const c of codes) {
        const [x, y] = at(c), w = c.length * size * 0.62, t = labelEls[c];
        const offs = [[11, 4, "start"], [-11, 4, "end"], [0, -11, "middle"], [0, 19, "middle"], [9, -8, "start"], [-9, -8, "end"], [9, 15, "start"], [-9, 15, "end"]];
        let best = null;
        offs.forEach(([dx, dy, anchor], i) => {
          const lx = anchor === "start" ? x + dx * u : anchor === "end" ? x + dx * u - w : x + dx * u - w / 2;
          const box = [lx, y + dy * u - size, lx + w, y + dy * u + 2 * u];
          let score = i * 0.5;
          for (const p of placed) if (hit(p, box)) score += 20;
          for (const n of nodeBoxes) if (hit(n, box)) score += 8;
          if (!best || score < best.score) best = { score, dx, dy, anchor, box };
        });
        placed.push(best.box);
        t.setAttribute("x", x + best.dx * u); t.setAttribute("y", y + best.dy * u);
        t.setAttribute("text-anchor", best.anchor); t.setAttribute("font-size", size);
      }
    }

    // ---- view: pan and zoom by changing the viewBox; keep node and text size constant on screen ----
    function unitsPerPixel() {
      const r = svg.getBoundingClientRect();
      if (!r.width || !r.height) return 1;
      return Math.max(view.w / r.width, view.h / r.height);
    }
    const scaleAt = (g, u) => g.setAttribute("transform", `translate(${g.dataset.x},${g.dataset.y}) scale(${u})`);
    let lastU = 0;
    function apply() {
      svg.setAttribute("viewBox", `${view.x} ${view.y} ${view.w} ${view.h}`);
      const u = unitsPerPixel();
      if (Math.abs(u - lastU) / (lastU || 1) < 0.01) return;
      lastU = u;
      svg.style.setProperty("--u", u);
      const coarse = matchMedia("(pointer: coarse)").matches;
      for (const c of codes) {
        nodeEls[c].querySelector(".dot").setAttribute("r", (graph.closed(c) ? 5 : coarse ? 8 : 7) * u);
        nodeEls[c].querySelector(".hit").setAttribute("r", (coarse ? 22 : 11) * u);
      }
      for (const g of lyr.stops.children) scaleAt(g, coarse ? u * 1.25 : u);
      for (const m of lyr.route.querySelectorAll(".route-marker")) scaleAt(m, u);
      for (const m of lyr.me.querySelectorAll(".me-dot")) scaleAt(m, u);
      placeLabels(u);
    }
    function zoomAt(factor, cx, cy) {
      const nw = Math.min(Math.max(view.w * factor, 120), home.w * 3);
      const k = nw / view.w;
      view = { x: cx - (cx - view.x) * k, y: cy - (cy - view.y) * k, w: view.w * k, h: view.h * k };
      apply();
    }
    function toWorld(clientX, clientY) {
      const pt = svg.createSVGPoint(); pt.x = clientX; pt.y = clientY;
      const p = pt.matrixTransform(svg.getScreenCTM().inverse());
      return [p.x, p.y];
    }
    // screen pixels covered by other UI (search card, status bar, panel or sheet): fit content into the rest
    let insets = { top: 0, right: 0, bottom: 0, left: 0 }, lastBounds = null;
    function fit(bounds, animate = true) {
      lastBounds = bounds;
      const b = bounds || home, pad = bounds ? 50 : 0;
      const target = { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad };
      const r = svg.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const visW = Math.max(80, r.width - insets.left - insets.right), visH = Math.max(80, r.height - insets.top - insets.bottom);
      const aspect = visW / visH;
      if (target.w / target.h < aspect) { const nw = target.h * aspect; target.x -= (nw - target.w) / 2; target.w = nw; }
      else { const nh = target.w / aspect; target.y -= (nh - target.h) / 2; target.h = nh; }
      if (bounds && target.w < 420) { const s = 420 / target.w; target.x -= (target.w * s - target.w) / 2; target.y -= (target.h * s - target.h) / 2; target.w *= s; target.h *= s; }
      // grow the view so the fitted area lands in the visible part between the insets
      const k = target.w / visW;                                                    // world units per pixel
      target.x -= insets.left * k; target.y -= insets.top * k;
      target.w = r.width * k; target.h = r.height * k;
      const reduce = !animate || matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (reduce) { view = target; apply(); return; }
      const from = { ...view }, t0 = performance.now(), dur = 350;
      const step = now => {
        const t = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - t, 3);
        view = { x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, w: from.w + (target.w - from.w) * e, h: from.h + (target.h - from.h) * e };
        apply();
        if (t < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }

    // ---- pan, pinch and tap ----
    svg.addEventListener("wheel", ev => {
      ev.preventDefault();
      const [cx, cy] = toWorld(ev.clientX, ev.clientY);
      zoomAt(Math.exp(ev.deltaY * 0.0015), cx, cy);
    }, { passive: false });
    const pointers = new Map();                       // id -> { down: [x, y], last: [x, y], type }
    let pinch = null, moved = false;
    svg.addEventListener("pointerdown", ev => {
      if (ev.button !== 0) return;
      pointers.set(ev.pointerId, { down: [ev.clientX, ev.clientY], last: [ev.clientX, ev.clientY], type: ev.pointerType });
      if (pointers.size === 1) moved = false;
      if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a.last[0] - b.last[0], a.last[1] - b.last[1]); moved = true; }
    });
    svg.addEventListener("pointermove", ev => {
      const p = pointers.get(ev.pointerId);
      if (!p) return;
      const prev = p.last;
      p.last = [ev.clientX, ev.clientY];
      if (pointers.size === 2 && pinch) {
        const [a, b] = [...pointers.values()], dist = Math.hypot(a.last[0] - b.last[0], a.last[1] - b.last[1]);
        const [cx, cy] = toWorld((a.last[0] + b.last[0]) / 2, (a.last[1] + b.last[1]) / 2);
        zoomAt(pinch / dist, cx, cy); pinch = dist;
        return;
      }
      // a tap only becomes a pan once the pointer has moved far enough from where it went down
      if (!moved) {
        if (Math.hypot(ev.clientX - p.down[0], ev.clientY - p.down[1]) < (TAP_SLOP[p.type] || 6)) return;
        moved = true;
        svg.classList.add("panning");
      }
      const u = unitsPerPixel();
      view.x -= (ev.clientX - prev[0]) * u; view.y -= (ev.clientY - prev[1]) * u;
      apply();
    });
    const up = ev => { pointers.delete(ev.pointerId); if (pointers.size < 2) pinch = null; if (!pointers.size) svg.classList.remove("panning"); };
    svg.addEventListener("pointerup", up);
    svg.addEventListener("pointercancel", up);
    svg.addEventListener("click", ev => { if (moved) { ev.stopPropagation(); moved = false; } }, true);
    new ResizeObserver(() => { lastU = 0; apply(); }).observe(svg);

    // ---- route drawing ----
    function boundsOf(points) {
      const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) || 1, h: Math.max(...ys) - Math.min(...ys) || 1 };
    }
    const allEls = c => [nodeEls[c], labelEls[c], stopEls[c]].filter(Boolean);
    function clearRoute() {
      lyr.route.innerHTML = "";
      svg.classList.remove("has-route");
      for (const c of [...codes, ...placeCodes]) for (const e of allEls(c)) e.classList.remove("on-route", "is-start", "is-end", "is-stop");
    }
    // routes: [{ legs, start, end }]; options: { numbered: bool, stops: [codes] }
    function showRoutes(routes, options = {}) {
      clearRoute();
      const pts = [];
      const legsSeen = new Set();
      for (const r of routes) for (const leg of r.legs) {
        const k = leg.from < leg.to ? leg.from + "|" + leg.to : leg.to + "|" + leg.from;
        if (legsSeen.has(k)) continue;
        legsSeen.add(k);
        el("path", { d: d(leg.pts), class: "route-casing" }, lyr.route);
        if (leg.kind === "outdoor" && leg.pts.length >= 4) {
          // centre -> door and door -> centre are indoor walking; only the middle is outside
          const n = leg.pts.length;
          const stubs = [graph.isPlace && graph.isPlace(leg.from) ? null : leg.pts.slice(0, 2), graph.isPlace && graph.isPlace(leg.to) ? null : leg.pts.slice(n - 2)];
          for (const stub of stubs) if (stub) el("path", { d: d(stub), class: "route-leg route-inside", "data-from": leg.from, "data-to": leg.to }, lyr.route);
          el("path", { d: d(leg.pts.slice(1, n - 1)), class: "route-leg route-outdoor", "data-from": leg.from, "data-to": leg.to }, lyr.route);
        } else {
          el("path", { d: d(leg.pts), class: "route-leg route-" + leg.kind, "data-from": leg.from, "data-to": leg.to }, lyr.route);
        }
        pts.push(...leg.pts);
      }
      const on = new Set(routes.flatMap(r => r.legs.flatMap(l => [l.from, l.to])).concat(routes.map(r => r.start)));
      for (const c of on) for (const e of allEls(c)) e.classList.add("on-route");
      if (routes.length === 1 && !options.stops) {
        const r = routes[0];
        for (const e of allEls(r.start)) e.classList.add("is-start");
        for (const e of allEls(r.end)) e.classList.add("is-end");
      }
      (options.stops || []).forEach((c, i) => {
        if (!nodeEls[c]) return;
        for (const e of allEls(c)) e.classList.add("is-stop", "on-route");
        if (options.numbered) {
          const [x, y] = at(c);
          const m = el("g", { class: "route-marker", "data-x": x, "data-y": y }, lyr.route);
          scaleAt(m, unitsPerPixel());
          el("circle", { cx: 0, cy: -20, r: 9 }, m);
          el("text", { x: 0, y: -16.5, "text-anchor": "middle" }, m, String(i + 1));
        }
      });
      for (const c of options.stops || []) if (at(c)) pts.push(at(c));
      if (pts.length) { routeShown = true; svg.classList.add("has-route"); fit(boundsOf(pts)); }
    }

    // ---- where you are ----
    function showMe(xy, accuracy) {
      lyr.me.innerHTML = "";
      if (!xy) return;
      el("circle", { cx: xy[0], cy: xy[1], r: Math.max(5, accuracy || 0), class: "me-accuracy" }, lyr.me);
      const g = el("g", { class: "me-dot", "data-x": xy[0], "data-y": xy[1] }, lyr.me);
      scaleAt(g, unitsPerPixel());
      el("circle", { r: 13, class: "me-halo" }, g);
      el("circle", { r: 7, class: "me-core" }, g);
    }

    // ---- boot-up: grow the network from the middle of campus outwards on a blank map, then fade the map in ----
    const BOOT_STEP_MS = 110;                          // per ring of buildings
    const BOOT_BACKGROUND_MS = 900;                    // fade-in of roads, paths, buildings and stops
    const BOOT_BACKGROUND_START = 0.65;                // the fade starts this far through drawing the network
    function boot() {
      const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (opts.animate === false || reduce) return Promise.resolve();
      const cx = xs.reduce((a, b) => a + b, 0) / xs.length, cy = ys.reduce((a, b) => a + b, 0) / ys.length;
      const centre = codes.reduce((best, c) => Math.hypot(at(c)[0] - cx, at(c)[1] - cy) < Math.hypot(at(best)[0] - cx, at(best)[1] - cy) ? c : best, codes[0]);
      // breadth-first over the drawn links; anything left over (Village 1 has no links) joins by distance
      const nbr = {};
      for (const p of linkEls) { (nbr[p.dataset.a] = nbr[p.dataset.a] || []).push(p.dataset.b); (nbr[p.dataset.b] = nbr[p.dataset.b] || []).push(p.dataset.a); }
      const layer = { [centre]: 0 };
      let frontier = [centre], depth = 0;
      while (frontier.length) {
        const next = [];
        for (const c of frontier) for (const v of nbr[c] || []) if (layer[v] === undefined && nodeEls[v]) { layer[v] = depth + 1; next.push(v); }
        frontier = next; depth++;
      }
      const rest = codes.filter(c => layer[c] === undefined).sort((a, b) => Math.hypot(at(a)[0] - cx, at(a)[1] - cy) - Math.hypot(at(b)[0] - cx, at(b)[1] - cy));
      rest.forEach((c, i) => { layer[c] = depth + i; });
      const STEP = BOOT_STEP_MS;
      svg.classList.add("booting");
      svg.style.setProperty("--bg-fade-ms", BOOT_BACKGROUND_MS + "ms");
      const show = (els, ms) => setTimeout(() => els.forEach(e => e.classList.add("grown")), ms);
      for (const c of codes) show(allEls(c), layer[c] * STEP);
      for (const p of linkEls) {
        const la = layer[p.dataset.a] ?? 0, lb = layer[p.dataset.b] ?? 0;
        p.style.setProperty("--grow-ms", STEP * 1.6 + "ms");
        show([p], Math.min(la, lb) * STEP + 40);
      }
      // as the network finishes drawing, the map underneath fades in
      const graphDone = (Math.max(...Object.values(layer)) + 1) * STEP + STEP * 1.6;
      const fadeStart = Math.round(graphDone * BOOT_BACKGROUND_START);
      setTimeout(() => svg.classList.add("bg-in"), fadeStart);
      show([...lyr.stops.children], fadeStart);
      return new Promise(done => setTimeout(() => {
        svg.classList.remove("booting", "bg-in"); svg.classList.add("booted"); done();
      }, Math.max(graphDone, fadeStart + BOOT_BACKGROUND_MS) + 100));
    }

    apply();
    let routeShown = false;                            // a route drawn before the first frame keeps its own view
    requestAnimationFrame(() => { if (!routeShown) fit(null, false); });
    const booted = boot();
    return {
      showRoutes, clearRoute, showMe, booted,
      fit: () => fit(null),
      setInsets: next => { insets = { ...insets, ...next }; },
      refit: () => fit(lastBounds),
      zoomIn: () => zoomAt(1 / 1.4, view.x + view.w / 2, view.y + view.h / 2),
      zoomOut: () => zoomAt(1.4, view.x + view.w / 2, view.y + view.h / 2),
      focus: xy => fit({ x: xy[0] - 80, y: xy[1] - 80, w: 160, h: 160 }),
      highlightLeg: (from, to) => {
        for (const p of lyr.route.querySelectorAll(".route-leg")) p.classList.toggle("leg-focus", p.dataset.from === from && p.dataset.to === to);
      }
    };
  }

  root.UWMap = { createMap };
})(self);
