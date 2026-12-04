// Route finding on the campus graph with Dijkstra's algorithm. All costs come from app/weights.js.
//
// The search runs over states, not just buildings:
//   "C:in:F"  inside building C, on floor F ("?" when the floor is not known)
//   "C:out"   just left C, setting off on an outdoor walk
//   "C:arr"   just arrived outside C at the end of an outdoor walk
// Tunnels and bridges join "in" states. Outdoor walks go from "out" to "arr". From "arr" you either go in
// (a transition) or walk on past (a pass-through). Transit stops are places with no inside: a route can
// start at one ("out") or end at one ("arr").
//
// Costs, in metres of indoor walking:
//   tunnel / bridge   length x INDOOR_DETOUR (straight line between centres; real corridors wind)
//   outdoor walk      indoor stubs (centre to door) + outside part x weather factor
//   going out / in    TRANSITION_M each way (tunnels and bridges are rarely at ground level)
//   walking past      PASS_BUILDING_M or PASS_STOP_M
//   changing floor    STAIRS_M_PER_FLOOR per floor, when you arrive in a building on one floor and leave
//                     it on another. Bridges join the floors listed in app/network.js; doors are at ground.
// Browser global `UWRouting`; Node `require`.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./weather.js"), require("./weights.js"));
  else root.UWRouting = factory(root.UWWeather, root.UWWeights);
})(typeof self !== "undefined" ? self : this, function (UWWeather, W) {
  const MODES = Object.fromEntries(Object.entries(W.MODES).map(([k, m]) => [k, m.label]));

  // Turn a route preference + conditions into the numbers Dijkstra uses
  function costModel(mode, conditions) {
    const m = W.MODES[mode] ? mode : "weather", p = W.MODES[m];
    return {
      mode: m,
      outdoorFactor: p.outdoorFactor === "weather" ? UWWeather.outdoorFactor(conditions) : p.outdoorFactor,
      transition: p.transition ? W.TRANSITION_M : 0,
      pass: p.pass ? W.PASS_BUILDING_M : 0,
      passStop: p.pass ? W.PASS_STOP_M : 0,
      stairs: p.stairs ? W.STAIRS_M_PER_FLOOR : 0
    };
  }

  // data: CAMPUS_DATA (codes, outdoor, places); net: UWNetwork
  function createGraph(data, net) {
    const places = Object.fromEntries((data.places || []).map(p => [p.code, p]));
    const pos = c => (data.codes[c] && data.codes[c].c) || (places[c] && places[c].xy);
    const codes = net.CODES.filter(c => data.codes[c]);
    const placeCodes = Object.keys(places);
    const edges = [];
    const adj = Object.fromEntries([...codes, ...placeCodes].map(c => [c, []]));
    const add = e => { edges.push(e); adj[e.a].push(e); adj[e.b].push(e); };
    const straight = (a, b) => Math.hypot(pos(a)[0] - pos(b)[0], pos(a)[1] - pos(b)[1]);

    for (const [a, b] of net.tunnelPairs) {
      if (!pos(a) || !pos(b)) continue;
      add({ a, b, kind: "tunnel", len: Math.round(straight(a, b) * W.INDOOR_DETOUR), walk: 0, pts: [pos(a), pos(b)],
        closed: net.isTunnelClosed(a, b), curated: false,
        floors: { [a]: net.floorAt(a, b, a), [b]: net.floorAt(a, b, b) } });
    }
    const have = new Set();
    for (const o of data.outdoor || []) {
      if (!pos(o.a) || !pos(o.b)) continue;
      have.add(net.key(o.a, o.b));
      add({ a: o.a, b: o.b, kind: "outdoor", len: o.len, walk: o.walk != null ? o.walk : o.len, pts: o.pts,
        closed: net.isBuildingClosed(o.a) || net.isBuildingClosed(o.b), curated: !!o.curated });
    }
    // a curated outdoor link with no footpath route in the data still exists, drawn straight
    for (const [a, b] of net.OUTSIDE_LINKS) {
      if (have.has(net.key(a, b)) || !pos(a) || !pos(b)) continue;
      const len = Math.round(straight(a, b) * 1.3);
      add({ a, b, kind: "outdoor", len, walk: len, pts: [pos(a), pos(b)],
        closed: net.isBuildingClosed(a) || net.isBuildingClosed(b), curated: true });
    }
    return {
      codes, placeCodes, places, edges, adj, pos,
      closed: c => net.isBuildingClosed(c),
      isPlace: c => !!places[c],
      ground: c => net.groundFloor(c)
    };
  }

  // cost of one edge: indoor metres count 1x, outdoor metres count the weather factor
  const weightOf = (e, model) => e.kind === "outdoor" ? (e.len - e.walk) + e.walk * model.outdoorFactor : e.len;

  const parse = s => { const p = s.split(":"); return { c: p[0], side: p[1], floor: p[2] === undefined || p[2] === "?" ? null : Number(p[2]) }; };
  const IN = (c, f) => `${c}:in:${f == null ? "?" : f}`;
  const stairsBetween = (from, to, model) => from == null || to == null ? 0 : Math.abs(from - to) * model.stairs;

  // The moves available from one state: [next state, cost, edge or null, kind of move, stairs info or null]
  function neighbors(graph, state, model) {
    const { c, side, floor } = parse(state), list = [];
    if (side === "in") {
      const g = graph.ground(c);
      list.push([`${c}:out`, model.transition + stairsBetween(floor, g, model), null, "exit", floor != null && floor !== g ? { code: c, from: floor, to: g } : null]);
      for (const e of graph.adj[c]) {
        if (e.closed || e.kind !== "tunnel") continue;
        const v = e.a === c ? e.b : e.a;
        if (graph.closed(v)) continue;
        const leave = e.floors[c];
        list.push([IN(v, e.floors[v]), weightOf(e, model) + stairsBetween(floor, leave, model), e, "tunnel",
          floor != null && leave != null && floor !== leave ? { code: c, from: floor, to: leave } : null]);
      }
    } else if (side === "out") {
      for (const e of graph.adj[c]) {
        if (e.closed || e.kind !== "outdoor") continue;
        const v = e.a === c ? e.b : e.a;
        if (graph.closed(v)) continue;
        list.push([`${v}:arr`, weightOf(e, model), e, "outdoor", null]);
      }
    } else if (side === "arr") {
      if (!graph.isPlace(c)) list.push([IN(c, graph.ground(c)), model.transition, null, "enter", null]);
      list.push([`${c}:out`, graph.isPlace(c) ? model.passStop : model.pass, null, "pass", null]);
    }
    return list;
  }

  const startState = (graph, c) => graph.isPlace(c) ? `${c}:out` : IN(c, null);
  const isGoal = (graph, c, s) => graph.isPlace(c) ? s === `${c}:arr` : s.startsWith(`${c}:in:`);

  // Dijkstra with a binary heap over the states, starting at `start`.
  // Returns { cost, prev } keyed by state, dist: place -> cheapest cost to be there, and goal: place -> that state.
  function search(graph, start, model) {
    const s0 = startState(graph, start);
    const cost = { [s0]: 0 }, prev = {}, done = new Set(), heap = [[0, s0]];
    const push = item => { heap.push(item); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    while (heap.length) {
      const [d, u] = pop();
      if (done.has(u)) continue;
      done.add(u);
      for (const [v, w, e, move, stairs] of neighbors(graph, u, model)) {
        if (done.has(v)) continue;
        const nd = d + w;
        if (cost[v] === undefined || nd < cost[v] - 1e-9) { cost[v] = nd; prev[v] = { from: u, edge: e, move, stairs }; push([nd, v]); }
      }
    }
    const dist = {}, goal = {};
    for (const s in cost) {
      const { c } = parse(s);
      if (isGoal(graph, c, s) && (dist[c] === undefined || cost[s] < dist[c])) { dist[c] = cost[s]; goal[c] = s; }
    }
    return { cost, prev, dist, goal };
  }
  const dijkstra = search;

  // Walk back from the goal state to the start, collecting legs, trips outside and floor changes
  function unwind(graph, start, goalState, prev) {
    const legs = [], climbs = [];
    let transitions = 0, passes = 0, s = goalState;
    const s0 = startState(graph, start);
    while (s !== s0) {
      const { from, edge, move, stairs } = prev[s];
      if (stairs) climbs.unshift(stairs);
      if (move === "pass") passes++;
      else if (move === "exit" || move === "enter") transitions++;
      else {
        const to = parse(s).c, fromCode = parse(from).c;
        legs.unshift({ from: fromCode, to, kind: edge.kind, len: edge.len, walk: edge.walk, curated: edge.curated,
          fromFloor: edge.floors ? edge.floors[fromCode] : null, toFloor: edge.floors ? edge.floors[to] : null,
          pts: edge.a === fromCode ? edge.pts : [...edge.pts].reverse() });
      }
      s = from;
    }
    // starting or ending at a stop means one side of the trip has no door to go through
    const outs = legs.filter((l, i) => l.kind === "outdoor" && (i === 0 || legs[i - 1].kind !== "outdoor")).length;
    return { legs, transitions, passes, climbs, timesOutside: outs };
  }

  function summarize(start, end, walked, cost, model) {
    const { legs, transitions, passes = 0, climbs = [], timesOutside = transitions / 2 } = walked;
    const distance = legs.reduce((s, l) => s + l.len, 0);
    const outdoor = legs.filter(l => l.kind === "outdoor").reduce((s, l) => s + l.walk, 0);
    const floors = climbs.reduce((s, c) => s + Math.abs(c.to - c.from), 0);
    return { start, end, path: [start, ...legs.map(l => l.to)], legs, distance, outdoorDistance: outdoor,
      timesOutside, transitions, passes, climbs, floorsClimbed: floors,
      minutes: Math.max(1, Math.round(distance / W.WALK_M_PER_MIN)), cost: Math.round(cost), model };
  }

  // Best route from start to end (buildings or stops), or null. `model` comes from costModel().
  function route(graph, start, end, model) {
    if (!graph.adj[start] || !graph.adj[end]) return null;
    if (graph.closed(start) || graph.closed(end)) return null;
    if (start === end) return summarize(start, end, { legs: [], transitions: 0 }, 0, model);
    const { dist, prev, goal } = search(graph, start, model);
    if (dist[end] === undefined) return null;
    return summarize(start, end, unwind(graph, start, goal[end], prev), dist[end], model);
  }

  // All-pairs routes among `codes` (metric closure), then Prim's minimum spanning tree over it.
  // Each tree edge is expanded into its real route, so the result is the cheapest set of walks
  // that connects every building in the list.
  function spanningTree(graph, codes, model) {
    const list = [...new Set(codes)].filter(c => graph.adj[c] && !graph.closed(c));
    const unreachable = [];
    if (list.length < 2) return { codes: list, edges: [], distance: 0, unreachable };
    const runs = Object.fromEntries(list.map(c => [c, search(graph, c, model)]));
    const inTree = new Set([list[0]]), edges = [];
    while (inTree.size < list.length) {
      let best = null;
      for (const a of inTree) for (const b of list) {
        if (inTree.has(b)) continue;
        const d = runs[a].dist[b];
        if (d !== undefined && (!best || d < best.d)) best = { a, b, d };
      }
      if (!best) { for (const b of list) if (!inTree.has(b)) unreachable.push(b); break; }
      inTree.add(best.b);
      edges.push(summarize(best.a, best.b, unwind(graph, best.a, runs[best.a].goal[best.b], runs[best.a].prev), best.d, model));
    }
    // legs shared by several tree edges are walked once
    const seen = new Set();
    let distance = 0;
    for (const r of edges) for (const l of r.legs) {
      const k = l.from < l.to ? l.from + "|" + l.to : l.to + "|" + l.from;
      if (!seen.has(k)) { seen.add(k); distance += l.len; }
    }
    return { codes: list, edges, distance, unreachable };
  }

  return { MODES, WEIGHTS: W, WALK_M_PER_MIN: W.WALK_M_PER_MIN, TRANSITION_M: W.TRANSITION_M, PASS_M: W.PASS_BUILDING_M,
    INDOOR_DETOUR: W.INDOOR_DETOUR, costModel, createGraph, dijkstra, search, neighbors, route, spanningTree, weightOf };
});
