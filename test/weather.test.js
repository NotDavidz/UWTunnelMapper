const test = require("node:test");
const assert = require("node:assert/strict");
const { W } = require("./helpers.js");

test("WMO weather codes map to conditions", () => {
  const cases = { 0: "clear", 2: "clear", 3: "cloudy", 45: "cloudy", 51: "rain", 63: "rain", 81: "rain",
    71: "snow", 75: "snow", 86: "snow", 95: "thunderstorm", 99: "thunderstorm" };
  for (const [code, want] of Object.entries(cases)) assert.equal(W.fromWmoCode(+code), want, `code ${code}`);
});

test("Open-Meteo readings become conditions, with heat, cold and night", () => {
  assert.deepEqual(W.normalize(W.fromOpenMeteo({ weather_code: 0, temperature_2m: 22, apparent_temperature: 22, is_day: 1 })), { weather: "clear", time: "day" });
  assert.equal(W.fromOpenMeteo({ weather_code: 1, temperature_2m: 31, apparent_temperature: 36, is_day: 1 }).weather, "heat");
  assert.equal(W.fromOpenMeteo({ weather_code: 0, temperature_2m: -18, apparent_temperature: -29, is_day: 1 }).weather, "cold");
  assert.equal(W.fromOpenMeteo({ weather_code: 73, temperature_2m: -25, apparent_temperature: -33, is_day: 0 }).weather, "snow", "precipitation wins over temperature");
  assert.equal(W.fromOpenMeteo({ weather_code: 0, temperature_2m: 10, is_day: 0 }).time, "night");
});

test("clock fallback for day and night", () => {
  assert.equal(W.timeFromClock(new Date(2026, 0, 5, 12)), "day");
  assert.equal(W.timeFromClock(new Date(2026, 0, 5, 22)), "night");
  assert.equal(W.timeFromClock(new Date(2026, 0, 5, 6, 59)), "night");
});

test("outdoor factor is a light 1.05 in clear or cloudy daylight and grows with worse weather and at night", () => {
  assert.equal(W.outdoorFactor({ weather: "clear", time: "day" }), 1.05);
  assert.equal(W.outdoorFactor({ weather: "cloudy", time: "day" }), 1.05);
  const order = ["cloudy", "heat", "rain", "snow", "thunderstorm"];
  for (let i = 1; i < order.length; i++) {
    assert.ok(W.outdoorFactor({ weather: order[i] }) > W.outdoorFactor({ weather: order[i - 1] }), order[i]);
  }
  for (const w of W.CONDITIONS) assert.ok(W.outdoorFactor({ weather: w, time: "night" }) > W.outdoorFactor({ weather: w, time: "day" }), w);
});

test("unknown values fall back safely", () => {
  assert.deepEqual(W.normalize({ weather: "tornado", time: "noon" }), { weather: "clear", time: "day" });
  assert.equal(W.outdoorFactor(undefined), 1.05);
});

test("conditions can be set from the URL for testing", () => {
  assert.deepEqual(W.fromQuery("?weather=snow&time=night"), { weather: "snow", time: "night" });
  assert.deepEqual(W.fromQuery("?weather=hail"), {});
  for (const w of W.CONDITIONS) assert.ok(W.icon({ weather: w }) && W.describe({ weather: w }), w);
});
