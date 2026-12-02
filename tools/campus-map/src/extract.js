// Extract what the map needs from an Overpass JSON dump (campus.json) into geo.json.
// Usage: node extract.js <campus.json> <out geo.json>
const fs = require('fs');
const [,, inPath, outPath] = process.argv;
const osm = JSON.parse(fs.readFileSync(inPath, 'utf8'));

// Building codes used by the app (from script.js)
const CODES = ["EXP","BMH","LHI","PAC","SLC","MC","M4","M3","DC","QNC","C2","CIM","ESC","B2","B1","STC","NH",
  "E3","E5","E7","E6","EIT","PHY","E2","DWE","RCH","CPH","RES","DP","EV3","EV2","EV1","HH","PAS","ML","TC","AL","SCH"];

// Local equirectangular projection -> metres, y pointing down (screen-style)
const LAT0 = 43.4715, LON0 = -80.5460, KX = Math.cos(LAT0 * Math.PI / 180) * 111320, KY = 110540;
const proj = (lat, lon) => [ +((lon - LON0) * KX).toFixed(1), +(-(lat - LAT0) * KY).toFixed(1) ];

function centroid(pts) {            // polygon area centroid
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
    const f = x1 * y2 - x2 * y1; a += f; cx += (x1 + x2) * f; cy += (y1 + y2) * f;
  }
  if (Math.abs(a) < 1e-6) { const n = pts.length; return [pts.reduce((s,p)=>s+p[0],0)/n, pts.reduce((s,p)=>s+p[1],0)/n]; }
  return [cx / (3 * a), cy / (3 * a)];
}

const out = { buildings: {}, buildingCandidates: [], ways: [], stops: [], entrances: [] };
const codeOf = t => {
  for (const k of ["ref", "short_name", "building:ref", "loc_ref", "alt_name"]) {
    if (!t[k]) continue;
    for (const part of String(t[k]).split(/[;,\s]+/)) if (CODES.includes(part.toUpperCase())) return part.toUpperCase();
  }
  const BY_NAME = { "Applied Health Sciences Expansion Building": "EXP", "Mathematics 3": "M3", "Dana Porter Library": "DP",
    "Engineering 7": "E7", "Pearl Sullivan Engineering Building": "E7", "William G. Davis Computer Research Centre": "DC", "M4": "M4" };
  for (const k of ["name", "old_name"]) if (t[k] && BY_NAME[t[k]]) return BY_NAME[t[k]];
  if (t.building === "construction" && t.construction === "residential") return "RES";   // new residence across University Ave (bridge from DWE)
  const m = (t.name || "").match(/\(([A-Z0-9]{1,4})\)/);       // e.g. "Davis Centre (DC)"
  if (m && CODES.includes(m[1])) return m[1];
  return null;
};

for (const e of osm.elements) {
  const t = e.tags || {};
  if (e.type === "way" && (t.building || (t.landuse === "construction" && t.name === "M4")) && e.geometry) {
    const pts = e.geometry.map(g => proj(g.lat, g.lon));
    const c = centroid(pts), code = codeOf(t);
    const rec = { id: e.id, code, name: t.name || null, ref: t.ref || null, short_name: t.short_name || null, c: c.map(v => +v.toFixed(1)), poly: pts };
    if (t.name || t.ref) out.buildingCandidates.push({ id: e.id, code, name: t.name || null, ref: t.ref || null, short_name: t.short_name || null, c: rec.c });
    if (code && !out.buildings[code]) out.buildings[code] = rec;
  } else if (e.type === "way" && (t.highway || t.railway) && e.geometry) {
    out.ways.push({ id: e.id, highway: t.highway || null, railway: t.railway || null, name: t.name || null,
      tunnel: t.tunnel || null, bridge: t.bridge || null, indoor: t.indoor || null, level: t.level || null,
      layer: t.layer || null, covered: t.covered || null, pts: e.geometry.map(g => proj(g.lat, g.lon)) });
  } else if (e.type === "node" && (t.highway === "bus_stop" || t.public_transport || t.railway)) {
    out.stops.push({ id: e.id, name: t.name || null, highway: t.highway || null, railway: t.railway || null,
      public_transport: t.public_transport || null, ref: t.ref || null, xy: proj(e.lat, e.lon) });
  } else if (e.type === "node" && t.entrance) {
    out.entrances.push({ id: e.id, entrance: t.entrance, xy: proj(e.lat, e.lon) });
  }
}
// CIM is a section of the Davis Centre: place it at the part of DC facing EIT
if (!out.buildings.CIM && out.buildings.DC && out.buildings.EIT) {
  const dc = out.buildings.DC, e = out.buildings.EIT.c;
  let best = dc.poly[0]; for (const p of dc.poly) if (Math.hypot(p[0]-e[0], p[1]-e[1]) < Math.hypot(best[0]-e[0], best[1]-e[1])) best = p;
  const c = [best[0] * 0.6 + dc.c[0] * 0.4, best[1] * 0.6 + dc.c[1] * 0.4].map(v => +v.toFixed(1));
  out.buildings.CIM = { id: null, code: "CIM", name: "CIM (section of Davis Centre)", c, poly: [], guessed: "section of DC" };
}
// RES: unknown building; place it SE of DWE as on the original schematic, flagged
if (!out.buildings.RES && out.buildings.DWE) {
  const d = out.buildings.DWE.c;
  out.buildings.RES = { id: null, code: "RES", name: "RES (position guessed)", c: [d[0] + 90, d[1] + 90], poly: [], guessed: "unknown building" };
}
fs.writeFileSync(outPath, JSON.stringify(out));
const missing = CODES.filter(c => !out.buildings[c]);
console.log(`buildings matched: ${CODES.length - missing.length}/${CODES.length}; missing: ${missing.join(" ") || "none"}`);
console.log(`ways: ${out.ways.length}, stops: ${out.stops.length}, entrances: ${out.entrances.length}, named buildings: ${out.buildingCandidates.length}`);
