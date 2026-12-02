// The tunnel and bridge network: which buildings connect, what is closed, and which links are outdoors.
// Shared by the app (browser global `UWNetwork`) and by the build and tests (Node `require`).
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.UWNetwork = factory();
})(typeof self !== "undefined" ? self : this, function () {
  // Indoor connections (tunnels, bridges, shared walls). Same graph as legacy/script.js.
  const TUNNELS = {
    EXP: ["LHI", "BMH"], BMH: ["LHI", "EXP"], LHI: ["EXP", "BMH"],
    PAC: ["SLC"], SLC: ["PAC", "MC"], MC: ["C2", "QNC", "SLC", "M4"], M4: ["MC", "DC", "M3"],
    M3: ["DC", "M4"], DC: ["C2", "CIM", "M3", "M4"], QNC: ["MC", "B2"], C2: ["MC", "DC", "ESC"],
    CIM: ["DC", "EIT", "E3"], ESC: ["C2", "B1", "EIT"], B2: ["B1", "QNC", "STC"], B1: ["B2", "ESC"],
    STC: ["NH", "B2"], NH: ["STC"], E3: ["CIM", "E2", "E5"], E5: ["E3", "E7"], E7: ["E6", "E5"],
    E6: ["E7"], EIT: ["CIM", "PHY", "ESC"], PHY: ["EIT", "E2"], E2: ["PHY", "E3", "CPH", "DWE", "RCH"],
    DWE: ["RCH", "E2", "CPH", "RES"], RCH: ["E2", "DWE"], CPH: ["E2", "DWE"], RES: ["DWE"], DP: [],
    EV3: ["EV2"], EV2: ["EV3", "EV1", "PAS"], EV1: ["EV2", "AL", "HH", "ML"], HH: ["EV1"], PAS: ["EV2"],
    ML: ["AL", "EV1"], TC: ["AL", "SCH"], AL: ["ML", "TC", "EV1"], SCH: ["TC"]
  };
  // The outdoor links the original map shows: the only places the tunnel clusters join up.
  const OUTSIDE_LINKS = [["PAC", "LHI"], ["DP", "AL"], ["EV3", "NH"], ["DWE", "SCH"]];
  const CLOSED_BUILDINGS = ["M4", "RES"];
  const CLOSED_TUNNELS = [["TC", "SCH"]];

  const key = (a, b) => (a < b ? a + "|" + b : b + "|" + a);
  const tunnelPairs = [];
  const seen = new Set();
  for (const a in TUNNELS) for (const b of TUNNELS[a]) {
    const k = key(a, b);
    if (!seen.has(k)) { seen.add(k); tunnelPairs.push([a, b]); }
  }
  const closedTunnelKeys = new Set(CLOSED_TUNNELS.map(([a, b]) => key(a, b)));

  return {
    CODES: Object.keys(TUNNELS),
    TUNNELS, OUTSIDE_LINKS, CLOSED_BUILDINGS, CLOSED_TUNNELS,
    tunnelPairs,
    key,
    isBuildingClosed: c => CLOSED_BUILDINGS.includes(c),
    isTunnelClosed: (a, b) => closedTunnelKeys.has(key(a, b)) || CLOSED_BUILDINGS.includes(a) || CLOSED_BUILDINGS.includes(b),
    isCuratedOutside: (a, b) => OUTSIDE_LINKS.some(([x, y]) => key(x, y) === key(a, b))
  };
});
