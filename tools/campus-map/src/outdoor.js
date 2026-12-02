// Outdoor walking links between buildings, routed along real OpenStreetMap footpaths.
// Adds `outdoor: [{a, b, len, pts, curated}]` to campus-map.json.
//   a, b     building codes
//   len      metres: indoor walk from a's centre to the door, the footpath route, then the door to b's centre
//   pts      the polyline drawn on the map (centre -> door -> footpaths -> door -> centre), in map metres
//   curated  true for the four outdoor links the original map shows
// Usage: node outdoor.js <campus.json> <geo.json> <campus-map.json (read and updated)>
const fs = require('fs'), path = require('path');
const net = require(path.join(__dirname, '..', '..', '..', 'app', 'network.js'));
const [,, campusPath, geoPath, mapPath] = process.argv;
const osm = JSON.parse(fs.readFileSync(campusPath, 'utf8'));
const geo = JSON.parse(fs.readFileSync(geoPath, 'utf8'));
const out = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
const LAT0 = 43.4715, LON0 = -80.5460, KX = Math.cos(LAT0 * Math.PI / 180) * 111320, KY = 110540;
const proj = (lat, lon) => [+((lon - LON0) * KX).toFixed(1), +(-(lat - LAT0) * KY).toFixed(1)];
const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);

const MAX_STRAIGHT = 550;   // only consider building pairs this close (metres, straight line)
const MAX_ROUTE = 600;      // and whose walking route is at most this long
const NEAREST = 4;          // keep each building's N nearest outdoor neighbours (plus the curated links)

// ---- walkable graph: footpaths, sidewalks, crossings, steps, campus service roads ----
const WALK = new Set(["footway", "path", "pedestrian", "steps", "cycleway", "living_street", "service", "track", "residential", "unclassified"]);
const nodes = new Map();            // "x,y" -> { p, adj: [[key, len]] }
const k = p => p[0].toFixed(1) + "," + p[1].toFixed(1);
const addNode = p => { const id = k(p); if (!nodes.has(id)) nodes.set(id, { p, adj: [] }); return id; };
for (const e of osm.elements) {
  if (e.type !== "way" || !e.geometry) continue;
  const t = e.tags || {};
  if (!WALK.has(t.highway)) continue;
  if (t.indoor || t.tunnel || t.covered === "yes" || (t.level && t.level !== "0") || t.access === "private" || t.foot === "no") continue;
  if (t.highway === "service" && (t.service === "parking_aisle" || t.service === "drive-through")) continue;
  const pts = e.geometry.map(g => proj(g.lat, g.lon));
  for (let i = 0; i < pts.length - 1; i++) {
    const a = addNode(pts[i]), b = addNode(pts[i + 1]);
    if (a === b) continue;
    const L = dist(pts[i], pts[i + 1]);
    nodes.get(a).adj.push([b, L]); nodes.get(b).adj.push([a, L]);
  }
}
const nodeIds = [...nodes.keys()];
function nearestNode(p, maxD) {
  let best = null, bd = maxD;
  for (const id of nodeIds) { const d = dist(nodes.get(id).p, p); if (d < bd) { bd = d; best = id; } }
  return best;
}
const segDist = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2)); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };

// ---- doors: each building's mapped entrances snapped onto the footpath graph ----
const B = geo.buildings, codes = net.CODES.filter(c => out.codes[c] && !net.isBuildingClosed(c));   // closed buildings get no outdoor links
const centre = c => out.codes[c].c;
const doors = {};                   // code -> [{ node, door }]  door = the entrance point
const anchorOwner = new Map();      // graph node -> building code
for (const c of codes) {
  const poly = (B[c] && B[c].poly) || [], list = [];
  for (const en of geo.entrances) {
    let d = Infinity; for (let i = 0; i < poly.length - 1; i++) d = Math.min(d, segDist(en.xy, poly[i], poly[i + 1]));
    if (d > 4) continue;
    const n = nearestNode(en.xy, 30);
    if (n) list.push({ node: n, door: en.xy });
  }
  if (!list.length) {                  // no mapped entrances (CIM, RES): use the nearest path to the centre
    const n = nearestNode(centre(c), 120);
    if (n) list.push({ node: n, door: nodes.get(n).p });
  }
  doors[c] = list;
  for (const d of list) if (!anchorOwner.has(d.node)) anchorOwner.set(d.node, c);
}

