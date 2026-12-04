// Outdoor walking links between buildings, routed along real OpenStreetMap footpaths.
// Adds `outdoor: [{a, b, len, walk, pts, curated}]` and `passages` (walkways under buildings) to campus-map.json.
//   a, b     building codes
//   len      metres: indoor walk from a's centre to the door, the footpath route, then the door to b's centre
//   walk     metres of that spent outside (len minus the two indoor stubs)
//   pts      the polyline drawn on the map (centre -> door -> footpaths -> door -> centre), in map metres
//   curated  true for the four outdoor links the original map shows
// Usage: node outdoor.js <campus.json> <geo.json> <campus-map.json (read and updated)> [walk-debug.json]
//   The optional 4th argument writes the walk graph (with the reason each way was kept or dropped) for inspection.
const fs = require('fs'), path = require('path');
const net = require(path.join(__dirname, '..', '..', '..', 'app', 'network.js'));
const [,, campusPath, geoPath, mapPath, debugPath] = process.argv;
const osm = JSON.parse(fs.readFileSync(campusPath, 'utf8'));
const geo = JSON.parse(fs.readFileSync(geoPath, 'utf8'));
const out = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
const LAT0 = 43.4715, LON0 = -80.5460, KX = Math.cos(LAT0 * Math.PI / 180) * 111320, KY = 110540;
const proj = (lat, lon) => [+((lon - LON0) * KX).toFixed(1), +(-(lat - LAT0) * KY).toFixed(1)];
const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
const segDist = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2)); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };

const MAX_STRAIGHT = 550;   // consider building pairs this close (metres, straight line)
const MAX_ROUTE = 650;      // whose walking route is at most this long
const DOOR_SNAP = 25;       // how far a mapped entrance may be from the path network

// ---------------------------------------------------------------- building footprints (for "does this cut through a building?")
const footprints = [];
for (const e of osm.elements) {
  if (e.type !== 'way' || !e.geometry || !e.tags || !e.tags.building) continue;
  const t = e.tags;
  if (['roof', 'canopy', 'carport', 'bridge'].includes(t.building)) continue;                          // open or elevated: you walk under it
  if (Number(t['building:min_level']) >= 1 || Number(t.min_level) >= 1 || Number(t.min_height) > 2) continue;   // raised off the ground
  const poly = e.geometry.map(g => proj(g.lat, g.lon));
  const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]);
  footprints.push({ poly, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] });
}
function inPoly(p, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}
const inBuilding = p => footprints.some(f => p[0] >= f.box[0] && p[0] <= f.box[2] && p[1] >= f.box[1] && p[1] <= f.box[3] && inPoly(p, f.poly));
// a straight segment is "outside" if points along it are not inside any building, checked every ~2 m.
// The first and last metre are skipped: doors and path ends sit right on building outlines.
function segmentOutside(a, b) {
  const L = dist(a, b), margin = 1;
  if (L <= 2 * margin) return true;
  const n = Math.max(2, Math.ceil((L - 2 * margin) / 2));
  for (let i = 0; i <= n; i++) {
    const t = (margin + (L - 2 * margin) * i / n) / L;
    if (inBuilding([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])) return false;
  }
  return true;
}

// walking from an outdoor point `a` towards `b`: the last outdoor point before the first building wall (or null if `a` is inside)
function wallPoint(a, b) {
  if (inBuilding(a)) return null;
  const L = dist(a, b), step = 0.5;
  for (let s = step; s <= L; s += step) {
    const t = s / L, p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    if (inBuilding(p)) { const u = Math.max(0, s - step) / L; return [+(a[0] + (b[0] - a[0]) * u).toFixed(1), +(a[1] + (b[1] - a[1]) * u).toFixed(1)]; }
  }
  return null;
}

// ---------------------------------------------------------------- which ways are walkable outdoors
const FOOT = new Set(['footway', 'path', 'pedestrian', 'steps', 'cycleway', 'track']);
const ROADS = new Set(['service', 'residential', 'unclassified', 'living_street']);
// cost multipliers: prefer real footpaths; walking down a road is allowed (it keeps the network joined) but discouraged
const COST = { steps: 1.25, track: 1.15, road: 1.6 };

