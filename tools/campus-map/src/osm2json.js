// Convert raw OSM XML (API 0.6 /map) into Overpass-style JSON with way geometries.
// Usage: node osm2json.js <in.osm> <out.json>
const fs = require('fs');
const [,, inPath, outPath] = process.argv;
const xml = fs.readFileSync(inPath, 'utf8');
const unesc = s => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const attrs = s => { const o = {}; for (const m of s.matchAll(/(\w+)="([^"]*)"/g)) o[m[1]] = unesc(m[2]); return o; };
const tagsOf = body => { const t = {}; for (const m of body.matchAll(/<tag k="([^"]*)" v="([^"]*)"\s*\/>/g)) t[unesc(m[1])] = unesc(m[2]); return t; };

const nodes = new Map(), elements = [];
// nodes: self-closing or with tag children
for (const m of xml.matchAll(/<node\b([^>]*?)(\/>|>([\s\S]*?)<\/node>)/g)) {
  const a = attrs(m[1]); const n = { type: "node", id: +a.id, lat: +a.lat, lon: +a.lon };
  nodes.set(n.id, n);
  if (m[3]) { const t = tagsOf(m[3]); if (Object.keys(t).length) { n.tags = t; elements.push(n); } }
}
for (const m of xml.matchAll(/<way\b([^>]*?)>([\s\S]*?)<\/way>/g)) {
  const a = attrs(m[1]); const refs = [...m[2].matchAll(/<nd ref="(\d+)"\s*\/>/g)].map(x => +x[1]);
  const geometry = refs.map(r => nodes.get(r)).filter(Boolean).map(n => ({ lat: n.lat, lon: n.lon }));
  if (geometry.length < 2) continue;
  elements.push({ type: "way", id: +a.id, tags: tagsOf(m[2]), geometry });
}
// building relations (multipolygons): emit the largest outer member as the outline
const wayGeom = new Map(elements.filter(e => e.type === "way").map(e => [e.id, e.geometry]));
for (const m of xml.matchAll(/<way\b([^>]*?)>([\s\S]*?)<\/way>/g)) { const id = +attrs(m[1]).id; if (!wayGeom.has(id)) { const refs = [...m[2].matchAll(/<nd ref="(\d+)"\s*\/>/g)].map(x => +x[1]); wayGeom.set(id, refs.map(r => nodes.get(r)).filter(Boolean).map(n => ({ lat: n.lat, lon: n.lon }))); } }
for (const m of xml.matchAll(/<relation\b([^>]*?)>([\s\S]*?)<\/relation>/g)) {
  const a = attrs(m[1]), t = tagsOf(m[2]);
  if (!t.building) continue;
  const outers = [...m[2].matchAll(/<member type="way" ref="(\d+)" role="(outer|outline|)"\s*\/>/g)].map(x => wayGeom.get(+x[1])).filter(g => g && g.length > 2);
  if (!outers.length) continue;
  const geometry = outers.sort((x, y) => y.length - x.length)[0];
  elements.push({ type: "way", id: +a.id, tags: t, geometry, fromRelation: true });
}
fs.writeFileSync(outPath, JSON.stringify({ elements }));
console.log(`nodes ${nodes.size}, tagged elements written ${elements.length}`);
