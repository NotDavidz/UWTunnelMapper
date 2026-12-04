// The tunnel and bridge network: which buildings connect, what is closed, which links are outdoors,
// and which floor each bridge or tunnel joins on.
// Shared by the app (browser global `UWNetwork`) and by the build and tests (Node `require`).
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.UWNetwork = factory();
})(typeof self !== "undefined" ? self : this, function () {
  // Indoor connections (tunnels, bridges, shared walls). An empty list is a building with none (it is
  // still reachable by walking outside).
  const TUNNELS = {
    EXP: ["LHI", "BMH"], BMH: ["LHI", "EXP"], LHI: ["EXP", "BMH"],
    PAC: ["SLC"], SLC: ["PAC", "MC"], MC: ["C2", "QNC", "SLC", "M4"], M4: ["MC", "DC", "M3"],
    M3: ["DC", "M4"], DC: ["C2", "CIM", "M3", "M4"], QNC: ["MC", "B2"], C2: ["MC", "DC", "ESC"],
    CIM: ["DC", "EIT", "E3"], ESC: ["C2", "B1", "EIT"], B2: ["B1", "QNC", "STC"], B1: ["B2", "ESC"],
    STC: ["NH", "B2"], NH: ["STC"], E3: ["CIM", "E2", "E5"], E5: ["E3", "E7"], E7: ["E6", "E5"],
    E6: ["E7"], EIT: ["CIM", "PHY", "ESC"], PHY: ["EIT", "E2"], E2: ["PHY", "E3", "CPH", "DWE", "RCH"],
    DWE: ["RCH", "E2", "CPH", "RES"], RCH: ["E2", "DWE"], CPH: ["E2", "DWE"], RES: ["DWE", "CMH"], DP: [],
    EV3: ["EV2"], EV2: ["EV3", "EV1", "PAS"], EV1: ["EV2", "AL", "HH", "ML"], HH: ["EV1"], PAS: ["EV2"],
    ML: ["AL", "EV1"], TC: ["AL", "SCH"], AL: ["ML", "TC", "EV1"], SCH: ["TC"],
    V1: [],                          // Village 1: no tunnels
    CMH: ["RES"]                     // Claudette Millar Hall: link to the new residence, not open yet
  };
  // The outdoor links the original map shows: the only places the tunnel clusters join up.
  const OUTSIDE_LINKS = [["PAC", "LHI"], ["DP", "AL"], ["EV3", "NH"], ["DWE", "SCH"]];
  const CLOSED_BUILDINGS = ["M4", "RES"];
  const CLOSED_TUNNELS = [["CMH", "RES"]];

  // Which floor a bridge or tunnel meets each building on, where known: [building, floor, building, floor].
  // Floor numbers: 0 is the basement, 1 the ground floor (where the outdoor doors are), 2, 3, ... above.
  // Buildings stand at different heights, so a level bridge can join different floor numbers: the MC-QNC
  // bridge leaves MC on the 3rd floor and arrives in QNC on the 2nd, and is flat. Going through a building
  // costs stairs only when you arrive on one floor and leave on another (see app/weights.js).
  const CONNECTION_FLOORS = [
    ["MC", 3, "QNC", 2],             // bridge: MC 3rd floor to QNC 2nd floor
    ["TC", 0, "SCH", 0]              // tunnel: basement to basement
  ];
  // The floor a building's outdoor doors are on, when it is not floor 1.
  const GROUND_FLOORS = {};

  const key = (a, b) => (a < b ? a + "|" + b : b + "|" + a);
  const tunnelPairs = [];
  const seen = new Set();
  for (const a in TUNNELS) for (const b of TUNNELS[a]) {
    const k = key(a, b);
    if (!seen.has(k)) { seen.add(k); tunnelPairs.push([a, b]); }
  }
  const closedTunnelKeys = new Set(CLOSED_TUNNELS.map(([a, b]) => key(a, b)));
  const floors = new Map();             // "A|B" -> { A: floor, B: floor }
  for (const [a, fa, b, fb] of CONNECTION_FLOORS) floors.set(key(a, b), { [a]: fa, [b]: fb });

  return {
    CODES: Object.keys(TUNNELS),
    TUNNELS, OUTSIDE_LINKS, CLOSED_BUILDINGS, CLOSED_TUNNELS, CONNECTION_FLOORS, GROUND_FLOORS,
    tunnelPairs,
    key,
    isBuildingClosed: c => CLOSED_BUILDINGS.includes(c),
    isTunnelClosed: (a, b) => closedTunnelKeys.has(key(a, b)) || CLOSED_BUILDINGS.includes(a) || CLOSED_BUILDINGS.includes(b),
    isCuratedOutside: (a, b) => OUTSIDE_LINKS.some(([x, y]) => key(x, y) === key(a, b)),
    // floor the connection a-b meets building `at` on, or null when not recorded
    floorAt: (a, b, at) => { const f = floors.get(key(a, b)); return f && f[at] != null ? f[at] : null; },
    groundFloor: c => GROUND_FLOORS[c] != null ? GROUND_FLOORS[c] : 1,
    floorName: f => f == null ? "" : f <= 0 ? (f === 0 ? "basement" : "B" + -f) : f === 1 ? "1st floor" : f === 2 ? "2nd floor" : f === 3 ? "3rd floor" : f + "th floor",
    floorShort: f => f == null ? "" : f === 0 ? "B" : f < 0 ? "B" + -f : String(f)
  };
});