function classify(t) {
  const hw = t.highway;
  if (!FOOT.has(hw) && !ROADS.has(hw)) return { drop: 'not a walkway' };
  if (t.indoor === 'yes' || t.indoor === 'corridor' || t.highway === 'corridor') return { drop: 'indoor' };
  if (t.level && !/^0(\.0)?$/.test(t.level)) return { drop: 'not ground level' };
  // passages under a building at ground level are outdoor walks even inside a footprint:
  // tunnel=building_passage, and covered walkways like Two Row Path beside ESC
  const passage = t.tunnel === 'building_passage' || (t.covered === 'yes' && !t.bridge && !(Number(t.layer) < 0));
  if (t.tunnel && !passage) return { drop: 'tunnel' };
  if (t.covered === 'yes' && (t.bridge || Number(t.layer) < 0)) return { drop: 'enclosed bridge or underground' };
  const footOk = ['yes', 'designated', 'permissive'].includes(t.foot);
  if (!footOk && (['no', 'private'].includes(t.access) || ['no', 'private'].includes(t.foot))) return { drop: 'no public access' };
  if (t.informal === 'yes' || t.surface === 'grass' || t.trail_visibility === 'no') return { drop: 'informal path' };
  if (t.highway === 'service' && ['parking_aisle', 'drive-through'].includes(t.service)) return { drop: 'parking aisle' };
  if (t.construction || t['construction:highway']) return { drop: 'under construction' };
  const road = ROADS.has(hw) && !footOk;
  return { cost: road ? COST.road : COST[hw] || 1, passage, area: t.area === 'yes', kind: road ? 'road' : hw };
}

// ---------------------------------------------------------------- walk graph
const nodes = new Map();            // "x,y" -> { p, adj: [[key, len, cost]] }
const key = p => p[0].toFixed(1) + ',' + p[1].toFixed(1);
const addNode = p => { const id = key(p); if (!nodes.has(id)) nodes.set(id, { p, adj: [] }); return id; };
const link = (p, q, cost) => {
  const a = addNode(p), b = addNode(q);
  if (a === b) return;
  const L = dist(p, q);
  nodes.get(a).adj.push([b, L, L * cost]); nodes.get(b).adj.push([a, L, L * cost]);
};
const debug = { kept: [], dropped: [] };
const passages = [];                // ways that pass under a building at ground level (saved for the map data)
let droppedInside = 0;
for (const e of osm.elements) {
  if (e.type !== 'way' || !e.geometry) continue;
  const t = e.tags || {};
  if (!t.highway) continue;
  const c = classify(t);
  const pts = e.geometry.map(g => proj(g.lat, g.lon));
  if (c.drop) { if (c.drop !== 'not a walkway') debug.dropped.push({ id: e.id, why: c.drop, pts }); continue; }
  for (let i = 0; i < pts.length - 1; i++) {
    // footways drawn through a building without an indoor tag are corridors, not outdoor paths
    if (!c.passage && !segmentOutside(pts[i], pts[i + 1])) {
      // keep the outdoor stub up to the wall on each side: where a corridor meets a wall is a doorway
      droppedInside++;
      debug.dropped.push({ id: e.id, why: 'runs through a building', pts: [pts[i], pts[i + 1]] });
      for (const [from, to] of [[pts[i], pts[i + 1]], [pts[i + 1], pts[i]]]) {
        const wall = wallPoint(from, to);
        if (wall && dist(from, wall) > 0.5) link(from, wall, c.cost);
      }
      continue;
    }
    link(pts[i], pts[i + 1], c.cost);
  }
  debug.kept.push({ id: e.id, kind: c.kind, pts });
  if (c.passage) passages.push(pts.map(p => [+p[0].toFixed(1), +p[1].toFixed(1)]));
  // plazas (pedestrian areas) can be crossed directly, not only walked around the edge
  if (c.area && pts.length > 3) {
    const ring = pts.slice(0, -1);
    for (let i = 0; i < ring.length; i++) for (let j = i + 2; j < ring.length; j++) {
      if (i === 0 && j === ring.length - 1) continue;
      const m = [(ring[i][0] + ring[j][0]) / 2, (ring[i][1] + ring[j][1]) / 2];
      if (inPoly(m, ring) && segmentOutside(ring[i], ring[j])) link(ring[i], ring[j], 1);
    }
  }
}
function components() {
  const comp = new Map(), sizes = []; let id = 0;
  for (const s of nodes.keys()) {
    if (comp.has(s)) continue;
    const stack = [s]; comp.set(s, id); let size = 0;
    while (stack.length) { const u = stack.pop(); size++; for (const [v] of nodes.get(u).adj) if (!comp.has(v)) { comp.set(v, id); stack.push(v); } }
    sizes.push(size); id++;
  }
  return { comp, sizes };
}
// close mapping gaps: a path end that stops just short of another part of the network (and can reach it
// without crossing a building) is joined to it
const GAP = 6;
let gapsClosed = 0;
{
  const { comp } = components();
  const ids = [...nodes.keys()];
  for (const id of ids) {
    const n = nodes.get(id);
    if (new Set(n.adj.map(a => a[0])).size !== 1) continue;            // dead ends only
    let best = null;
    for (const other of ids) {
      if (comp.get(other) === comp.get(id)) continue;
      const d = dist(n.p, nodes.get(other).p);
      if (d <= GAP && (!best || d < best.d) && segmentOutside(n.p, nodes.get(other).p)) best = { other, d };
    }
    if (best) { link(n.p, nodes.get(best.other).p, 1); gapsClosed++; }
  }
}
// then keep only the largest connected piece, so doors never snap onto an isolated scrap of path
{
  const { comp, sizes } = components();
  const best = sizes.indexOf(Math.max(...sizes));
  for (const s of [...nodes.keys()]) if (comp.get(s) !== best) nodes.delete(s);
}
const liveIds = [...nodes.keys()];

