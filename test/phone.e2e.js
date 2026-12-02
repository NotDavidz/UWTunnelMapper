// Phone checks: iPhone-sized viewport with touch, the bottom sheet, the status pill, and the installable-app files.
// Usage: npm run test:phone            (add --shots <dir> to save screenshots for a look)
const http = require("http"), fs = require("fs"), path = require("path");
const { chromium, devices } = require("playwright");
const root = path.join(__dirname, "..");
const shotsDir = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : null;

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };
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
  const iphone = devices["iPhone 15 Pro"];
  const ctx = await browser.newContext({ ...iphone, defaultBrowserType: undefined });
  await ctx.route("https://api.open-meteo.com/**", r => r.fulfill({ contentType: "application/json",
    body: JSON.stringify({ current: { temperature_2m: 3, apparent_temperature: 0, weather_code: 2, is_day: 1 } }) }));
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  const shot = async name => { if (shotsDir) await page.screenshot({ path: path.join(shotsDir, `phone-${name}.png`) }); };
  const settle = () => page.waitForTimeout(700);
  const box = sel => page.$eval(sel, e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, b: r.bottom, r: r.right }; });
  const vw = iphone.viewport.width, vh = iphone.viewport.height;

  // ---- phone browser (not installed): floating pill, sheet at the bottom
  await page.goto(`${base}?weather=clear&time=day`);
  await settle();
  check("no horizontal scrolling", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  check("pill floats over the map in a phone browser", (await page.evaluate(() => document.documentElement.dataset.island)) === "float" && await page.isVisible("#island"));
  const sheet = await box("#panel");
  check("panel is a sheet at the bottom of the screen", Math.abs(sheet.b - vh) < 2 && sheet.h < vh * 0.4, JSON.stringify(sheet));
  check("map fills the screen behind the sheet", (await box(".map-wrap")).b >= sheet.y);
  const small = await page.$$eval("button:not([hidden]), .chip, .map-controls button", els => els.filter(e => e.offsetParent && e.getBoundingClientRect().height > 0 && e.getBoundingClientRect().height < 32).map(e => e.id || e.className));
  check("buttons are big enough to tap", small.length === 0, small.join(", "));
  const fontSizes = await page.$$eval('input:not([type="radio"]):not([type="file"]):not([type="checkbox"]), textarea, select', els => els.map(e => parseFloat(getComputedStyle(e).fontSize)));
  check("inputs are at least 16px so iOS does not zoom in", fontSizes.every(s => s >= 16), fontSizes.join(","));
  await shot("1-browser");

  // tap two buildings (touch), the sheet rises and shows the result
  await page.tap('.node[data-code="RCH"] .hit', { force: true });
  await page.tap('.node[data-code="MC"] .hit', { force: true });
  await settle();
  check("tapping buildings finds a route", !!(await page.$(".route-card")));
  check("sheet rises to half height for the result", (await page.$eval("#panel", e => e.dataset.sheet)) === "half");
  const card = await box(".route-card"), sheet2 = await box("#panel");
  check("route result is scrolled into view", card.y < sheet2.b - 40, `card at ${card.y}, sheet bottom ${sheet2.b}`);
  check("the pill announces the route", !!(await page.$("#isl-lead svg")) && /^[0-9]+m$/.test((await page.textContent("#isl-trail")).trim()));
  check("compact pill text is not clipped", await page.$$eval("#isl-lead, #isl-trail", els => els.every(e => e.scrollWidth <= e.clientWidth + 1)));
  const legs = await page.$$eval(".route-leg", ps => ps.map(p => p.getBoundingClientRect()));
  const top = Math.min(...legs.map(r => r.top)), bottom = Math.max(...legs.map(r => r.bottom));
  check("route is drawn above the sheet, not under it", bottom <= (await box("#panel")).y + 4 && top >= 0, `route ${top}-${bottom}, sheet at ${(await box("#panel")).y}`);
  await shot("2-route");

  // drag the sheet up to full, then flick it back down
  const g = await box("#sheet-grab");
  await page.mouse.move(g.x + g.w / 2, g.y + g.h / 2);
  await page.mouse.down();
  await page.mouse.move(g.x + g.w / 2, 120, { steps: 8 });
  await page.mouse.up();
  await settle();
  check("dragging the handle up opens the sheet fully", (await page.$eval("#panel", e => e.dataset.sheet)) === "full");
  await page.click("#sheet-grab");
  await settle();
  check("tapping the handle when full drops it to peek", (await page.$eval("#panel", e => e.dataset.sheet)) === "peek");
  await page.tap("#start");
  await settle();
  check("typing opens the sheet fully, above the keyboard", (await page.$eval("#panel", e => e.dataset.sheet)) === "full");
  await page.evaluate(() => document.activeElement.blur());

  // ---- installed app on a Dynamic Island iPhone (simulated with ?island=1)
  await page.goto(`${base}?weather=snow&time=night&island=1&from=RCH&to=MC`);
  await page.waitForTimeout(3300);                    // let the arrival announcement finish
  check("island mode is on", (await page.evaluate(() => document.documentElement.dataset.island)) === "island");
  const pill = await box("#island");
  check("compact pill sits over the hardware island (top 11 px, 37 px tall)", Math.abs(pill.y - 11) < 1 && Math.abs(pill.h - 37) < 1, JSON.stringify(pill));
  check("pill is centred", Math.abs(pill.x + pill.w / 2 - vw / 2) < 1, JSON.stringify(pill));
  // iOS keeps drawing the clock (about x 24-92) and signal/Wi-Fi/battery (from about x 291) level with the island
  check("pill stays between the clock and the status icons", pill.x >= 98 && pill.r <= 294, JSON.stringify(pill));
  check("compact pill text is not clipped next to the camera", await page.$$eval("#isl-lead, #isl-trail", els => els.every(e => e.scrollWidth <= e.clientWidth + 1)));
  check("status bar strip stays dark so the white clock is readable", await page.$eval(".topbar", e => {
    const s = getComputedStyle(e, "::before"), [r, g, b] = s.backgroundColor.match(/[0-9]+/g).map(Number);
    return parseFloat(s.height) >= 59 && r + g + b < 120;
  }));
  check("content flanks the camera, never under it", await page.evaluate(() => {
    const gap = document.querySelector(".isl-gap").getBoundingClientRect(), mid = innerWidth / 2;
    return gap.width === 126 && Math.abs(gap.left + 63 - mid) < 1;
  }));
  check("topbar clears the status bar", (await box(".topbar")).y === 0 && (await page.$eval(".topbar", e => parseFloat(getComputedStyle(e).paddingTop))) >= 59);
  await shot("3-island");
  await page.tap("#island-pill");
  await settle();
  const drop = await box("#island-body"), still = await box("#island-pill");
  check("tapping the pill drops a card down from it", drop.w > 360 && drop.h > 150, JSON.stringify(drop));
  check("the card starts below the status bar, not over the clock and battery", drop.y >= 50, JSON.stringify(drop));
  check("the pill itself stays the same size over the camera", Math.abs(still.w - pill.w) < 1 && Math.abs(still.h - 37) < 1, JSON.stringify(still));
  check("expanded card shows the route details", /RCH → MC/.test(await page.textContent("#island-body")) && /All indoors|all indoors/.test(await page.textContent("#island-body")));
  await shot("4-island-expanded");
  await page.touchscreen.tap(20, drop.b + 16);                  // just below the card, on the map
  await settle();
  check("tapping elsewhere collapses it", !(await page.isVisible("#island-body")));
  await page.click("#island-pill"); await settle();
  await page.click('#island-body .isl-btn:has-text("End")');
  await settle();
  check("End in the card clears the route", !(await page.$(".route-card")));
  check("idle pill shows the weather", (await page.$eval("#island", e => e.dataset.kind)) === "idle");

  // next class from a saved schedule (clock fixed to a Wednesday at 11:25)
  await page.evaluate(() => localStorage.setItem("uwtm-schedule", window.UW_SAMPLE_SCHEDULE));
  await page.clock.setFixedTime(new Date(2026, 0, 7, 11, 25));
  await page.reload();
  await settle();
  check("pill counts down to the next class", (await page.$eval("#island", e => e.dataset.kind)) === "class" && /^5m$/.test((await page.textContent("#isl-trail")).trim()) && /E7/.test(await page.textContent("#island-body")),
    await page.textContent("#island-pill"));
  await page.tap("#island-pill"); await settle();
  check("class card says when to leave", /MATH 239/.test(await page.textContent("#island-body")) && /leave by/i.test(await page.textContent("#island-body")), await page.textContent("#island-body"));
  await shot("5-class");
  await page.click('#island-body .isl-btn:has-text("Route there")');
  await settle();
  check("Route there plans the walk from the last class", (await page.inputValue("#start")) === "MC" && (await page.inputValue("#end")) === "E7" && !!(await page.$(".route-card")));
  await page.evaluate(() => localStorage.clear());

  // ---- other phones: different status bar heights, notches, punch-holes, landscape
  // (safe areas are simulated with ?safetop= and ?standalone=; nothing should overlap the system status bar)
  const SCENARIOS = [
    { name: "notch iPhone 13, installed", vp: [390, 664], q: "standalone=1&safetop=47", mode: "float", top: 47 },
    { name: "iPhone 16 Pro, installed", vp: [402, 712], q: "standalone=1&safetop=62", mode: "island", top: 62 },
    { name: "iPhone 15 Pro Max, installed", vp: [430, 739], q: "standalone=1&safetop=59", mode: "island", top: 59 },
    { name: "Android phone in Chrome", vp: [412, 839], q: "", mode: "float", top: 0, mobileUA: true },
    { name: "Android phone, installed (status bar outside the page)", vp: [412, 839], q: "standalone=1&safetop=0", mode: "float", top: 0, mobileUA: true },
    { name: "iPhone in landscape", vp: [852, 393], q: "standalone=1&safetop=0", mode: "off", top: 0 }
  ];
  for (const s of SCENARIOS) {
    const c2 = await browser.newContext({ viewport: { width: s.vp[0], height: s.vp[1] }, hasTouch: true, isMobile: s.vp[0] < 820,
      userAgent: s.mobileUA ? devices["Pixel 7"].userAgent : iphone.userAgent, deviceScaleFactor: 2 });
    await c2.route("https://api.open-meteo.com/**", r => r.abort());
    const p2 = await c2.newPage();
    await p2.goto(`${base}?weather=rain&time=day&from=RCH&to=MC&${s.q}`);
    await p2.waitForTimeout(3300);
    const r2 = await p2.evaluate(() => {
      const rect = sel => { const e = document.querySelector(sel); const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, b: r.bottom, r: r.right, shown: !!e.offsetParent || getComputedStyle(e).position === "fixed" && !e.hidden }; };
      return { mode: document.documentElement.dataset.island, overflow: document.documentElement.scrollWidth > innerWidth + 1,
        pill: rect("#island"), topbar: rect(".topbar"), brand: rect(".brand"), hidden: document.querySelector("#island").hidden };
    });
    const tag = s.name + ": ";
    check(tag + `uses ${s.mode} mode`, r2.mode === s.mode, r2.mode);
    check(tag + "no sideways scrolling", !r2.overflow);
    check(tag + "top bar content sits below the status bar", r2.brand.y >= s.top, JSON.stringify(r2.brand));
    if (s.mode === "island") {
      check(tag + "pill sits on the camera, 48 px above the safe-area edge", Math.abs(r2.pill.y - (s.top - 48)) < 1, JSON.stringify(r2.pill));
      check(tag + "pill fits between the clock and status icons", r2.pill.w <= 192.5 && Math.abs(r2.pill.x + r2.pill.w / 2 - s.vp[0] / 2) < 1);
      await p2.tap("#island-pill"); await p2.waitForTimeout(700);
      const card2 = await p2.$eval("#island-body", e => e.getBoundingClientRect().top);
      check(tag + "expanded card stays below the status bar", card2 >= s.top - 8, String(card2));
    } else if (s.mode === "float") {
      check(tag + "pill floats below the top bar, clear of any notch or punch-hole", !r2.hidden && r2.pill.y >= r2.topbar.b, JSON.stringify(r2.pill));
    } else {
      check(tag + "pill is off and the side panel layout is used", r2.hidden && (await p2.$eval("#panel", e => getComputedStyle(e).position)) !== "absolute");
    }
    await c2.close();
  }

  // ---- installable app files
  const manifest = await (await page.request.get(base + "manifest.webmanifest")).json();
  check("manifest has name, standalone display and icons", manifest.display === "standalone" && manifest.icons.some(i => i.sizes === "512x512"));
  for (const i of manifest.icons) check(`icon ${i.src} exists`, (await page.request.get(base + i.src)).ok());
  check("apple touch icon exists", (await page.request.get(base + "icons/apple-touch-icon.png")).ok());
  check("iOS home-screen meta tags", await page.evaluate(() => !!document.querySelector('meta[name="apple-mobile-web-app-capable"]') && /viewport-fit=cover/.test(document.querySelector('meta[name="viewport"]').content)));
  await page.goto(base);
  const sw = await page.evaluate(async () => { const r = await navigator.serviceWorker.ready; return !!r.active; });
  check("service worker installs", sw);
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForSelector(".node");
  check("app opens offline after the first visit", (await page.$$(".node")).length > 30);
  await ctx.setOffline(false);

  check("no script errors", errors.length === 0, errors.join(" | "));
  await browser.close();
  server.close();
  const failed = results.filter(r => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
