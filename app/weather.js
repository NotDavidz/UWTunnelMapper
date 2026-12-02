// Weather and time of day: what it is like outside, and how much worse that makes an outdoor walk.
// Browser global `UWWeather`; Node `require`.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.UWWeather = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const CONDITIONS = ["clear", "cloudy", "rain", "snow", "thunderstorm", "heat", "cold"];
  const TIMES = ["day", "night"];
  const LABEL = {
    clear: "Clear", cloudy: "Cloudy", rain: "Rain", snow: "Snow",
    thunderstorm: "Thunderstorm", heat: "Extreme heat", cold: "Extreme cold"
  };
  const ICON = { clear: "☀️", cloudy: "☁️", rain: "🌧️", snow: "🌨️", thunderstorm: "⛈️", heat: "🔥", cold: "🥶" };
  const NIGHT_ICON = { clear: "🌙", cloudy: "☁️" };

  // How many metres of indoor walking one metre outdoors is worth.
  const OUTDOOR_FACTOR = { clear: 1.05, cloudy: 1.05, rain: 1.8, snow: 2.2, thunderstorm: 3.5, heat: 1.6, cold: 2.0 };
  const NIGHT_FACTOR = 1.2;          // dark paths are slower and less pleasant
  const HEAT_C = 30, COLD_C = -20;  // "feels like" thresholds for extreme heat / cold

  // WMO weather codes, as used by Open-Meteo
  function fromWmoCode(code) {
    if (code === 95 || code === 96 || code === 99) return "thunderstorm";
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
    if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return "rain";
    if (code === 3 || code === 45 || code === 48) return "cloudy";
    return "clear";                                  // 0, 1, 2 and anything unknown
  }

  // Open-Meteo `current` block -> conditions. Precipitation and storms win over temperature.
  function fromOpenMeteo(current, now) {
    const wx = fromWmoCode(Number(current.weather_code));
    const feels = current.apparent_temperature != null ? Number(current.apparent_temperature) : Number(current.temperature_2m);
    let weather = wx;
    if (wx === "clear" || wx === "cloudy") {
      if (feels >= HEAT_C) weather = "heat";
      else if (feels <= COLD_C) weather = "cold";
    }
    const time = current.is_day == null ? timeFromClock(now || new Date()) : (Number(current.is_day) ? "day" : "night");
    return { weather, time, tempC: Number(current.temperature_2m), feelsC: feels, source: "live" };
  }

  // Fallback when there is no live data: daytime between 7:00 and 19:00 local time
  function timeFromClock(date) {
    const h = date.getHours();
    return h >= 7 && h < 19 ? "day" : "night";
  }

  function normalize(c) {
    return {
      weather: CONDITIONS.includes(c && c.weather) ? c.weather : "clear",
      time: TIMES.includes(c && c.time) ? c.time : "day"
    };
  }

  function outdoorFactor(c) {
    const { weather, time } = normalize(c);
    return +(OUTDOOR_FACTOR[weather] * (time === "night" ? NIGHT_FACTOR : 1)).toFixed(3);
  }

  function icon(c) {
    const { weather, time } = normalize(c);
    return (time === "night" && NIGHT_ICON[weather]) || ICON[weather];
  }

  function describe(c) {
    const { weather, time } = normalize(c);
    return LABEL[weather] + (time === "night" ? " · night" : "");
  }

  // Parse ?weather=snow&time=night (used for testing and sharing a view)
  function fromQuery(search) {
    const q = new URLSearchParams(search || "");
    const out = {};
    if (CONDITIONS.includes(q.get("weather"))) out.weather = q.get("weather");
    if (TIMES.includes(q.get("time"))) out.time = q.get("time");
    return out;
  }

  const API_URL = "https://api.open-meteo.com/v1/forecast?latitude=43.4723&longitude=-80.5449" +
    "&current=temperature_2m,apparent_temperature,weather_code,is_day&timezone=America%2FToronto";

  return { CONDITIONS, TIMES, LABEL, OUTDOOR_FACTOR, NIGHT_FACTOR, HEAT_C, COLD_C, API_URL,
    fromWmoCode, fromOpenMeteo, timeFromClock, normalize, outdoorFactor, icon, describe, fromQuery };
});