// ---------------------------------------------------------------- doors
// each building's mapped entrances (not emergency exits), joined to the nearest path point that can be
// reached without cutting through a building
const B = geo.buildings, codes = net.CODES.filter(c => out.codes[c] && !net.isBuildingClosed(c));   // closed buildings get no outdoor links
const centre = c => out.codes[c] ? out.codes[c].c : places[c].xy;
const places = {};             // transit stops you can route to, filled in below
function snapDoor(p, maxD) {
  const near = liveIds.map(id => [id, dist(nodes.get(id).p, p)]).filter(([, d]) => d <= maxD).sort((a, b) => a[1] - b[1]);
  for (const [id] of near.slice(0, 12)) if (segmentOutside(p, nodes.get(id).p)) return id;
  return null;
}
const doors = {}, doorless = [];
for (const c of codes) {
  const poly = (B[c] && B[c].poly) || [], list = [];
  for (const en of geo.entrances) {
    if (en.entrance === 'emergency') continue;
    let d = Infinity; for (let i = 0; i < poly.length - 1; i++) d = Math.min(d, segDist(en.xy, poly[i], poly[i + 1]));
    if (d > 4) continue;
    const n = snapDoor(en.xy, DOOR_SNAP);
    if (n) list.push({ node: n, door: en.xy });
  }
  const mapped = list.length;
  // a footway that dead-ends at the wall is a door in practice, even when no entrance is mapped
  // (this includes corridors whose indoor part was dropped above: they stop right at the doorway)
  for (const id of liveIds) {
    const n = nodes.get(id);
    if (!n || new Set(n.adj.map(a => a[0])).size !== 1) continue;
    let d = Infinity; for (let i = 0; i < poly.length - 1; i++) d = Math.min(d, segDist(n.p, poly[i], poly[i + 1]));
    if (d <= 3 && !list.some(x => x.node === id)) list.push({ node: id, door: n.p, inferred: true });
  }
  if (!mapped) doorless.push(c);
  if (!list.length) {
    // nothing at all (CIM is part of DC and has no outline of its own): use the outline point nearest the paths
    const ring = poly.length ? poly : [centre(c)];
    let best = null;
    for (const p of ring) { const n = snapDoor(p, 40); if (n) { const d = dist(nodes.get(n).p, p); if (!best || d < best.d) best = { node: n, door: p, d }; } }
    if (!best) { const n = snapDoor(centre(c), 120); if (n) best = { node: n, door: nodes.get(n).p }; }
    if (best) list.push(best);
  }
  doors[c] = list;
}

