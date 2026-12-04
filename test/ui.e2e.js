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

  // ---- a clean start: just the From / To fields over the map, and the status bar
  await page.goto(`${base}?weather=clear&time=day`);
  check("no panel or path until there is something to show", (await page.$eval("#panel", e => e.dataset.open)) === "false" && (await page.$eval("#statusbar", e => e.dataset.expanded)) !== "true" && !(await page.isVisible(".route-card")), await page.evaluate(() => JSON.stringify({ panel: document.querySelector("#panel").dataset.open, exp: document.querySelector("#statusbar").dataset.expanded, card: !!document.querySelector(".route-card"), legs: document.querySelectorAll(".route-leg").length, start: document.querySelector("#start").value })));
  check("Clear and the three-stop preference slider sit with the fields", await page.isVisible("#clear-both") && await page.isVisible(".mode-slider") && (await page.$eval("#mode-slider", e => e.value)) === "1");
  check("search fields are on the map", await page.isVisible("#start") && await page.isVisible("#end"));
  check("status bar is on screen and says what to do", await page.isVisible("#statusbar") && /Pick two buildings/.test(await page.textContent("#sb-title")));

  // ---- boot-up: the network grows from the middle of campus
  await page.goto(`${base}?weather=clear&time=day`);
  await page.waitForTimeout(150);
  const early = await page.evaluate(() => ({ booting: document.querySelector("#map").classList.contains("booting"), grown: document.querySelectorAll(".node.grown").length, total: document.querySelectorAll(".node").length }));
  check("boot animation starts with only the middle of campus", early.booting && early.grown > 0 && early.grown < early.total / 2, JSON.stringify(early));
  await page.waitForFunction(() => document.querySelector("#map").classList.contains("booted"), null, { timeout: 6000 }).catch(() => {});
  const late = await page.evaluate(() => ({ booting: document.querySelector("#map").classList.contains("booting"), hidden: [...document.querySelectorAll(".node")].filter(n => getComputedStyle(n).opacity !== "1").length }));
  check("boot animation finishes with every building shown", !late.booting && late.hidden === 0, JSON.stringify(late));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  check("reduced motion skips the boot animation", !(await page.evaluate(() => document.querySelector("#map").classList.contains("booting"))));
  await page.emulateMedia({ reducedMotion: "no-preference" });

  // ---- directions: the route appears as soon as both fields are filled, and the full path opens out of the status bar
  await page.goto(`${base}?weather=clear&time=day&noanim=1`);
  await page.fill("#start", "rch");
  await page.fill("#end", "mc");
  await page.waitForSelector(".route-card");
  check("route appears without pressing a button", true);
  check("the full path opens out of the status bar", (await page.$eval("#statusbar", e => e.dataset.expanded)) === "true" && await page.isVisible("#statusbar .route-card"));
  const clearPill = await page.textContent(".route-card .route-facts");
  check("clear weather RCH → MC goes outside", /[0-9]+ m outside/.test(clearPill), clearPill);
  check("outdoor leg is drawn along footpaths", await page.$$eval(".route-leg.route-outdoor", ps => ps.some(p => (p.getAttribute("d").match(/L/g) || []).length > 3)));
  check("walking inside to the door is drawn as indoors", (await page.$$(".route-leg.route-inside")).length === 2);
  check("the path says when to go out and back in", /Walk outside · [0-9]+ m.*out the door, then back in/.test(await page.textContent(".route-card .steps")));
  check("status bar shows just the next step", /Walk outside: RCH → MC/.test(await page.textContent("#sb-title")), await page.textContent("#sb-title"));
  await page.evaluate(() => UWApp.setConditions({ weather: "snow" }));
  const snowPill = await page.textContent(".route-card .route-facts");
  const metres = t => { const m = t.match(/([0-9]+) m outside/); return m ? +m[1] : 0; };   // outdoor metres from the summary
  check("snow keeps RCH → MC mostly indoors", metres(snowPill) < 60 && metres(snowPill) < metres(clearPill), snowPill);
  await page.evaluate(() => UWApp.setConditions({ weather: "thunderstorm" }));
  check("a thunderstorm keeps RCH → MC fully indoors", /all indoors/.test(await page.textContent(".route-card .route-facts")));
  await page.click("#sb-expand");
  await page.waitForTimeout(400);
  check("the chevron folds the path away and keeps the route on the map", (await page.$eval("#statusbar", e => e.dataset.expanded)) !== "true" && !(await page.isVisible(".route-card")) && (await page.$$(".route-leg")).length > 0, await page.evaluate(() => JSON.stringify({ panel: document.querySelector("#panel").dataset.open, exp: document.querySelector("#statusbar").dataset.expanded, card: !!document.querySelector(".route-card"), legs: document.querySelectorAll(".route-leg").length, start: document.querySelector("#start").value })));
  await page.click("#sb-main");
  check("tapping the status bar opens the path again", (await page.$eval("#statusbar", e => e.dataset.expanded)) === "true");

  // route preference slider: three stops, by keyboard or by tapping along it
  const pill = () => page.textContent(".route-card .route-facts");
  await page.focus("#mode-slider"); await page.keyboard.press("ArrowLeft");
  check("slider left is Stay inside", (await page.evaluate(() => UWApp.state.mode)) === "indoor" && /all indoors/.test(await pill()));
  const sbox = await page.$eval(".mode-slider", e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  await page.mouse.click(sbox.x + sbox.w * 0.9, sbox.y + sbox.h / 2);
  check("tapping the right end picks Shortest", (await page.evaluate(() => UWApp.state.mode)) === "shortest" && (await page.$eval("#mode-slider", e => e.getAttribute("aria-valuetext"))) === "Shortest walk");
  await page.mouse.move(sbox.x + sbox.w * 0.9, sbox.y + sbox.h / 2); await page.mouse.down();
  await page.mouse.move(sbox.x + sbox.w * 0.5, sbox.y + sbox.h / 2, { steps: 5 }); await page.mouse.up();
  check("dragging back to the middle picks Weather-aware", (await page.evaluate(() => UWApp.state.mode)) === "weather");
  await page.goto(`${base}?weather=clear&time=day&from=CPH&to=PAC&noanim=1`);
  await page.waitForSelector(".route-card .note");
  check("note explains fewer trips outside, not \"keeps you inside\"", /goes outside twice.*goes outside once/.test(await page.textContent(".route-card .note")), await page.textContent(".route-card .note"));
  await page.goto(`${base}?weather=snow&time=day&from=RCH&to=MC&noanim=1`);
  check("route is in the URL for sharing", /from=RCH&to=MC/.test(page.url()), page.url());

  // bridges with known floors
  check("floors are not drawn on the map", (await page.$$(".floor-tag")).length === 0);
  await page.goto(`${base}?weather=snow&time=day&from=SLC&to=QNC&mode=indoor&noanim=1`);
  await page.waitForSelector(".route-card");
  const steps = await page.textContent(".route-card .steps");
  check("route over the MC-QNC bridge names its floors in the path", /3rd floor to 2nd floor/.test(steps), steps);
  await page.goto(`${base}?weather=snow&time=day&from=MC&to=QNC&mode=indoor&noanim=1`);
  await page.waitForSelector(".route-card");
  check("status bar shows the bridge and its floors", /MC → QNC bridge/.test(await page.textContent("#sb-title")) && /3rd floor → 2nd floor/.test(await page.textContent("#sb-sub")),
    (await page.textContent("#sb-title")) + " / " + (await page.textContent("#sb-sub")));
  await page.click("#clear-both");
  check("Clear empties both fields and the route", !(await page.inputValue("#start")) && !(await page.inputValue("#end")) && (await page.$$(".route-leg")).length === 0 && (await page.$eval("#statusbar", e => e.dataset.expanded)) !== "true", await page.evaluate(() => JSON.stringify({ panel: document.querySelector("#panel").dataset.open, exp: document.querySelector("#statusbar").dataset.expanded, card: !!document.querySelector(".route-card"), legs: document.querySelectorAll(".route-leg").length, start: document.querySelector("#start").value })));

  // stops are places too
  await page.goto(`${base}?weather=clear&time=day&noanim=1`);
  await page.fill("#start", "MC");
  await page.fill("#end", "ion");
  await page.waitForSelector(".route-card");
  check("you can route to a transit stop", /ION/.test(await page.textContent(".route-card .steps")) && /min/.test(await page.textContent(".route-card .big")));
  check("the stop is marked as the destination", !!(await page.$('.stop.is-end[data-code="ION"]')));
  await page.click("#sb-expand");
  await page.click(".field-clear[data-for='start']");
  await page.click("#zoom-fit"); await page.waitForTimeout(500);
  await page.click('.stop[data-code="UWS"]', { force: true });
  check("tapping a stop fills a field", (await page.inputValue("#start")) === "UWS", await page.inputValue("#start"));

  // errors in the fields
  await page.fill("#start", "XYZ");
  check("unknown place shows a message", /not a building or stop/.test(await page.textContent("#field-msg")));
  await page.fill("#start", "M4");
  check("closed building shows a message", /closed/.test(await page.textContent("#field-msg")));
  await page.click(".field-clear[data-for='start']");
  await page.click(".field-clear[data-for='end']");

  // clicking the map fills From, then To, and routes (show the whole campus first so no node sits under the controls)
  await page.click("#zoom-fit");
  await page.waitForTimeout(500);
  await page.click('.node[data-code="MC"]', { force: true });
  await page.click('.node[data-code="DC"]', { force: true });
  check("map clicks fill From and To", (await page.inputValue("#start")) === "MC" && (await page.inputValue("#end")) === "DC");
  check("map clicks find the route", !!(await page.$(".route-card")));
  await page.keyboard.press("Escape");
  check("Escape folds the path away first", (await page.$eval("#statusbar", e => e.dataset.expanded)) !== "true" && (await page.$$(".route-leg")).length > 0, await page.evaluate(() => JSON.stringify({ panel: document.querySelector("#panel").dataset.open, exp: document.querySelector("#statusbar").dataset.expanded, card: !!document.querySelector(".route-card"), legs: document.querySelectorAll(".route-leg").length, start: document.querySelector("#start").value })));
  await page.keyboard.press("Escape");
  check("then Escape clears the route", (await page.$$(".route-leg")).length === 0 && !(await page.inputValue("#start")));
  check("no alert dialogs anywhere", dialogs.length === 0, dialogs.join(" | "));

  // ---- where am I: the status bar guides you along the route (GPS is simulated)
  await ctx.grantPermissions(["geolocation"], { origin: base });
  const gps = async (xy, accuracy = 8) => {
    const ll = await page.evaluate(p => UWLocate.toLatLon(p, CAMPUS_DATA.projection), xy);
    await ctx.setGeolocation({ latitude: ll.lat, longitude: ll.lon, accuracy });
    await page.waitForTimeout(400);
  };
  await page.goto(`${base}?weather=snow&time=day&from=QNC&to=B1&noanim=1`);
  await page.waitForSelector(".route-card");
  const pos = c => page.evaluate(code => UWApp.graph.pos(code), c);
  await gps(await pos("QNC"));
  await page.click("#locate-btn");
  await page.waitForFunction(() => document.querySelector("#statusbar").dataset.kind === "step", null, { timeout: 5000 }).catch(() => {});
  check("location dot appears on the map", !!(await page.$(".me-dot")));
  check("status bar gives the next step", /QNC → B2 [(]indoors[)]/.test(await page.textContent("#sb-title")), await page.textContent("#sb-title"));
  const [qx, qy] = await pos("QNC"), [bx, by] = await pos("B2");
  await gps([qx + (bx - qx) * 0.5, qy + (by - qy) * 0.5]);
  check("halfway, it counts down the metres", /[0-9]+ m left/.test(await page.textContent("#sb-sub")), await page.textContent("#sb-sub"));
  await gps(await pos("B1"));
  check("at the end it says you've arrived", /You're at B1/.test(await page.textContent("#sb-title")), await page.textContent("#sb-title"));
  await gps([qx - 400, qy - 300]);
  check("far from the route it offers to reroute", /off the route/.test(await page.textContent("#sb-title")) && /Reroute from/.test(await page.textContent("#sb-action")),
    await page.textContent("#sb-title"));
  await page.click("#sb-action");
  await page.waitForTimeout(400);
  check("Reroute plans from where you are", (await page.inputValue("#end")) === "B1" && (await page.inputValue("#start")) !== "QNC");
  await page.click(".field-clear[data-for='end']");
  await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
  await gps(await pos("DC"));
  check("with no route it says where you are", /You're (in|near) DC/.test(await page.textContent("#sb-title")), await page.textContent("#sb-title"));
  await page.click("#sb-action");
  check("Start here fills From", (await page.inputValue("#start")) === "DC");
  await page.click("#locate-btn");
  check("the location button turns it off again", !(await page.$(".me-dot")) && (await page.$eval("#locate-btn", e => e.getAttribute("aria-pressed"))) === "false");
  await ctx.clearPermissions();

  // ---- schedule
  await page.goto(`${base}?weather=clear&time=day&noanim=1`);
  await page.click("#classes-btn");
  check("My classes opens the panel", (await page.$eval("#panel", e => e.dataset.open)) === "true" && await page.isVisible("#schedule-sample"));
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
  await page.click("#classes-btn");
  await page.fill("#schedule-text", await page.evaluate(() => window.UW_SAMPLE_SCHEDULE));
  await page.click("#schedule-read");
  await page.reload();
  check("schedule is remembered in this browser", /Winter 2026/.test(await page.textContent("#schedule-result")));
  await page.click("#classes-btn");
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
