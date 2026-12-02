// Test the legacy app's pathfinding (legacy/script.js, unmodified) against real walking distances from OpenStreetMap.
// Usage: node test/pathtest.js <repo>/legacy/script.js data/campus-map.json
const fs = require('fs'), vm = require('vm');
const [,, scriptPath, mapPath] = process.argv;
const R = JSON.parse(fs.readFileSync(mapPath, 'utf8'));

// load script.js in a sandbox with a stubbed DOM (only the pure functions are exercised)
const ctx = { console: { log() {} }, document: { addEventListener() {}, getElementById: () => null }, window: {}, alert() {}, d3: {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(scriptPath, 'utf8') + "\n;this.API = { nodes, findAllPaths, sortPaths, isOutsideTunnel, isBuildingClosed, findBuilding };", ctx);
const { nodes, findAllPaths, sortPaths, isOutsideTunnel, isBuildingClosed } = ctx.API;

const pos = c => R.codes[c] && R.codes[c].c;
const dist = (a, b) => { const p = pos(a), q = pos(b); return Math.hypot(p[0] - q[0], p[1] - q[1]); };
const pathLen = p => p.slice(1).reduce((s, b, i) => s + dist(p[i], b), 0);
const outsideHops = p => p.slice(1).filter((b, i) => isOutsideTunnel(p[i], b)).length;

// the app's own decision procedure (mirrors calculatePath)
function appRoute(start, end, useOutside) {
  const t0 = process.hrtime.bigint();
  let all = findAllPaths(start, end, useOutside), forced = false;
  if (!all.length && !useOutside) { const o = findAllPaths(start, end, true); if (o.length) { all = o; forced = true; } }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  return { path: all.length ? sortPaths(all)[0] : null, forced, enumerated: all.length, ms };
}
// best route by real distance over the same edges and the same closure rules (Dijkstra)
function bestRoute(start, end, useOutside, outsidePenalty = 1) {
  if (isBuildingClosed(start) || isBuildingClosed(end)) return null;
  const d = { [start]: 0 }, prev = {}, done = new Set();
  for (;;) {
    let u = null; for (const k in d) if (!done.has(k) && (u === null || d[k] < d[u])) u = k;
    if (u === null || u === end) break; done.add(u);
    const b = nodes.find(n => n.name === u);
    for (const v of b.outNeighbours) {
      if (isBuildingClosed(v) || ctx.isTunnelClosed?.(u, v)) continue;
      if (vm.runInContext(`isTunnelClosed(${JSON.stringify(u)}, ${JSON.stringify(v)})`, ctx)) continue;
      const out = isOutsideTunnel(u, v); if (out && !useOutside) continue;
      const w = dist(u, v) * (out ? outsidePenalty : 1);
      if (d[v] === undefined || d[u] + w < d[v]) { d[v] = d[u] + w; prev[v] = u; }
    }
  }
  if (d[end] === undefined) return null;
  const p = [end]; while (p[0] !== start) p.unshift(prev[p[0]]); return p;
}

const codes = nodes.map(n => n.name).filter(c => pos(c));
const res = { pairs: 0, noRoute: [], forced: 0, longer: [], moreOutside: [], slowest: { ms: 0 }, maxEnum: { n: 0 } };
for (const a of codes) for (const b of codes) {
  if (a === b) continue; res.pairs++;
  const app = appRoute(a, b, false);
  if (app.ms > res.slowest.ms) res.slowest = { a, b, ms: app.ms };
  if (app.enumerated > res.maxEnum.n) res.maxEnum = { a, b, n: app.enumerated };
  if (!app.path) { res.noRoute.push(`${a}→${b}`); continue; }
  if (app.forced) res.forced++;
  const best = bestRoute(a, b, app.forced, app.forced ? 5 : 1) || bestRoute(a, b, true);
  const la = pathLen(app.path), lb = pathLen(best);
  if (la > lb * 1.15 && la - lb > 40) res.longer.push({ a, b, app: app.path.join("→"), appM: Math.round(la), best: best.join("→"), bestM: Math.round(lb) });
  if (outsideHops(app.path) > outsideHops(best)) res.moreOutside.push({ a, b, app: app.path.join("→"), best: best.join("→"), appOut: outsideHops(app.path), bestOut: outsideHops(best) });
}
res.longer.sort((x, y) => (y.appM - y.bestM) - (x.appM - x.bestM));
const noRouteBy = {}; for (const s of res.noRoute) for (const c of s.split("→")) noRouteBy[c] = (noRouteBy[c] || 0) + 1;
console.log(JSON.stringify({
  pairs: res.pairs, noRoute: res.noRoute.length, noRouteMostlyInvolving: Object.entries(noRouteBy).sort((a, b) => b[1] - a[1]).slice(0, 6),
  forcedOutside: res.forced, appLongerThanBest: res.longer.length, worstLonger: res.longer.slice(0, 8),
  appUsesMoreOutdoorSegments: res.moreOutside.length, moreOutsideExamples: res.moreOutside.slice(0, 5),
  slowestQuery: res.slowest, mostPathsEnumerated: res.maxEnum
}, null, 1));
fs.writeFileSync(require('path').join(__dirname, 'pathtest-results.json'), JSON.stringify(res, null, 1));
