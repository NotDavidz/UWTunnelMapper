// The generated outdoor links (tools/campus-map/src/outdoor.js) must follow footpaths, not straight lines.
const test = require("node:test");
const assert = require("node:assert/strict");
const { data, net } = require("./helpers.js");

const len = pts => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
const places = Object.fromEntries((data.places || []).map(p => [p.code, p]));
const at = c => data.codes[c] ? data.codes[c].c : places[c].xy;     // building centre or transit stop
const straight = e => Math.hypot(at(e.a)[0] - at(e.b)[0], at(e.a)[1] - at(e.b)[1]);

test("all four curated outdoor links have a footpath route", () => {
  for (const [a, b] of net.OUTSIDE_LINKS) {
    const e = data.outdoor.find(o => net.key(o.a, o.b) === net.key(a, b));
    assert.ok(e, `${a}-${b} missing`);
    assert.ok(e.curated);
    assert.ok(e.pts.length > 4, `${a}-${b} is a straight line (${e.pts.length} points)`);
  }
});

test("each outdoor link runs from one building centre (or stop) to the other", () => {
  for (const e of data.outdoor) {
    assert.deepEqual(e.pts[0], at(e.a), `${e.a}-${e.b} start`);
    assert.deepEqual(e.pts.at(-1), at(e.b), `${e.a}-${e.b} end`);
  }
});

test("walking length is at least the straight-line distance and matches the drawn path", () => {
  for (const e of data.outdoor) {
    assert.ok(e.len >= straight(e) - 1, `${e.a}-${e.b}: ${e.len} < ${straight(e)}`);
    // the drawn polyline is simplified, so it may be a little shorter than the walked length
    assert.ok(len(e.pts) <= e.len + 2 && len(e.pts) >= e.len * 0.9, `${e.a}-${e.b}: drawn ${len(e.pts)} vs ${e.len}`);
  }
});

test("every open building has outdoor walks", () => {
  for (const c of net.CODES) {
    if (net.isBuildingClosed(c)) continue;
    assert.ok(data.outdoor.some(e => e.a === c || e.b === c), c);
  }
});

test("outdoor walks never cut through another tunnel building", () => {
  const inPoly = (p, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) c = !c; } return c; };
  const edgeDist = (p, poly) => { let m = Infinity; for (let i = 0; i < poly.length - 1; i++) { const a = poly[i], b = poly[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2)); m = Math.min(m, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)); } return m; };
  const tunnelBuildings = data.buildings.filter(b => b.code);
  for (const e of data.outdoor) {
    const walk = e.pts.slice(1, -1);                       // drop the indoor stubs from each building's centre
    for (let i = 0; i < walk.length - 1; i++) {
      for (let s = 1; s < 10; s++) {
        const p = [walk[i][0] + (walk[i + 1][0] - walk[i][0]) * s / 10, walk[i][1] + (walk[i + 1][1] - walk[i][1]) * s / 10];
        // covered walkways and building passages (like Two Row Path under ESC) really do go under buildings
        if ((data.passages || []).some(pp => edgeDist(p, pp) < 3)) continue;
        for (const b of tunnelBuildings) {
          if (b.code === e.a || b.code === e.b) continue;
          // the drawn line is simplified by 1.5 m, so only count points well inside the outline
          assert.ok(!(inPoly(p, b.poly) && edgeDist(p, b.poly) > 3), `${e.a}-${e.b} cuts through ${b.code}`);
        }
      }
    }
  }
});

test("each walk records its outside part, which excludes the indoor walk to each door", () => {
  for (const e of data.outdoor) {
    assert.ok(e.walk > 0 && e.walk <= e.len, `${e.a}-${e.b}: walk ${e.walk} of ${e.len}`);
    const stubs = Math.hypot(e.pts[0][0] - e.pts[1][0], e.pts[0][1] - e.pts[1][1]) + Math.hypot(e.pts.at(-1)[0] - e.pts.at(-2)[0], e.pts.at(-1)[1] - e.pts.at(-2)[1]);
    assert.ok(Math.abs(e.len - e.walk - stubs) <= 3, `${e.a}-${e.b}: indoor ${e.len - e.walk} vs drawn ${stubs}`);
  }
});

test("the covered Two Row Path beside ESC is walkable, so MC and RCH get a direct walk", () => {
  const e = data.outdoor.find(o => net.key(o.a, o.b) === net.key("MC", "RCH"));
  assert.ok(e && e.len < 450, `MC-RCH ${e && e.len}`);
});

test("transit stops are places you can walk to", () => {
  for (const code of ["ION", "UWS", "GRT-EV3"]) {
    assert.ok(places[code], code);
    assert.ok(data.outdoor.some(e => e.a === code || e.b === code), `${code} has walks`);
  }
  // no stop-to-stop walks, and a stop has no inside: the outdoor part is the whole walk on its side
  for (const e of data.outdoor) assert.ok(!(places[e.a] && places[e.b]), `${e.a}-${e.b}`);
});

test("Village 1 and Claudette Millar Hall are on the map with outdoor walks", () => {
  for (const c of ["V1", "CMH"]) {
    assert.ok(data.codes[c], c);
    assert.ok(data.outdoor.some(e => e.a === c || e.b === c), c);
  }
});

test("no outdoor link touches a closed building", () => {
  for (const e of data.outdoor) assert.ok(!net.isBuildingClosed(e.a) && !net.isBuildingClosed(e.b), `${e.a}-${e.b}`);
});
