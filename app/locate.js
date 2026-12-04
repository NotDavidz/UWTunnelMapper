// Where am I, and what is the next step? Pure functions over the map data, so they can be tested without a phone.
// GPS is only a rough guide on campus (often 10-50 m off, worse indoors), so every answer allows for its accuracy.
// Browser global `UWLocate`; Node `require`.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.UWLocate = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const ARRIVED_M = 25;          // this close to the destination counts as there
  const OFF_ROUTE_M = 45;        // further than this (plus GPS accuracy) from the route counts as off it
  const NEAR_BUILDING_M = 60;    // "near X" when outside a building but this close to it
  const ON_CAMPUS_M = 1500;      // further than this from campus counts as off campus

  // latitude/longitude -> map metres, the same projection the map data was built with
  function toMap(lat, lon, proj) {
    return [(lon - proj.lon0) * proj.kx, -(lat - proj.lat0) * proj.ky];
  }
  function toLatLon(xy, proj) {
    return { lat: proj.lat0 - xy[1] / proj.ky, lon: proj.lon0 + xy[0] / proj.kx };
  }

  function inPoly(p, poly) {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  }
  // closest point on segment a-b to p: { d, t } (t = 0..1 along the segment)
  function onSegment(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2));
    return { d: Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy), t };
  }

  // Which building (or stop) is this position in or near? { code, inside, distance } or null
  function whereAmI(data, graph, xy) {
    for (const b of data.buildings) {
      if (!b.code || !graph.adj[b.code]) continue;
      for (const poly of b.polys || [b.poly]) if (poly.length > 2 && inPoly(xy, poly)) return { code: b.code, inside: true, distance: 0 };
    }
    let best = null;
    for (const c of [...graph.codes, ...(graph.placeCodes || [])]) {
      if (graph.closed(c)) continue;
      const p = graph.pos(c), d = Math.hypot(p[0] - xy[0], p[1] - xy[1]);
      if (!best || d < best.distance) best = { code: c, inside: false, distance: d };
    }
    return best;
  }

  function campusCentre(graph) {
    const ps = graph.codes.map(c => graph.pos(c));
    return [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length];
  }

  const polyLen = pts => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);

  // How far along a route is this position?
  // Returns { leg, legIndex, offRoute (m), legLeft (m), totalLeft (m), arrived }
  // Distances are in route metres: each leg's drawn length is scaled to the leg's walking length.
  function progress(route, xy, accuracy = 0) {
    if (!route || !route.legs.length) return null;
    let best = null;
    route.legs.forEach((leg, i) => {
      const pts = leg.pts, drawn = polyLen(pts) || 1;
      let along = 0;
      for (let k = 0; k < pts.length - 1; k++) {
        const seg = Math.hypot(pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1]);
        const { d, t } = onSegment(xy, pts[k], pts[k + 1]);
        // prefer later legs on ties, so standing in a building counts as having arrived at it
        if (!best || d < best.d - 0.5 || (Math.abs(d - best.d) <= 0.5 && i > best.i)) best = { d, i, done: (along + t * seg) / drawn };
        along += seg;
      }
    });
    const leg = route.legs[best.i];
    const legLeft = Math.round(leg.len * (1 - best.done));
    const totalLeft = legLeft + route.legs.slice(best.i + 1).reduce((s, l) => s + l.len, 0);
    const end = route.legs[route.legs.length - 1].pts.slice(-1)[0];
    const arrived = Math.hypot(end[0] - xy[0], end[1] - xy[1]) <= ARRIVED_M + Math.min(accuracy, 30);
    return { leg, legIndex: best.i, offRoute: Math.max(0, best.d - accuracy) > OFF_ROUTE_M ? Math.round(best.d) : 0, legLeft, totalLeft, arrived };
  }

  // Plain-language next step for the status bar: { title, sub, kind }
  //   names: code -> display name; floorName: floor number -> "3rd floor"
  function guidance(route, prog, names, floorName) {
    if (!prog) return null;
    const to = route.end, nameTo = names(to);
    if (prog.arrived) return { kind: "arrived", title: `You're at ${to}`, sub: nameTo };
    if (prog.offRoute) return { kind: "off", title: "You're off the route", sub: `About ${prog.offRoute} m from it` };
    const leg = prog.leg, mins = Math.max(1, Math.round(prog.totalLeft / 80));
    let title;
    if (leg.kind === "outdoor") {
      const next = route.legs[prog.legIndex + 1];
      title = next && next.kind === "outdoor" ? `Walk outside past ${leg.to}` : `Walk outside to ${leg.to}`;
    } else {
      const floors = leg.toFloor != null ? ` (${floorName(leg.toFloor)})` : "";
      title = `${leg.fromFloor != null && leg.toFloor != null ? "Bridge" : "Tunnel"} to ${leg.to}${floors}`;
    }
    return { kind: "step", title, sub: `${prog.legLeft} m to ${leg.to} · ${mins} min to ${to}` };
  }

  return { ARRIVED_M, OFF_ROUTE_M, NEAR_BUILDING_M, ON_CAMPUS_M, toMap, toLatLon, whereAmI, campusCentre, progress, guidance, inPoly };
});