// ---------------------------------------------------------------- transit stops as places you can route to
// Platforms of one station are merged into one place. Stops have no inside: a walk ends right at the stop.
const PLACE_RULES = [
  { code: "ION", name: "ION: University of Waterloo station", kind: "ion", match: s => s.kind === "ion" && s.name === "University of Waterloo" },
  { code: "UWS", name: "University of Waterloo Station (GO and GRT)", kind: "hub", match: s => (s.kind === "go" && /University of Waterloo/.test(s.name)) || (s.kind === "grt" && s.name === "University of Waterloo Station") },
  { code: "LWP", name: "Laurier-Waterloo Park station (ION and GRT)", kind: "ion", match: s => /Laurier - Waterloo Park/.test(s.name) },
  { code: "GRT-COL", name: "GRT: Columbia / University of Waterloo", kind: "grt", match: s => s.name === "Columbia / University of Waterloo" },
  { code: "GRT-CV1", name: "GRT: Columbia / Village 1", kind: "grt", match: s => s.name.includes("Village 1") },
  { code: "GRT-BMH", name: "GRT: Ring Rd / B.C. Matthews Hall", kind: "grt", match: s => s.name.includes("Matthews Hall") },
  { code: "GRT-UC", name: "GRT: Ring Rd / University Club", kind: "grt", match: s => /University Club/.test(s.name) },
  { code: "GRT-EV3", name: "GRT: Ring Rd / Environment 3", kind: "grt", match: s => /Environment 3/.test(s.name) },
  { code: "GRT-UAW", name: "GRT: University Ave / University of Waterloo", kind: "grt", match: s => s.name === "University Ave. / University of Waterloo" },
  { code: "GRT-UAR", name: "GRT: University Ave / Ring Rd", kind: "grt", match: s => s.name === "University Ave. / Ring Rd." },
  { code: "GRT-UAP", name: "GRT: University Ave / Phillip", kind: "grt", match: s => s.name === "University Ave. / Phillip" }
];
for (const rule of PLACE_RULES) {
  const hits = (out.stops || []).filter(rule.match);
  if (!hits.length) continue;
  const xy = [hits.reduce((t, h) => t + h.xy[0], 0) / hits.length, hits.reduce((t, h) => t + h.xy[1], 0) / hits.length].map(v => +v.toFixed(1));
  const routes = [...new Set(hits.flatMap(h => h.routes || []))];
  places[rule.code] = { code: rule.code, name: rule.name, kind: rule.kind, xy, routes };
  // each platform is a way in; join it to the paths without cutting through a building
  const list = [];
  for (const h of hits) { const n = snapDoor(h.xy, 60); if (n) list.push({ node: n, door: h.xy }); }
  doors[rule.code] = list;
}
const placeCodes = Object.keys(places).filter(c => doors[c].length);
out.places = placeCodes.map(c => places[c]);
// map projection, so the app can place a GPS position on the map
out.projection = { lat0: LAT0, lon0: LON0, kx: KX, ky: KY };

