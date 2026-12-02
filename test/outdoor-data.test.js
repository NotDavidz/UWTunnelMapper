// The generated outdoor links (tools/campus-map/src/outdoor.js) must follow footpaths, not straight lines.
const test = require("node:test");
const assert = require("node:assert/strict");
const { data, net } = require("./helpers.js");

const len = pts => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
const straight = e => Math.hypot(data.codes[e.a].c[0] - data.codes[e.b].c[0], data.codes[e.a].c[1] - data.codes[e.b].c[1]);

test("all four curated outdoor links have a footpath route", () => {
  for (const [a, b] of net.OUTSIDE_LINKS) {
    const e = data.outdoor.find(o => net.key(o.a, o.b) === net.key(a, b));
    assert.ok(e, `${a}-${b} missing`);
    assert.ok(e.curated);
    assert.ok(e.pts.length > 4, `${a}-${b} is a straight line (${e.pts.length} points)`);
  }
});

test("each outdoor link runs from one building centre to the other", () => {
  for (const e of data.outdoor) {
    assert.deepEqual(e.pts[0], data.codes[e.a].c, `${e.a}-${e.b} start`);
    assert.deepEqual(e.pts.at(-1), data.codes[e.b].c, `${e.a}-${e.b} end`);
  }
});

test("walking length is at least the straight-line distance and matches the drawn path", () => {
  for (const e of data.outdoor) {
    assert.ok(e.len >= straight(e) - 1, `${e.a}-${e.b}: ${e.len} < ${straight(e)}`);
    // the drawn polyline is simplified, so it may be a little shorter than the walked length
    assert.ok(len(e.pts) <= e.len + 2 && len(e.pts) >= e.len * 0.9, `${e.a}-${e.b}: drawn ${len(e.pts)} vs ${e.len}`);
  }
});

test("no outdoor link touches a closed building", () => {
  for (const e of data.outdoor) assert.ok(!net.isBuildingClosed(e.a) && !net.isBuildingClosed(e.b), `${e.a}-${e.b}`);
});
