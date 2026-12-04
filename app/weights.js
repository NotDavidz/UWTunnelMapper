// Every number the router uses to compare routes, in one place. Costs are in metres of indoor walking:
// a cost of 15 means "as bad as walking 15 m more inside". Change a value here and every route,
// the weather notes and the tests follow it.
// Browser global `UWWeights`; Node `require`.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.UWWeights = factory();
})(typeof self !== "undefined" ? self : this, function () {
  return {
    // ---- walking
    WALK_M_PER_MIN: 80,            // about 4.8 km/h, used for the minutes shown

    // ---- indoor distances
    // Tunnel and bridge lengths are straight lines between building centres; real corridors wind and
    // change floors, so they count this much longer.
    INDOOR_DETOUR: 1.2,
    // Changing floor inside a building: you arrive on one floor and leave on another (a bridge that joins
    // MC's 3rd floor to QNC's 2nd is level, so it costs nothing by itself).
    STAIRS_M_PER_FLOOR: 15,

    // ---- going outside
    // Leaving the tunnel network for the street, or coming back in (doors, and usually stairs, since
    // tunnels and bridges are rarely at ground level). Paid once each way per trip outside.
    TRANSITION_M: 15,
    // Walking on past a building between two outdoor walks (the drawn route goes via its centre).
    PASS_BUILDING_M: 25,
    // Walking on past a bus stop.
    PASS_STOP_M: 0,

    // ---- weather: how many metres of indoor walking one metre outdoors is worth
    OUTDOOR_FACTOR: { clear: 1.05, cloudy: 1.05, rain: 1.8, snow: 2.2, thunderstorm: 3.5, heat: 1.6, cold: 2.0 },
    NIGHT_FACTOR: 1.2,             // multiplies the weather factor after dark
    HEAT_C: 30,                    // "feels like" at or above this counts as extreme heat
    COLD_C: -20,                   // "feels like" at or below this counts as extreme cold

    // ---- route preferences: which of the costs above apply
    MODES: {
      weather:  { label: "Weather-aware", outdoorFactor: "weather", transition: true, pass: true, stairs: true },
      indoor:   { label: "Stay inside",   outdoorFactor: 25,        transition: true, pass: true, stairs: true },
      shortest: { label: "Shortest walk", outdoorFactor: 1,         transition: false, pass: false, stairs: false }
    }
  };
});