// ---------------------------------------------------------------- Dijkstra on cost, tracking real length
function dijkstra(c) {
  const cost = new Map(), len = new Map(), prev = new Map(), heap = [];
  const push = (d, id) => { heap.push([d, id]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  for (const d of doors[c]) {
    const s = dist(centre(c), d.door) + dist(d.door, nodes.get(d.node).p);
    if (s < (cost.has(d.node) ? cost.get(d.node) : Infinity)) { cost.set(d.node, s); len.set(d.node, s); prev.set(d.node, { door: d.door }); push(s, d.node); }
  }
  while (heap.length) {
    const [cu, u] = pop(); if (cu > cost.get(u)) continue;
    for (const [v, L, C] of nodes.get(u).adj) {
      const nc = cu + C;
      if (nc < (cost.has(v) ? cost.get(v) : Infinity)) { cost.set(v, nc); len.set(v, len.get(u) + L); prev.set(v, { node: u }); push(nc, v); }
    }
  }
  return { cost, len, prev };
}

function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const a = pts[0], b = pts[pts.length - 1];
  let idx = -1, dmax = 0;
  for (let i = 1; i < pts.length - 1; i++) { const d = segDist(pts[i], a, b); if (d > dmax) { dmax = d; idx = i; } }
  if (dmax <= tol) return [a, b];
  return [...simplify(pts.slice(0, idx + 1), tol).slice(0, -1), ...simplify(pts.slice(idx), tol)];
}

// every nearby pair gets its own direct walk, so routes never detour through a third building's centre
const tunnelKeys = new Set(net.tunnelPairs.map(([a, b]) => net.key(a, b)));
const links = [];
let doorways = 0;
const everyone = [...codes, ...placeCodes];
for (const a of everyone) {
  if (!doors[a].length) continue;
  const { cost, len, prev } = dijkstra(a);
  for (const b of everyone) {
    if (b <= a || !doors[b].length) continue;
    if (places[a] && places[b]) continue;                           // stop to stop is not a walk we route
    const curated = net.isCuratedOutside(a, b);
    if (!curated && tunnelKeys.has(net.key(a, b))) continue;       // already joined indoors
    if (!curated && dist(centre(a), centre(b)) > MAX_STRAIGHT) continue;
    let best = null;
    for (const d of doors[b]) {
      if (!cost.has(d.node)) continue;
      const tail = dist(nodes.get(d.node).p, d.door) + dist(d.door, centre(b));
      const c = cost.get(d.node) + tail;
      if (!best || c < best.c) best = { c, len: len.get(d.node) + tail, d };
    }
    if (!best) continue;
    if (!curated && best.len > MAX_ROUTE) continue;
    const trail = [best.d.door];
    let u = best.d.node, startDoor = null;
    for (;;) { trail.push(nodes.get(u).p); const pr = prev.get(u); if (pr.door) { startDoor = pr.door; break; } u = pr.node; }
    trail.push(startDoor);
    const pts = [centre(a), ...simplify(trail.reverse(), 1.5), centre(b)].map(p => [+p[0].toFixed(1), +p[1].toFixed(1)]);
    // the walk inside each building (centre to door) is indoors; only the part in between is outside
    const inside = dist(centre(a), startDoor) + dist(best.d.door, centre(b));
    const walk = Math.round(best.len - inside);
    if (walk < 5 && !curated) { doorways++; continue; }               // doors that touch: a doorway between buildings, not a walk outside
    links.push({ a, b, len: Math.round(best.len), walk, pts, curated });
  }
}
out.outdoor = links.sort((x, y) => (x.a + x.b).localeCompare(y.a + y.b));
out.passages = passages;
fs.writeFileSync(mapPath, JSON.stringify(out));
if (debugPath) {
  debug.doors = Object.fromEntries(Object.entries(doors).map(([c, l]) => [c, l.map(d => ({ door: d.door, node: nodes.get(d.node).p }))]));
  fs.writeFileSync(debugPath, JSON.stringify(debug));
}
const missing = net.OUTSIDE_LINKS.filter(([a, b]) => !out.outdoor.some(e => net.key(e.a, e.b) === net.key(a, b)));
const why = {}; for (const d of debug.dropped) why[d.why] = (why[d.why] || 0) + 1;
console.log(`outdoor links: ${out.outdoor.length} (${out.outdoor.filter(e => e.curated).length} curated); places ${out.places.map(p => p.code).join(" ")}; walk graph ${nodes.size} nodes; ${gapsClosed} mapping gaps closed; ${doorways} touching-door pairs skipped`);
console.log(`  dropped ways: ${Object.entries(why).map(([k, v]) => `${k} ${v}`).join(', ')}`);
if (doorless.length) console.log(`  no mapped entrance (using path dead-ends or nearest point): ${doorless.join(' ')}`);
if (missing.length) console.log(`  WARNING: no footpath route for ${missing.map(p => p.join('-')).join(', ')}`);
for (const e of out.outdoor.filter(e => e.curated)) console.log(`  ${e.a}-${e.b}: ${e.len} m (straight ${Math.round(dist(centre(e.a), centre(e.b)))} m)`);
