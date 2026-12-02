// Build the data for the real-geography map from campus.json (Overpass-style) + geo.json (matched buildings).
// Usage: node realdata.js <campus.json> <geo.json> <out realmap.json>
const fs = require('fs');
const [,, campusPath, geoPath, outPath] = process.argv;
const osm = JSON.parse(fs.readFileSync(campusPath, 'utf8'));
const geo = JSON.parse(fs.readFileSync(geoPath, 'utf8'));
const LAT0 = 43.4715, LON0 = -80.5460, KX = Math.cos(LAT0 * Math.PI / 180) * 111320, KY = 110540;
const proj = (lat, lon) => [+((lon - LON0) * KX).toFixed(1), +(-(lat - LAT0) * KY).toFixed(1)];

const adj = {
 EXP:["LHI","BMH"], BMH:["LHI","EXP"], LHI:["EXP","BMH"], PAC:["SLC"], SLC:["PAC","MC"],
 MC:["C2","QNC","SLC","M4"], M4:["MC","DC","M3"], M3:["DC","M4"], DC:["C2","CIM","M3","M4"],
 QNC:["MC","B2"], C2:["MC","DC","ESC"], CIM:["DC","EIT","E3"], ESC:["C2","B1","EIT"],
 B2:["B1","QNC","STC"], B1:["B2","ESC"], STC:["NH","B2"], NH:["STC"], E3:["CIM","E2","E5"],
 E5:["E3","E7"], E7:["E6","E5"], E6:["E7"], EIT:["CIM","PHY","ESC"], PHY:["EIT","E2"],
 E2:["PHY","E3","CPH","DWE","RCH"], DWE:["RCH","E2","CPH","RES"], RCH:["E2","DWE"],
 CPH:["E2","DWE"], RES:["DWE"], DP:[], EV3:["EV2"], EV2:["EV3","EV1","PAS"],
 EV1:["EV2","AL","HH","ML"], HH:["EV1"], PAS:["EV2"], ML:["AL","EV1"], TC:["AL","SCH"],
 AL:["ML","TC","EV1"], SCH:["TC"]
};
const CLOSED_B = ["M4", "RES"], CLOSED_T = [["TC", "SCH"]];

// region: the tunnel buildings plus a margin wide enough for the stops around them
const B = geo.buildings, codes = Object.keys(B);
const xs = codes.map(c => B[c].c[0]), ys = codes.map(c => B[c].c[1]);
const M = 170, R = [Math.min(...xs) - M, Math.min(...ys) - M, Math.max(...xs) + M, Math.max(...ys) + M];
const inR = ([x, y]) => x >= R[0] && x <= R[2] && y >= R[1] && y <= R[3];

const out = { region: R, buildings: [], roads: [], paths: [], rail: [], stops: [], tunnels: [], codes: {} };
for (const c of codes) out.codes[c] = { c: B[c].c, name: B[c].name, closed: CLOSED_B.includes(c), guessed: B[c].guessed || null };

