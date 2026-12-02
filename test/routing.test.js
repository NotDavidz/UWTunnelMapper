const test = require("node:test");
const assert = require("node:assert/strict");
const { data, net, R, graph } = require("./helpers.js");

const clearDay = { weather: "clear", time: "day" };
const route = (a, b, mode = "weather", c = clearDay) => R.route(graph, a, b, R.costModel(mode, c));
const open = graph.codes.filter(c => !graph.closed(c));

test("graph has every building in the network and the curated outdoor links", () => {
  assert.equal(graph.codes.length, net.CODES.length);
  for (const [a, b] of net.OUTSIDE_LINKS) {
    assert.ok(graph.edges.some(e => e.kind === "outdoor" && e.curated && net.key(e.a, e.b) === net.key(a, b)), `${a}-${b}`);
  }
});

test("every open building reaches every other open building", () => {
  for (const a of open) for (const b of open) {
    if (a !== b) assert.ok(route(a, b), `${a} → ${b}`);
  }
});

test("closed buildings and closed tunnels are never used", () => {
  assert.equal(route("MC", "M4"), null);
  assert.equal(route("RES", "DWE"), null);
  for (const a of open) for (const b of open) {
    const r = a !== b && route(a, b, "shortest");
    if (!r) continue;
    assert.ok(!r.path.some(c => graph.closed(c)), `${a} → ${b} passes a closed building`);
    for (const l of r.legs) assert.ok(!(l.kind === "tunnel" && net.isTunnelClosed(l.from, l.to)), `${a} → ${b} uses closed ${l.from}-${l.to}`);
  }
});

test("route legs join up and their lengths add to the total", () => {
  const r = route("EXP", "HH");
  assert.equal(r.path[0], "EXP");
  assert.equal(r.path.at(-1), "HH");
  r.legs.forEach((l, i) => {
    assert.equal(l.from, r.path[i]);
    assert.equal(l.to, r.path[i + 1]);
    const [x0, y0] = data.codes[l.from].c, [x1, y1] = l.pts[0];
    assert.ok(Math.hypot(x1 - x0, y1 - y0) < 1, "leg geometry starts at its building");
  });
  assert.equal(r.distance, r.legs.reduce((s, l) => s + l.len, 0));
});

test("Dijkstra finds the true minimum: no move between in/out states can shorten any route", () => {
  for (const model of [R.costModel("shortest"), R.costModel("weather", { weather: "rain", time: "night" })]) {
    for (const a of open) {
      const { cost } = R.search(graph, a, model);
      for (const u in cost) for (const [v, w] of R.neighbors(graph, u, model)) {
        assert.ok(cost[v] !== undefined && cost[v] <= cost[u] + w + 1e-6, `${a}: ${u} → ${v}`);
      }
    }
  }
});

test("bad weather moves routes indoors (RCH → MC)", () => {
  const sunny = route("RCH", "MC");
  const snowy = route("RCH", "MC", "weather", { weather: "snow", time: "night" });
  assert.deepEqual(sunny.path, ["RCH", "MC"], "one direct walk when it is clear");
  assert.equal(sunny.timesOutside, 1);
  assert.equal(snowy.outdoorDistance, 0, "stays inside in snow");
  assert.deepEqual(snowy.path, ["RCH", "E2", "E3", "CIM", "DC", "C2", "MC"]);
  assert.ok(snowy.distance > sunny.distance);
});

test("going out and back in costs a penalty, so short outdoor shortcuts are not worth it", () => {
  // QNC → ESC: a 152 m walk (84 m of it outside) against 220 m of tunnels via B2 and B1
  assert.ok(route("QNC", "ESC").outdoorDistance > 0, "the light 15 m penalty still lets a clear shortcut through");
  const heavy = { ...R.costModel("weather", clearDay), transition: 60 };
  assert.equal(R.route(graph, "QNC", "ESC", heavy).outdoorDistance, 0, "a heavier penalty keeps it in the tunnels");
});

test("penalty is paid per trip outside, not per outdoor segment", () => {
  for (const a of open) for (const b of open) {
    const r = a !== b && route(a, b);
    if (!r) continue;
    const exits = r.legs.filter((l, i) => l.kind === "outdoor" && (i === 0 || r.legs[i - 1].kind !== "outdoor")).length;
    assert.equal(r.timesOutside, exits, `${a} → ${b}`);
    assert.equal(r.transitions, 2 * exits, `${a} → ${b}`);
    const passes = r.legs.filter((l, i) => l.kind === "outdoor" && i > 0 && r.legs[i - 1].kind === "outdoor").length;
    assert.equal(r.passes, passes, `${a} → ${b}`);
    const cost = r.legs.reduce((s, l) => s + R.weightOf(l, r.model), 0) + r.transitions * r.model.transition + r.passes * r.model.pass;
    assert.ok(Math.abs(cost - r.cost) <= 1, `${a} → ${b}: ${cost} vs ${r.cost}`);
  }
});

test("walking past a building's centre never beats the direct walk (SLC → DP)", () => {
  // SLC → STC → DP is the same 428 m as the direct walk, but its made-up stubs into STC's centre
  // used to count as cheap indoor metres
  assert.deepEqual(route("SLC", "DP").path, ["SLC", "DP"]);
});

