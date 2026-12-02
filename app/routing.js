// Route finding on the campus graph with Dijkstra's algorithm.
//
// Each building has three states:
//   "in"  inside it, on the tunnel and bridge network
//   "out" just left it, setting off on an outdoor walk
//   "arr" just arrived outside it at the end of an outdoor walk
// Tunnels join "in" states; outdoor walks go from "out" to "arr". From "arr" you either go in (paying
// the transition penalty) or carry on walking outside past the building (paying a small pass-through
// cost). Going in or out costs a transition penalty because the tunnels and bridges are rarely at
// ground level: getting from the network to the street usually means stairs or an elevator, and a door.
// So a route pays once for every time it actually goes outside and once for coming back in.
//
// Edge weights are metres. Tunnel lengths are straight lines between building centres, so they are
// scaled by INDOOR_DETOUR for corridors that wind and change floors. The outdoor part of a walk is
// multiplied by the weather factor; the short indoor stubs at each end (building centre to door) are not.
// The pass-through cost stops a chain of walks "through" a building's centre from beating the direct
// walk just because its made-up stubs count as cheaper indoor metres.
// Browser global `UWRouting`; Node `require`.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./weather.js"));
  else root.UWRouting = factory(root.UWWeather);
})(typeof self !== "undefined" ? self : this, function (UWWeather) {
  const WALK_M_PER_MIN = 80;        // about 4.8 km/h
  const TRANSITION_M = 15;          // each exit from or entry to the tunnel network (stairs, doors)
  const PASS_M = 25;                // walking on past a building between two outdoor walks
  const INDOOR_DETOUR = 1.2;        // real corridors are longer than the straight line between centres
  const INDOOR_ONLY_FACTOR = 25;    // "stay inside": outdoors only when there is no indoor way

  const MODES = {
    weather: "Weather-aware",
    indoor: "Stay inside",
    shortest: "Shortest walk"
  };

  // Turn route preference + conditions into the cost model Dijkstra uses
  function costModel(mode, conditions) {
    if (mode === "shortest") return { mode, outdoorFactor: 1, transition: 0, pass: 0 };
    if (mode === "indoor") return { mode, outdoorFactor: INDOOR_ONLY_FACTOR, transition: TRANSITION_M, pass: PASS_M };
    return { mode: "weather", outdoorFactor: UWWeather.outdoorFactor(conditions), transition: TRANSITION_M, pass: PASS_M };
  }

  // data: CAMPUS_DATA (codes, outdoor); net: UWNetwork
  function createGraph(data, net) {
    const pos = c => data.codes[c] && data.codes[c].c;
    const codes = net.CODES.filter(pos);
    const edges = [];
    const adj = Object.fromEntries(codes.map(c => [c, []]));
    const add = e => { edges.push(e); adj[e.a].push(e); adj[e.b].push(e); };
    const straight = (a, b) => Math.hypot(pos(a)[0] - pos(b)[0], pos(a)[1] - pos(b)[1]);

    for (const [a, b] of net.tunnelPairs) {
      if (!pos(a) || !pos(b)) continue;
      const len = Math.round(straight(a, b) * INDOOR_DETOUR);
      add({ a, b, kind: "tunnel", len, walk: 0, pts: [pos(a), pos(b)], closed: net.isTunnelClosed(a, b), curated: false });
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
    return { codes, edges, adj, pos, closed: c => net.isBuildingClosed(c) };
  }

  // cost of one edge: indoor metres count 1x, outdoor metres count the weather factor
  const weightOf = (e, model) => e.kind === "outdoor" ? (e.len - e.walk) + e.walk * model.outdoorFactor : e.len;

  const IN = c => c + ":in", OUT = c => c + ":out", ARR = c => c + ":arr";
  const parse = s => { const i = s.lastIndexOf(":"); return [s.slice(0, i), s.slice(i + 1)]; };

  // The moves available from one state: [next state, cost, edge or null, kind of move]
  function neighbors(graph, state, model) {
    const [c, side] = parse(state);
    const list = [];
    if (side === "in") list.push([OUT(c), model.transition, null, "exit"]);
    if (side === "arr") list.push([IN(c), model.transition, null, "enter"], [OUT(c), model.pass || 0, null, "pass"]);
    for (const e of graph.adj[c] || []) {
      if (e.closed) continue;
      if (side === "in" ? e.kind !== "tunnel" : side !== "out" || e.kind !== "outdoor") continue;
      const v = e.a === c ? e.b : e.a;
      if (graph.closed(v)) continue;
      list.push([side === "in" ? IN(v) : ARR(v), weightOf(e, model), e, e.kind]);
    }
    return list;
  }

  // Dijkstra with a binary heap over the in/out/arr states, starting inside `start`.
  // Returns { cost, prev } keyed by state, plus dist: building -> cost to be inside it.
  function search(graph, start, model) {
    const cost = { [IN(start)]: 0 }, prev = {}, done = new Set(), heap = [[0, IN(start)]];
    const push = item => { heap.push(item); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    while (heap.length) {
      const [d, u] = pop();
      if (done.has(u)) continue;
      done.add(u);
      for (const [v, w, e, move] of neighbors(graph, u, model)) {
        if (done.has(v)) continue;
        const nd = d + w;
        if (cost[v] === undefined || nd < cost[v] - 1e-9) { cost[v] = nd; prev[v] = { from: u, edge: e, move }; push([nd, v]); }
      }
    }
    const dist = {};
    for (const s in cost) { const [c, side] = parse(s); if (side === "in") dist[c] = cost[s]; }
    return { cost, prev, dist };
  }
  const dijkstra = search;

  // Walk back from being inside `end` to being inside `start`, collecting legs and transitions
  function unwind(start, end, prev) {
    const legs = [];
    let transitions = 0, passes = 0, s = IN(end);
    while (s !== IN(start)) {
      const { from, edge, move } = prev[s];
      if (move === "pass") passes++;
      else if (!edge) transitions++;
      else {
        const [to] = parse(s), [fromCode] = parse(from);
        legs.unshift({ from: fromCode, to, kind: edge.kind, len: edge.len, walk: edge.walk, curated: edge.curated,
          pts: edge.a === fromCode ? edge.pts : [...edge.pts].reverse() });
      }
      s = from;
    }
    return { legs, transitions, passes };
  }

  function summarize(start, end, walked, cost, model) {
    const { legs, transitions, passes = 0 } = walked;
    const distance = legs.reduce((s, l) => s + l.len, 0);
    const outdoor = legs.filter(l => l.kind === "outdoor").reduce((s, l) => s + l.walk, 0);
    return { start, end, path: [start, ...legs.map(l => l.to)], legs, distance, outdoorDistance: outdoor,
      timesOutside: transitions / 2, transitions, passes,
      minutes: Math.max(1, Math.round(distance / WALK_M_PER_MIN)), cost: Math.round(cost), model };
  }

  // Best route from inside start to inside end, or null. `model` comes from costModel().
  function route(graph, start, end, model) {
    if (!graph.adj[start] || !graph.adj[end]) return null;
    if (graph.closed(start) || graph.closed(end)) return null;
    if (start === end) return summarize(start, end, { legs: [], transitions: 0, passes: 0 }, 0, model);
    const { dist, prev } = search(graph, start, model);
    if (dist[end] === undefined) return null;
    return summarize(start, end, unwind(start, end, prev), dist[end], model);
  }

  // All-pairs routes among `codes` (metric closure), then Prim's minimum spanning tree over it.
  // Each tree edge is expanded into its real route, so the result is the cheapest set of walks
  // that connects every building in the list.
  function spanningTree(graph, codes, model) {
    const list = [...new Set(codes)].filter(c => graph.adj[c] && !graph.closed(c));
    const unreachable = [];
    if (list.length < 2) return { codes: list, edges: [], distance: 0, unreachable };
    const runs = Object.fromEntries(list.map(c => [c, dijkstra(graph, c, model)]));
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
      edges.push(summarize(best.a, best.b, unwind(best.a, best.b, runs[best.a].prev), best.d, model));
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

  return { MODES, WALK_M_PER_MIN, TRANSITION_M, PASS_M, INDOOR_DETOUR, INDOOR_ONLY_FACTOR, costModel, createGraph, dijkstra, search, neighbors, route, spanningTree, weightOf };
});