const ROAD = new Set(["primary","secondary","tertiary","unclassified","residential","service","primary_link","secondary_link","tertiary_link"]);
const PATH = new Set(["footway","path","pedestrian","cycleway","steps","track"]);
const codeByOsmId = new Map(codes.filter(c => B[c].id).map(c => [B[c].id, c]));
for (const e of osm.elements) {
  if (e.type !== "way" || !e.geometry) continue;
  const t = e.tags || {}, pts = e.geometry.map(g => proj(g.lat, g.lon));
  if (!pts.some(inR)) continue;
  const indoor = t.indoor || t.tunnel || t.covered === "yes" || (t.level && t.level !== "0") || t.highway === "corridor";
  if (t.building || (t.landuse === "construction" && t.name === "M4")) {
    out.buildings.push({ code: codeByOsmId.get(e.id) || null, name: t.name || null, poly: pts });
  } else if (t.highway && ROAD.has(t.highway) && !indoor) {
    if (t.highway === "service" && !t.name && (t.service === "parking_aisle" || t.service === "driveway")) continue;
    out.roads.push({ kind: t.highway, name: t.name || null, pts });
  } else if (t.highway && PATH.has(t.highway) && !indoor) {
    out.paths.push({ kind: t.highway, bridge: !!t.bridge, pts });
  } else if (t.railway === "light_rail" || t.railway === "rail") {
    out.rail.push({ kind: t.railway, pts });
  }
}
// tunnels between matched building centres
const seen = new Set();
for (const a in adj) for (const b of adj[a]) {
  const k = [a, b].sort().join("|"); if (seen.has(k) || !B[a] || !B[b]) continue; seen.add(k);
  const closed = CLOSED_T.some(p => [p[0], p[1]].sort().join("|") === k) || CLOSED_B.includes(a) || CLOSED_B.includes(b);
  out.tunnels.push({ a, b, closed });
}
// stops: classify by network, merge platforms with the same name that sit close together
const raw = [];
for (const e of osm.elements) {
  if (e.type !== "node" || !e.tags) continue; const t = e.tags;
  const isStop = t.highway === "bus_stop" || t.public_transport === "platform" || t.public_transport === "station" || t.railway === "station";
  if (!isStop) continue;
  const xy = proj(e.lat, e.lon); if (!inR(xy)) continue;
  const net = (t.network || "") + " " + (t.operator || "");
  let kind = null;
  if (/\bIon\b/i.test(t.network || "") || t.railway === "station") kind = "ion";
  else if (/GO Transit|Metrolinx/i.test(net)) kind = "go";
  else if (/FedBus|WUSA/i.test(net)) kind = "fedbus";
  else if (/Grand River|GRT/i.test(net) || t.highway === "bus_stop") kind = "grt";
  if (!kind) continue;
  if (kind === "grt" && t.public_transport === "station") continue;      // keep the bus platforms, not the station area node
  raw.push({ kind, name: t.name || "", routes: (t.route_ref || "").split(/[;,]/).map(s => s.trim()).filter(Boolean), xy });
}
for (const s of raw) {
  const g = out.stops.find(o => o.kind === s.kind && o.name === s.name && Math.hypot(o.xy[0] - s.xy[0], o.xy[1] - s.xy[1]) < 120);
  if (g) { g.n++; g.xy = [(g.xy[0] * (g.n - 1) + s.xy[0]) / g.n, (g.xy[1] * (g.n - 1) + s.xy[1]) / g.n]; for (const r of s.routes) if (!g.routes.includes(r)) g.routes.push(r); }
  else out.stops.push({ ...s, n: 1 });
}
for (const s of out.stops) s.routes.sort((a, b) => (parseInt(a) || 999) - (parseInt(b) || 999));
// remove bridge strips glued onto building outlines: morphological opening (shrink 4.5 m, then grow back)
{
  const ClipperLib = require('clipper-lib'), SC = 100, R = 4.5;
  const offset = (paths, d) => { const co = new ClipperLib.ClipperOffset(2, 0.25 * SC), sol = new ClipperLib.Paths();
    co.AddPaths(paths, ClipperLib.JoinType.jtMiter, ClipperLib.EndType.etClosedPolygon); co.Execute(sol, d * SC); return sol; };
  for (const b of out.buildings) {
    if (!b.code) continue;
    const path = b.poly.map(([x, y]) => ({ X: Math.round(x * SC), Y: Math.round(y * SC) }));
    const opened = offset(offset([path], -R), R);
    const polys = opened.map(p => p.map(q => [q.X / SC, q.Y / SC])).map(p => [...p, p[0]])
      .filter(p => { let a = 0; for (let i = 0; i < p.length - 1; i++) a += p[i][0]*p[i+1][1] - p[i+1][0]*p[i][1]; return a / 2 > 120; });
    if (polys.length) { b.polys = polys; } else b.polys = [b.poly];
  }
}
fs.writeFileSync(outPath, JSON.stringify(out));
console.log(`buildings ${out.buildings.length} · roads ${out.roads.length} · paths ${out.paths.length} · rail ${out.rail.length} · tunnels ${out.tunnels.length} · stops ${out.stops.length}`);
for (const s of out.stops) console.log(`  ${s.kind.padEnd(6)} ${s.name}  [${s.routes.join(", ")}]`);

