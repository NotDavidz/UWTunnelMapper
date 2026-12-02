// Real-geography campus map: draws CAMPUS_DATA as SVG, pans and zooms, and highlights routes.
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

  function createMap(svg, data, graph, opts) {
    const onPick = opts.onPick || (() => {});
    const codes = graph.codes;
    const xs = codes.map(c => data.codes[c].c[0]), ys = codes.map(c => data.codes[c].c[1]);
    const PAD = 70;
    const home = { x: Math.min(...xs) - PAD, y: Math.min(...ys) - PAD, w: Math.max(...xs) - Math.min(...xs) + 2 * PAD, h: Math.max(...ys) - Math.min(...ys) + 2 * PAD };
    let view = { ...home };

    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    svg.innerHTML = "";
    const world = el("g", { class: "world" }, svg);
    const L = name => el("g", { class: "layer-" + name }, world);
    const lyr = { ground: L("ground"), roads: L("roads"), paths: L("paths"), rail: L("rail"), buildings: L("buildings"),
      links: L("links"), route: L("route"), stops: L("stops"), nodes: L("nodes"), labels: L("labels") };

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
      linkEls.push(el("path", { d: d(e.pts), class: cls }, lyr.links));
    }

    // transit stops
    const STOP_CLASS = { ion: "stop-ion", go: "stop-go", grt: "stop-grt" };
    for (const s of data.stops) {
      if (!STOP_CLASS[s.kind]) continue;
      const g = el("g", { class: "stop " + STOP_CLASS[s.kind], transform: `translate(${s.xy[0]},${s.xy[1]})` }, lyr.stops);
      el("rect", { x: -9, y: -6, width: 18, height: 12, rx: 3 }, g);
      el("text", { y: 3, "text-anchor": "middle" }, g, s.kind.toUpperCase());
      el("title", {}, g, `${s.kind.toUpperCase()} · ${s.name}${s.routes && s.routes.length ? " · routes " + s.routes.join(", ") : ""}`);
    }

    // buildings in the network: clickable nodes with labels
    const nodeEls = {}, labelEls = {};
    for (const c of codes) {
      const [x, y] = data.codes[c].c, closed = graph.closed(c);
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
      const nodeBoxes = codes.map(c => { const [x, y] = data.codes[c].c, r = 9 * u; return [x - r, y - r, x + r, y + r]; });
      const hit = (a, b) => !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
      for (const c of codes) {
        const [x, y] = data.codes[c].c, w = c.length * size * 0.62, t = labelEls[c];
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
      for (const s of lyr.stops.children) s.setAttribute("transform", s.getAttribute("transform").replace(/ scale\([^)]*\)/, "") + ` scale(${u})`);
      for (const m of lyr.route.querySelectorAll(".route-marker")) m.setAttribute("transform", m.getAttribute("transform").replace(/ scale\([^)]*\)/, "") + ` scale(${u})`);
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
    // screen pixels covered by other UI (a phone's bottom sheet, the status pill): fit content into the rest
    let insets = { top: 0, bottom: 0 };
    function fit(bounds, animate = true) {
      const b = bounds || home, pad = bounds ? 60 : 0;
      const padBottom = bounds && !insets.bottom ? 110 : pad;                       // room for the desktop legend
      const target = { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + pad + padBottom };
      const r = svg.getBoundingClientRect();
      const visH = Math.max(80, r.height - insets.top - insets.bottom);
      const aspect = r.width && visH ? r.width / visH : 1;
      if (target.w / target.h < aspect) { const nw = target.h * aspect; target.x -= (nw - target.w) / 2; target.w = nw; }
      else { const nh = target.w / aspect; target.y -= (nh - target.h) / 2; target.h = nh; }
      if (target.w < 420) { const s = 420 / target.w; target.x -= (target.w * s - target.w) / 2; target.y -= (target.h * s - target.h) / 2; target.w *= s; target.h *= s; }
      // grow the view so the fitted area lands in the visible band between the insets
      if (r.height && (insets.top || insets.bottom)) {
        const k = target.h / visH;                                                   // world units per pixel
        target.y -= insets.top * k;
        target.h = r.height * k;
      }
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

    svg.addEventListener("wheel", ev => {
      ev.preventDefault();
      const [cx, cy] = toWorld(ev.clientX, ev.clientY);
      zoomAt(Math.exp(ev.deltaY * 0.0015), cx, cy);
    }, { passive: false });
    const pointers = new Map();
    let pinch = null, moved = false;
    svg.addEventListener("pointerdown", ev => {
      if (ev.button !== 0) return;
      pointers.set(ev.pointerId, [ev.clientX, ev.clientY]);
      moved = false;
      if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); }
    });
    svg.addEventListener("pointermove", ev => {
      if (!pointers.has(ev.pointerId)) return;
      const prev = pointers.get(ev.pointerId);
      pointers.set(ev.pointerId, [ev.clientX, ev.clientY]);
      if (pointers.size === 2 && pinch) {
        const [a, b] = [...pointers.values()], dist = Math.hypot(a[0] - b[0], a[1] - b[1]);
        const [cx, cy] = toWorld((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        zoomAt(pinch / dist, cx, cy); pinch = dist; moved = true;
        return;
      }
      const dx = ev.clientX - prev[0], dy = ev.clientY - prev[1];
      if (!moved && Math.hypot(ev.clientX - prev[0], ev.clientY - prev[1]) < 2) return;
      if (!moved) { moved = true; try { svg.setPointerCapture(ev.pointerId); } catch {} svg.classList.add("panning"); }
      const u = unitsPerPixel();
      view.x -= dx * u; view.y -= dy * u;
      apply();
    });
    const up = ev => { pointers.delete(ev.pointerId); if (pointers.size < 2) pinch = null; if (!pointers.size) svg.classList.remove("panning"); };
    svg.addEventListener("pointerup", up);
    svg.addEventListener("pointercancel", up);
    svg.addEventListener("click", ev => { if (moved) ev.stopPropagation(); }, true);
    new ResizeObserver(() => { lastU = 0; apply(); }).observe(svg);

    // ---- route drawing ----
    function boundsOf(points) {
      const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) || 1, h: Math.max(...ys) - Math.min(...ys) || 1 };
    }
    function clearRoute() {
      lyr.route.innerHTML = "";
      svg.classList.remove("has-route");
      for (const c of codes) nodeEls[c].classList.remove("on-route", "is-start", "is-end", "is-stop");
      for (const c of codes) labelEls[c].classList.remove("on-route");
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
          for (const stub of [leg.pts.slice(0, 2), leg.pts.slice(n - 2)])
            el("path", { d: d(stub), class: "route-leg route-inside", "data-from": leg.from, "data-to": leg.to }, lyr.route);
          el("path", { d: d(leg.pts.slice(1, n - 1)), class: "route-leg route-outdoor", "data-from": leg.from, "data-to": leg.to }, lyr.route);
        } else {
          el("path", { d: d(leg.pts), class: "route-leg route-" + leg.kind, "data-from": leg.from, "data-to": leg.to }, lyr.route);
        }
        pts.push(...leg.pts);
      }
      const on = new Set(routes.flatMap(r => r.legs.flatMap(l => [l.from, l.to])).concat(routes.map(r => r.start)));
      for (const c of on) if (nodeEls[c]) { nodeEls[c].classList.add("on-route"); labelEls[c].classList.add("on-route"); }
      if (routes.length === 1 && !options.stops) {
        const r = routes[0];
        nodeEls[r.start] && nodeEls[r.start].classList.add("is-start");
        nodeEls[r.end] && nodeEls[r.end].classList.add("is-end");
      }
      (options.stops || []).forEach((c, i) => {
        if (!nodeEls[c]) return;
        nodeEls[c].classList.add("is-stop", "on-route");
        labelEls[c].classList.add("on-route");
        if (options.numbered) {
          const [x, y] = data.codes[c].c;
          const m = el("g", { class: "route-marker", transform: `translate(${x},${y}) scale(${unitsPerPixel()})` }, lyr.route);
          el("circle", { cx: 0, cy: -20, r: 9 }, m);
          el("text", { x: 0, y: -16.5, "text-anchor": "middle" }, m, String(i + 1));
        }
      });
      for (const c of options.stops || []) if (data.codes[c]) pts.push(data.codes[c].c);
      if (pts.length) { svg.classList.add("has-route"); fit(boundsOf(pts)); }
    }

    apply();
    requestAnimationFrame(() => fit(null, false));
    return {
      showRoutes, clearRoute,
      fit: () => fit(null),
      setInsets: next => { insets = { ...insets, ...next }; },
      refit: () => { const r = lyr.route.querySelectorAll(".route-leg"); if (!r.length) fit(null); },
      zoomIn: () => zoomAt(1 / 1.4, view.x + view.w / 2, view.y + view.h / 2),
      zoomOut: () => zoomAt(1.4, view.x + view.w / 2, view.y + view.h / 2),
      focus: code => { const [x, y] = data.codes[code].c; fit({ x: x - 60, y: y - 60, w: 120, h: 120 }); },
      highlightLeg: (from, to) => {
        for (const p of lyr.route.querySelectorAll(".route-leg")) p.classList.toggle("leg-focus", p.dataset.from === from && p.dataset.to === to);
      }
    };
  }

  root.UWMap = { createMap };
})(self);
