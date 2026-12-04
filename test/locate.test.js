const test = require("node:test");
const assert = require("node:assert/strict");
const { data, net, R, graph } = require("./helpers.js");
const L = require("../app/locate.js");

const route = (a, b, w = "snow") => R.route(graph, a, b, R.costModel("weather", { weather: w, time: "day" }));
const names = c => c;

test("GPS positions and map positions convert both ways", () => {
  const xy = graph.pos("MC");
  const ll = L.toLatLon(xy, data.projection);
  assert.ok(ll.lat > 43.46 && ll.lat < 43.48 && ll.lon > -80.56 && ll.lon < -80.53, JSON.stringify(ll));
  const back = L.toMap(ll.lat, ll.lon, data.projection);
  assert.ok(Math.hypot(back[0] - xy[0], back[1] - xy[1]) < 0.01);
});

test("a position inside a building outline is in that building", () => {
  const b = data.buildings.find(x => x.code === "DC");
  const poly = (b.polys || [b.poly])[0];
  const inside = [poly.reduce((s, p) => s + p[0], 0) / poly.length, poly.reduce((s, p) => s + p[1], 0) / poly.length];
  const w = L.whereAmI(data, graph, L.inPoly(inside, poly) ? inside : graph.pos("DC"));
  assert.equal(w.code, "DC");
});

test("outside every building, the nearest building or stop is reported with its distance", () => {
  const [x, y] = graph.pos("ION");
  const w = L.whereAmI(data, graph, [x + 5, y + 5]);
  assert.equal(w.code, "ION");
  assert.ok(!w.inside && w.distance < 10);
});

test("progress along a route: first leg at the start, arrived at the end", () => {
  const r = route("QNC", "B1");
  assert.deepEqual(r.path, ["QNC", "B2", "B1"]);
  const start = L.progress(r, graph.pos("QNC"), 5);
  assert.equal(start.legIndex, 0);
  assert.equal(start.offRoute, 0);
  assert.ok(Math.abs(start.totalLeft - r.distance) <= 2);
  const end = L.progress(r, graph.pos("B1"), 5);
  assert.ok(end.arrived);
});

test("halfway along a leg, about half of it is left", () => {
  const r = route("QNC", "B1");
  const [a, b] = [graph.pos("QNC"), graph.pos("B2")];
  const p = L.progress(r, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], 5);
  assert.equal(p.legIndex, 0);
  assert.ok(Math.abs(p.legLeft - r.legs[0].len / 2) <= 2, `${p.legLeft} of ${r.legs[0].len}`);
});

test("far from the route counts as off it, allowing for GPS accuracy", () => {
  const r = route("QNC", "B1");
  const [x, y] = graph.pos("QNC");
  assert.ok(L.progress(r, [x + 150, y - 150], 5).offRoute > 0);
  assert.equal(L.progress(r, [x + 30, y], 40).offRoute, 0, "a fuzzy fix near the route is not off it");
});

test("guidance reads like directions", () => {
  const r = route("QNC", "B1");
  const g = L.guidance(r, L.progress(r, graph.pos("QNC"), 5), names, net.floorName);
  assert.equal(g.kind, "step");
  assert.match(g.title, /Tunnel to B2/);
  assert.match(g.sub, /m to B2 · \d+ min to B1/);
  assert.equal(L.guidance(r, L.progress(r, graph.pos("B1"), 5), names, net.floorName).kind, "arrived");
  const [x, y] = graph.pos("QNC");
  assert.equal(L.guidance(r, L.progress(r, [x + 200, y - 200], 5), names, net.floorName).kind, "off");
});

test("guidance names the bridge floors and outdoor walks", () => {
  const bridge = R.route(graph, "MC", "QNC", R.costModel("indoor"));
  const g = L.guidance(bridge, L.progress(bridge, graph.pos("MC"), 5), names, net.floorName);
  assert.match(g.title, /Bridge to QNC \(2nd floor\)/);
  const out = route("DP", "SCH", "clear");
  const g2 = L.guidance(out, L.progress(out, graph.pos("DP"), 5), names, net.floorName);
  assert.match(g2.title, /Walk outside to SCH/);
});