// ---- Dijkstra from all of a building's doors; the start cost is the indoor walk to that door ----
function dijkstra(c) {
  const distTo = new Map(), prev = new Map(), heap = [];
  const push = (d, id) => { heap.push([d, id]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  for (const d of doors[c]) {
    const s = dist(centre(c), d.door) + dist(d.door, nodes.get(d.node).p);
    if (s < (distTo.has(d.node) ? distTo.get(d.node) : Infinity)) { distTo.set(d.node, s); prev.set(d.node, { door: d.door }); push(s, d.node); }
  }
  while (heap.length) {
    const [du, u] = pop(); if (du > distTo.get(u)) continue;
    for (const [v, L] of nodes.get(u).adj) {
      const nd = du + L;
      if (nd < (distTo.has(v) ? distTo.get(v) : Infinity)) { distTo.set(v, nd); prev.set(v, { node: u }); push(nd, v); }
    }
  }
  return { distTo, prev };
}

// Douglas-Peucker simplification so the polylines stay small
function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const a = pts[0], b = pts[pts.length - 1];
  let idx = -1, dmax = 0;
  for (let i = 1; i < pts.length - 1; i++) { const d = segDist(pts[i], a, b); if (d > dmax) { dmax = d; idx = i; } }
  if (dmax <= tol) return [a, b];
  return [...simplify(pts.slice(0, idx + 1), tol).slice(0, -1), ...simplify(pts.slice(idx), tol)];
}

const candidates = [];
const tunnelKeys = new Set(net.tunnelPairs.map(([a, b]) => net.key(a, b)));
for (const a of codes) {
  if (!doors[a].length) continue;
  const { distTo, prev } = dijkstra(a);
  for (const b of codes) {
    if (b <= a || !doors[b].length) continue;                      // each unordered pair once
    const curated = net.isCuratedOutside(a, b);
    if (!curated && tunnelKeys.has(net.key(a, b))) continue;       // already joined indoors
    if (!curated && dist(centre(a), centre(b)) > MAX_STRAIGHT) continue;
    // best door of b: route cost + indoor walk from that door to b's centre
    let best = null;
    for (const d of doors[b]) {
      if (!distTo.has(d.node)) continue;
      const total = distTo.get(d.node) + dist(nodes.get(d.node).p, d.door) + dist(d.door, centre(b));
      if (!best || total < best.total) best = { total, d };
    }
    if (!best) continue;
    // walk back to a's door, noting any third building the route passes through
    const trail = [best.d.door];
    let u = best.d.node, passesOther = false, startDoor = null;
    for (;;) {
      trail.push(nodes.get(u).p);
      const owner = anchorOwner.get(u);
      if (owner && owner !== a && owner !== b) passesOther = true;
      const pr = prev.get(u);
      if (pr.door) { startDoor = pr.door; break; }
      u = pr.node;
    }
    trail.push(startDoor);
    if (passesOther && !curated) continue;                          // that walk is a→other→b; routing joins those itself
    if (!curated && best.total > MAX_ROUTE) continue;
    const pts = [centre(a), ...simplify(trail.reverse(), 1.5), centre(b)].map(p => [+p[0].toFixed(1), +p[1].toFixed(1)]);
    candidates.push({ a, b, len: Math.round(best.total), pts, curated });
  }
}
// each building keeps its nearest few outdoor neighbours; curated links always stay
const keep = new Set();
for (const c of codes) {
  candidates.filter(e => e.a === c || e.b === c).sort((x, y) => x.len - y.len).slice(0, NEAREST).forEach(e => keep.add(e));
}
out.outdoor = candidates.filter(e => e.curated || keep.has(e)).sort((x, y) => (x.a + x.b).localeCompare(y.a + y.b));
fs.writeFileSync(mapPath, JSON.stringify(out));
const missing = net.OUTSIDE_LINKS.filter(([a, b]) => !out.outdoor.some(e => net.key(e.a, e.b) === net.key(a, b)));
console.log(`outdoor links: ${out.outdoor.length} (${out.outdoor.filter(e => e.curated).length} curated) from ${candidates.length} candidates; walk graph ${nodes.size} nodes`);
if (missing.length) console.log(`  WARNING: no footpath route for ${missing.map(p => p.join("-")).join(", ")}`);
for (const e of out.outdoor.filter(e => e.curated)) console.log(`  ${e.a}-${e.b}: ${e.len} m (straight ${Math.round(dist(centre(e.a), centre(e.b)))} m)`);
