// Route finding on the campus graph with Dijkstra's algorithm.
// Edge weight = length in metres; outdoor edges are multiplied by a weather factor and pay a small
// door penalty, so bad weather pushes routes indoors without forbidding a short dash outside.
// Browser global `UWRouting`; Node `require`.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./weather.js"));
  else root.UWRouting = factory(root.UWWeather);
})(typeof self !== "undefined" ? self : this, function (UWWeather) {
  const WALK_M_PER_MIN = 80;        // about 4.8 km/h
  const DOOR_PENALTY_M = 20;        // stepping outside and back in (doors, stairs, layers)
  const INDOOR_ONLY_FACTOR = 25;    // "stay inside": outdoors only when there is no indoor way

  const MODES = {
    weather: "Weather-aware",
    indoor: "Stay inside",
    shortest: "Shortest walk"
  };

  // Turn route preference + conditions into the cost model Dijkstra uses
  function costModel(mode, conditions) {
    if (mode === "shortest") return { mode, outdoorFactor: 1, doorPenalty: 0 };
    if (mode === "indoor") return { mode, outdoorFactor: INDOOR_ONLY_FACTOR, doorPenalty: DOOR_PENALTY_M };
    return { mode: "weather", outdoorFactor: UWWeather.outdoorFactor(conditions), doorPenalty: DOOR_PENALTY_M };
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
      add({ a, b, kind: "tunnel", len: Math.round(straight(a, b)), pts: [pos(a), pos(b)],
        closed: net.isTunnelClosed(a, b), curated: false });
    }
    const have = new Set();
    for (const o of data.outdoor || []) {
      if (!pos(o.a) || !pos(o.b)) continue;
      have.add(net.key(o.a, o.b));
      add({ a: o.a, b: o.b, kind: "outdoor", len: o.len, pts: o.pts,
        closed: net.isBuildingClosed(o.a) || net.isBuildingClosed(o.b), curated: !!o.curated });
    }
    // a curated outdoor link with no footpath route in the data still exists, drawn straight
    for (const [a, b] of net.OUTSIDE_LINKS) {
      if (have.has(net.key(a, b)) || !pos(a) || !pos(b)) continue;
      add({ a, b, kind: "outdoor", len: Math.round(straight(a, b) * 1.3), pts: [pos(a), pos(b)],
        closed: net.isBuildingClosed(a) || net.isBuildingClosed(b), curated: true });
    }
    return { codes, edges, adj, pos, closed: c => net.isBuildingClosed(c) };
  }

  const weightOf = (e, model) => e.kind === "outdoor" ? e.len * model.outdoorFactor + model.doorPenalty : e.len;

  // Single-source Dijkstra with a binary heap. Returns { dist, prev } where prev[v] = edge used to reach v.
  function dijkstra(graph, start, model) {
    const dist = { [start]: 0 }, prev = {}, done = new Set(), heap = [[0, start]];
    const push = item => { heap.push(item); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    while (heap.length) {
      const [d, u] = pop();
      if (done.has(u)) continue;
      done.add(u);
      for (const e of graph.adj[u] || []) {
        if (e.closed) continue;
        const v = e.a === u ? e.b : e.a;
        if (graph.closed(v) || done.has(v)) continue;
        const nd = d + weightOf(e, model);
        if (dist[v] === undefined || nd < dist[v] - 1e-9) { dist[v] = nd; prev[v] = e; push([nd, v]); }
      }
    }
    return { dist, prev };
  }

  function unwind(start, end, prev) {
    const legs = [];
    let v = end;
    while (v !== start) {
      const e = prev[v];
      const from = e.a === v ? e.b : e.a;
      legs.unshift({ from, to: v, kind: e.kind, len: e.len, curated: e.curated,
        pts: e.a === from ? e.pts : [...e.pts].reverse() });
      v = from;
    }
    return legs;
  }

  function summarize(start, end, legs, cost, model) {
    const distance = legs.reduce((s, l) => s + l.len, 0);
    const outdoor = legs.filter(l => l.kind === "outdoor").reduce((s, l) => s + l.len, 0);
    return { start, end, path: [start, ...legs.map(l => l.to)], legs, distance, outdoorDistance: outdoor,
      minutes: Math.max(1, Math.round(distance / WALK_M_PER_MIN)), cost: Math.round(cost), model };
  }

  // Best route from start to end, or null. `model` comes from costModel().
  function route(graph, start, end, model) {
    if (!graph.adj[start] || !graph.adj[end]) return null;
    if (graph.closed(start) || graph.closed(end)) return null;
    if (start === end) return summarize(start, end, [], 0, model);
    const { dist, prev } = dijkstra(graph, start, model);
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

  return { MODES, WALK_M_PER_MIN, DOOR_PENALTY_M, INDOOR_ONLY_FACTOR, costModel, createGraph, dijkstra, route, spanningTree, weightOf };
});