test("long trips take a clear-weather shortcut outside but stay in when it rains (CPH → PAC)", () => {
  const clear = route("CPH", "PAC"), rain = route("CPH", "PAC", "weather", { weather: "rain", time: "day" });
  assert.ok(clear.outdoorDistance > 0 && clear.timesOutside === 1, clear.path.join(" "));
  assert.ok(clear.distance < rain.distance);
  assert.equal(rain.outdoorDistance, 0, rain.path.join(" "));
});

test("tunnel distances allow for corridors that are not straight", () => {
  const e = graph.edges.find(x => x.kind === "tunnel" && net.key(x.a, x.b) === net.key("MC", "C2"));
  const [p, q] = [data.codes.MC.c, data.codes.C2.c];
  assert.equal(e.len, Math.round(Math.hypot(p[0] - q[0], p[1] - q[1]) * R.INDOOR_DETOUR));
});

test("routes never pop outside for one block and straight back in when the tunnels are close", () => {
  // the original complaint: RCH → ESC outside, then C2 and MC inside, when a direct walk exists
  const r = route("RCH", "MC");
  assert.ok(!(r.legs.some(l => l.kind === "outdoor") && r.legs.some(l => l.kind === "tunnel")), r.path.join(" "));
});

test("nearby buildings get a direct walk instead of a detour through another building (DP → SCH)", () => {
  for (const w of ["clear", "rain", "snow"]) {
    const r = route("DP", "SCH", "weather", { weather: w, time: "day" });
    assert.deepEqual(r.path, ["DP", "SCH"], w);
  }
});

test("an outdoor walk through a building's centre is only used when it beats the direct walk", () => {
  const model = R.costModel("weather", clearDay);
  for (const a of open) for (const b of open) {
    const r = a !== b && route(a, b);
    if (!r) continue;
    for (let i = 1; i < r.legs.length; i++) {
      const [x, y] = [r.legs[i - 1], r.legs[i]];
      if (x.kind !== "outdoor" || y.kind !== "outdoor") continue;
      const direct = graph.edges.find(e => e.kind === "outdoor" && net.key(e.a, e.b) === net.key(x.from, y.to));
      if (direct) assert.ok(R.weightOf(direct, model) >= R.weightOf(x, model) + R.weightOf(y, model) + model.pass - 1e-6, `${a} → ${b} via ${x.to}`);
    }
  }
});

test("outdoor distance never increases as the weather gets worse", () => {
  const order = ["clear", "cloudy", "heat", "rain", "snow", "thunderstorm"];
  for (const a of open) for (const b of open) {
    if (a === b) continue;
    let prev = Infinity;
    for (const w of order) {
      const r = route(a, b, "weather", { weather: w, time: "day" });
      assert.ok(r.outdoorDistance <= prev + 1e-9, `${a} → ${b} goes outside more in ${w}`);
      prev = r.outdoorDistance;
    }
  }
});

test("modes bracket each other: shortest ≤ weather-aware distance, stay-inside has the least outdoors", () => {
  const storm = { weather: "thunderstorm", time: "night" };
  for (const a of open) for (const b of open) {
    if (a === b) continue;
    const s = route(a, b, "shortest"), w = route(a, b, "weather", storm), i = route(a, b, "indoor");
    assert.ok(s.distance <= w.distance, `${a} → ${b}`);
    assert.ok(i.outdoorDistance <= w.outdoorDistance + 1e-9, `${a} → ${b}`);
    assert.ok(i.outdoorDistance <= s.outdoorDistance + 1e-9, `${a} → ${b}`);
  }
});

test("stay-inside matches the original app: indoor-connected pairs never go outside", () => {
  // the main cluster is fully joined by tunnels
  for (const [a, b] of [["MC", "E5"], ["SLC", "DC"], ["QNC", "ESC"], ["EXP", "BMH"], ["EIT", "CPH"]]) {
    assert.equal(route(a, b, "indoor").outdoorDistance, 0, `${a} → ${b}`);
  }
});

test("spanning tree connects every building with n - 1 walks and no more than the walks between them", () => {
  const codes = ["MC", "E7", "STC", "HH", "DC"];
  const model = R.costModel("weather", clearDay);
  const t = R.spanningTree(graph, codes, model);
  assert.equal(t.edges.length, codes.length - 1);
  assert.deepEqual(t.unreachable, []);
  // every building is in the tree
  const touched = new Set(t.edges.flatMap(e => [e.start, e.end]));
  for (const c of codes) assert.ok(touched.has(c), c);
  // MST total cost ≤ visiting them in the listed order
  const tree = t.edges.reduce((s, e) => s + e.cost, 0);
  const chain = codes.slice(1).reduce((s, c, i) => s + R.route(graph, codes[i], c, model).cost, 0);
  assert.ok(tree <= chain);
});

test("spanning tree skips closed and unknown buildings", () => {
  const t = R.spanningTree(graph, ["MC", "M4", "DC"], R.costModel("shortest"));
  assert.deepEqual(t.codes, ["MC", "DC"]);
  assert.equal(t.edges.length, 1);
});