// ---------- main campus paths: footpath segments that carry the most shortest routes between buildings ----------
{
  const WALK = new Set(["footway","path","pedestrian","steps","cycleway"]);
  const key = p => p[0].toFixed(1) + "," + p[1].toFixed(1);
  const nodes = new Map(), edges = new Map();           // node -> [[nbr, len, edgeKey]]
  const addN = (k, p) => { if (!nodes.has(k)) nodes.set(k, { p, adj: [] }); };
  for (const e of osm.elements) {
    if (e.type !== "way" || !e.geometry) continue; const t = e.tags || {};
    if (!WALK.has(t.highway) || t.indoor || t.tunnel || (t.level && t.level !== "0") || t.covered === "yes") continue;
    if (t.footway === "sidewalk" || t.footway === "crossing") continue;
    const pts = e.geometry.map(g => proj(g.lat, g.lon)); if (!pts.some(inR)) continue;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = key(pts[i]), b = key(pts[i + 1]); if (a === b) continue;
      addN(a, pts[i]); addN(b, pts[i + 1]);
      const ek = a < b ? a + "|" + b : b + "|" + a, L = Math.hypot(pts[i][0] - pts[i + 1][0], pts[i][1] - pts[i + 1][1]);
      if (!edges.has(ek)) { edges.set(ek, { a, b, use: 0 }); nodes.get(a).adj.push([b, L, ek]); nodes.get(b).adj.push([a, L, ek]); }
    }
  }
  const nodeList = [...nodes.keys()];
  const nearest = (p, maxD) => { let best = null, bd = maxD; for (const k of nodeList) { const q = nodes.get(k).p, d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < bd) { bd = d; best = k; } } return best; };
  const segDist = (p, a, b) => { const dx = b[0]-a[0], dy = b[1]-a[1], L2 = dx*dx+dy*dy || 1, t = Math.max(0, Math.min(1, ((p[0]-a[0])*dx + (p[1]-a[1])*dy)/L2)); return Math.hypot(p[0]-a[0]-t*dx, p[1]-a[1]-t*dy); };
  // anchors: each building's entrances (or nearest path to its centre), plus transit stops
  const anchors = {};
  for (const c of codes) {
    const poly = B[c].poly || [], ks = new Set();
    for (const en of geo.entrances) {
      let d = Infinity; for (let i = 0; i < poly.length - 1; i++) d = Math.min(d, segDist(en.xy, poly[i], poly[i + 1]));
      if (d < 4) { const k = nearest(en.xy, 25); if (k) ks.add(k); }
    }
    if (!ks.size) { const k = nearest(B[c].c, 120); if (k) ks.add(k); }
    if (ks.size) anchors[c] = [...ks];
  }
  for (const s of out.stops) { const k = nearest(s.xy, 80); if (k) anchors["stop:" + s.name] = [k]; }
  // Dijkstra from each anchor group; count edge use on routes to nearby buildings
  function dijkstra(srcs) {
    const dist = new Map(), prev = new Map(), heap = [];
    const push = (d, k) => { heap.push([d, k]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2*i+1, r = l+1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    for (const s of srcs) { dist.set(s, 0); push(0, s); }
    while (heap.length) { const [d, u] = pop(); if (d > dist.get(u)) continue;
      for (const [v, L, ek] of nodes.get(u).adj) { const nd = d + L; if (nd < (dist.has(v) ? dist.get(v) : Infinity)) { dist.set(v, nd); prev.set(v, [u, ek]); push(nd, v); } } }
    return { dist, prev };
  }
  const pos = id => id.startsWith("stop:") ? out.stops.find(s => "stop:" + s.name === id).xy : B[id].c;
  const ids = Object.keys(anchors);
  for (const a of ids) {
    const { dist, prev } = dijkstra(anchors[a]);
    for (const b of ids) {
      if (b === a || (a.startsWith("stop:") && b.startsWith("stop:"))) continue;
      const pa = pos(a), pb = pos(b), d = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
      if (d > (a.startsWith("stop:") || b.startsWith("stop:") ? 300 : 450)) continue;
      let best = null; for (const k of anchors[b]) if (dist.has(k) && (!best || dist.get(k) < dist.get(best))) best = k;
      if (!best) continue;
      let u = best; while (prev.has(u)) { const [p, ek] = prev.get(u); edges.get(ek).use++; u = p; }
    }
  }
  // keep well-used edges and chain them into polylines
  const kept = [...edges.values()].filter(e => e.use >= 3);
  const kadj = new Map(); for (const e of kept) { (kadj.get(e.a) || kadj.set(e.a, []).get(e.a)).push(e); (kadj.get(e.b) || kadj.set(e.b, []).get(e.b)).push(e); }
  const usedE = new Set(); out.mainPaths = [];
  const isEnd = k => (kadj.get(k) || []).length !== 2;
  const walkFrom = (start, e0) => { const pts = [nodes.get(start).p]; let cur = start, e = e0;
    for (;;) { usedE.add(e); const nxt = e.a === cur ? e.b : e.a; pts.push(nodes.get(nxt).p); cur = nxt; if (isEnd(cur)) break;
      const ne = kadj.get(cur).find(x => !usedE.has(x)); if (!ne) break; e = ne; } return pts; };
  for (const [k, es] of kadj) if (isEnd(k)) for (const e of es) if (!usedE.has(e)) out.mainPaths.push(walkFrom(k, e));
  for (const e of kept) if (!usedE.has(e)) out.mainPaths.push(walkFrom(e.a, e));   // loops
  out.mainPaths = out.mainPaths.filter(p => p.length > 1);
  fs.writeFileSync(outPath, JSON.stringify(out));
  console.log(`main paths: ${out.mainPaths.length} polylines from ${kept.length}/${edges.size} footpath segments; anchors ${ids.length}`);
}
