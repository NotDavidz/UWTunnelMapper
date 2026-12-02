// End-to-end checks of index.html in a real browser (Playwright).
// Usage: npm run test:ui    (needs `npm install`; uses Playwright's Chromium, else Edge or Chrome)
const http = require("http"), fs = require("fs"), path = require("path");
const { chromium } = require("playwright");
const root = path.join(__dirname, "..");

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".png": "image/png" };
function serve() {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p.endsWith("/")) p += "index.html";
    const file = path.join(root, p);
    if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
      res.end(buf);
    });
  });
  return new Promise(ok => server.listen(0, "127.0.0.1", () => ok(server)));
}

const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? "  — " + detail : ""}`); };

(async () => {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch().catch(() => chromium.launch({ channel: "msedge" })).catch(() => chromium.launch({ channel: "chrome" }));
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors = [], dialogs = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on("dialog", d => { dialogs.push(d.message()); d.dismiss(); });

  // stub the weather service: snowing at night
  let weatherCalls = 0;
  await ctx.route("https://api.open-meteo.com/**", r => { weatherCalls++; r.fulfill({ contentType: "application/json",
    body: JSON.stringify({ current: { temperature_2m: -6, apparent_temperature: -12, weather_code: 73, is_day: 0 } }) }); });
  // legacy page loads d3 from a CDN; serve it locally when installed
  const d3 = path.join(root, "node_modules", "d3", "dist", "d3.min.js");
  if (fs.existsSync(d3)) await ctx.route("**/d3.v7.min.js", r => r.fulfill({ contentType: "text/javascript", body: fs.readFileSync(d3, "utf8") }));

  const body = () => page.evaluate(() => ({ ...document.body.dataset }));
  const fxOpacity = () => page.evaluate(() => +getComputedStyle(document.querySelector(".fx-a")).opacity);

  // ---- live weather drives the conditions
  await page.goto(base);
  await page.waitForFunction(() => document.body.dataset.weather === "snow", null, { timeout: 5000 }).catch(() => {});
  let b = await body();
  check("live weather sets snow at night", b.weather === "snow" && b.time === "night" && weatherCalls === 1, JSON.stringify(b));
  check("weather chip shows the live temperature", /-6°C/.test(await page.textContent("#wx-temp")), await page.textContent("#wx-temp"));
  check("page loads without script errors", errors.length === 0, errors.join(" | "));

  // ---- every condition is testable from the URL and changes the look
  for (const w of ["clear", "cloudy", "rain", "snow", "thunderstorm", "heat", "cold"]) {
    await page.goto(`${base}?weather=${w}&time=day`);
    await page.waitForTimeout(900);                              // effects fade in over .8s
    b = await body();
    const op = await fxOpacity();
    check(`?weather=${w} applies`, b.weather === w && b.time === "day", JSON.stringify(b));
    check(`${w} effect is ${w === "clear" ? "off" : "visible"}`, w === "clear" ? op === 0 : op > 0, `opacity ${op}`);
    const label = await page.textContent("#wx-label");
    check(`${w} label`, label.length > 0 && label !== "", label);
  }
  await page.goto(`${base}?weather=thunderstorm`);
  check("thunderstorm has a lightning flash", await page.evaluate(() => getComputedStyle(document.querySelector(".fx-flash")).animationName === "lightning"));

  const ground = () => page.evaluate(() => getComputedStyle(document.querySelector(".ground")).fill);
  await page.goto(`${base}?weather=clear&time=day`); const dayFill = await ground();
  await page.goto(`${base}?weather=clear&time=night`); const nightFill = await ground();
  check("night darkens the map", dayFill !== nightFill, `${dayFill} vs ${nightFill}`);

  // the weather menu changes conditions too
  await page.click("#wx-chip");
  await page.selectOption("#wx-weather", "rain");
  b = await body();
  check("weather menu switches to rain", b.weather === "rain");
  await page.keyboard.press("Escape");

  // ---- directions
  await page.goto(`${base}?weather=clear&time=day`);
  await page.fill("#start", "rch");
  await page.fill("#end", "mc");
  check("Find route enables while typing", !(await page.$eval("#find", e => e.disabled)));
  await page.press("#end", "Enter");
  await page.waitForSelector(".route-card");
  const clearPill = await page.textContent(".route-card .pill");
  check("clear weather RCH → MC goes outside once", /outdoors · out once/.test(clearPill), clearPill);
  check("outdoor leg is drawn along footpaths", await page.$$eval(".route-leg.route-outdoor", ps => ps.some(p => (p.getAttribute("d").match(/L/g) || []).length > 3)));
  check("walking inside to the door is drawn as indoors", (await page.$$(".route-leg.route-inside")).length === 2);
  check("steps say when to go out and back in", /Go outside, walk .* then back in/.test(await page.textContent(".route-card .steps")));
  await page.evaluate(() => UWApp.setConditions({ weather: "snow" }));
  const snowPill = await page.textContent(".route-card .pill");
  const metres = t => /All indoors/.test(t) ? 0 : parseInt(t);
  check("snow keeps RCH → MC mostly indoors", metres(snowPill) < 60 && metres(snowPill) < metres(clearPill), snowPill);
  await page.evaluate(() => UWApp.setConditions({ weather: "thunderstorm" }));
  check("a thunderstorm keeps RCH → MC fully indoors", /All indoors/.test(await page.textContent(".route-card .pill")));
  await page.goto(`${base}?weather=clear&time=day&from=CPH&to=PAC`);
  await page.waitForSelector(".route-card .note");
  check("note explains fewer trips outside, not \"keeps you inside\"", /goes outside twice.*goes outside once/.test(await page.textContent(".route-card .note")), await page.textContent(".route-card .note"));
  await page.goto(`${base}?weather=snow&time=day&from=RCH&to=MC`);
  check("route is in the URL for sharing", /from=RCH&to=MC/.test(page.url()), page.url());

  await page.fill("#start", "XYZ");
  check("unknown building shows a message", /Not a building/.test(await page.textContent("#start-msg")));
  await page.fill("#start", "M4");
  check("closed building shows a message", /closed/.test(await page.textContent("#start-msg")));
  check("closed start disables Find route", await page.$eval("#find", e => e.disabled));
  await page.keyboard.press("Escape");

  // clicking the map fills From, then To, and routes (show the whole campus first so no node sits under the controls)
  await page.click("#zoom-fit");
  await page.waitForTimeout(500);
  await page.click('.node[data-code="MC"]', { force: true });
  await page.click('.node[data-code="DC"]', { force: true });
  check("map clicks fill From and To", (await page.inputValue("#start")) === "MC" && (await page.inputValue("#end")) === "DC");
  check("map clicks find the route", !!(await page.$(".route-card")));
  check("no alert dialogs anywhere", dialogs.length === 0, dialogs.join(" | "));

  // ---- schedule
  await page.click("#tab-btn-schedule");
  await page.click("#schedule-sample");
  await page.click('.chip[data-day="W"]');
  const timeline = await page.textContent(".timeline");
  check("sample schedule shows Wednesday's classes", /CS 246/.test(timeline) && /MATH 239/.test(timeline) && /SPCOM 223/.test(timeline));
  check("walks between classes are drawn", (await page.$$(".route-leg")).length > 3);
  check("numbered stops on the map", (await page.$$(".route-marker")).length === 4);
  await page.click('input[name="sview"][value="tree"]', { force: true });
  check("connect-all view lists the tree", (await page.$$(".tree-list li")).length === 3);
  await page.click('.chip[data-day="M"]');
  check("off-map building is flagged", /not on (the )?tunnel map: OPT/i.test(await page.textContent("#schedule-result")));
  await page.reload();
  check("the sample is not saved", !(await page.textContent("#schedule-result")).trim());
  // pasting a schedule saves it in this browser
  await page.click("#tab-btn-schedule");
  await page.fill("#schedule-text", await page.evaluate(() => window.UW_SAMPLE_SCHEDULE));
  await page.click("#schedule-read");
  await page.reload();
  check("schedule is remembered in this browser", /Winter 2026/.test(await page.textContent("#schedule-result")));
  await page.click("#tab-btn-schedule");
  await page.click("#sched-forget");
  await page.reload();
  check("Forget clears the saved schedule", !(await page.textContent("#schedule-result")).trim());

  // ---- legacy mode
  await page.check("#legacy-toggle", { force: true });
  const frame = page.frameLocator("#legacy-frame");
  await frame.locator("#subway-map").waitFor({ timeout: 5000 }).catch(() => {});
  check("legacy toggle shows the old map", await page.isVisible("#legacy-frame") && !(await page.isVisible("#app")));
  check("legacy map draws its nodes", (await frame.locator(".node").count()) > 30);
  await page.reload();
  check("legacy mode is remembered", await page.isVisible("#legacy-frame"));
  await page.uncheck("#legacy-toggle", { force: true });
  check("turning legacy off restores the new map", await page.isVisible("#app") && !(await page.isVisible("#legacy-frame")));
  await page.goto(`${base}?legacy=1`);
  check("?legacy=1 opens legacy mode", await page.isVisible("#legacy-frame"));
  await page.goto(`${base}?legacy=0`);

  // ---- phone width and reduced motion
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${base}?weather=rain`);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  check("fits a 390px phone screen", !overflow);
  await page.emulateMedia({ reducedMotion: "reduce" });
  check("reduced motion stops the rain animation", await page.evaluate(() => getComputedStyle(document.querySelector(".fx-a")).animationName === "none"));

  check("no script errors during the run", errors.length === 0, errors.join(" | "));
  await browser.close();
  server.close();
  const failed = results.filter(r => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
