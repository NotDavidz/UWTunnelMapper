// Phone checks: iPhone and Android sized screens with touch, the bottom status bar, the details sheet,
// finger taps that wobble, and the installable-app files.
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
  const errors = [];
  const open = async (device, url) => {
    const ctx = await browser.newContext({ ...device });
    await ctx.route("https://api.open-meteo.com/**", r => r.fulfill({ contentType: "application/json",
      body: JSON.stringify({ current: { temperature_2m: 3, apparent_temperature: 0, weather_code: 2, is_day: 1 } }) }));
    const page = await ctx.newPage();
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await page.goto(base + url);
    await page.waitForTimeout(600);
    return { ctx, page };
  };
  const box = (page, sel) => page.$eval(sel, e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, b: r.bottom, r: r.right }; });
  const sheet = page => page.$eval("#panel", e => e.dataset.open === "true" ? (e.dataset.sheet || "half") : "closed");

  // a finger tap as Android delivers it: down, a few pixels of wobble, up (sent as raw touch events)
  async function wobblyTap(page, x, y) {
    const cdp = await page.context().newCDPSession(page);
    const pt = (dx, dy) => [{ x: x + dx, y: y + dy, id: 1, radiusX: 8, radiusY: 8, force: 1 }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pt(0, 0) });
    for (const [dx, dy] of [[2, 1], [4, 3], [5, 4], [3, 6]]) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pt(dx, dy) });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(300);
  }
  const nodeCentre = (page, code) => page.$eval(`.node[data-code="${code}"] .dot`, e => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });

  for (const [label, device] of [["iPhone 15 Pro", devices["iPhone 15 Pro"]], ["Pixel 7 (Android)", devices["Pixel 7"]]]) {
    const { ctx, page } = await open(device, "?weather=clear&time=day&noanim=1");
    const vw = device.viewport.width, vh = device.viewport.height;
    const tag = label + ": ";
    check(tag + "no sideways scrolling", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    const bar = await box(page, "#statusbar");
    check(tag + "status bar sits at the bottom of the screen", Math.abs(bar.b - vh) < 2 && bar.w >= vw - 1, JSON.stringify(bar));
    check(tag + "no sheet or path until asked for", (await sheet(page)) === "closed" && !(await page.isVisible(".route-card")));
    const small = await page.$$eval("button, .chip, .map-controls button", els => els.filter(e => e.offsetParent && getComputedStyle(e).visibility !== "hidden" && e.getBoundingClientRect().height > 0 && e.getBoundingClientRect().height < 32).map(e => e.id || e.className));
    check(tag + "buttons are big enough to tap", small.length === 0, small.join(", "));
    const fonts = await page.$$eval('input:not([type="radio"]):not([type="file"]):not([type="checkbox"]):not([type="range"]), textarea, select', els => els.map(e => parseFloat(getComputedStyle(e).fontSize)));
    check(tag + "inputs are 16px or more, so the phone does not zoom in", fonts.every(s => s >= 16), fonts.join(","));
    if (shotsDir) await page.screenshot({ path: path.join(shotsDir, `phone-${label.split(" ")[0]}-1-idle.png`) });

    // taps with a wobbling finger still pick buildings (this used to be read as a tiny pan on Android)
    await page.click("#zoom-fit"); await page.waitForTimeout(500);
    await wobblyTap(page, ...(await nodeCentre(page, "RCH")));
    await wobblyTap(page, ...(await nodeCentre(page, "MC")));
    check(tag + "wobbly finger taps pick From and To", (await page.inputValue("#start")) === "RCH" && (await page.inputValue("#end")) === "MC",
      `${await page.inputValue("#start")} / ${await page.inputValue("#end")}`);
    await page.waitForTimeout(400);
    check(tag + "the route appears without anything popping up", (await page.$$(".route-leg")).length > 0 && (await sheet(page)) === "closed");
    check(tag + "the status bar shows the next step", /RCH → MC/.test(await page.textContent("#sb-title")) && await page.isVisible("#sb-expand"), await page.textContent("#sb-title"));
    const legs = await page.$$eval(".route-leg", ps => ps.map(p => p.getBoundingClientRect()));
    const barTop = (await box(page, "#statusbar")).y, cardBottom = (await box(page, "#route-form")).b;
    check(tag + "route is drawn between the search card and the status bar",
      Math.max(...legs.map(r => r.bottom)) <= barTop + 4 && Math.min(...legs.map(r => r.top)) >= cardBottom - 4);
    if (shotsDir) await page.screenshot({ path: path.join(shotsDir, `phone-${label.split(" ")[0]}-2-route.png`) });

    // a real drag still pans the map
    const before = await page.$eval("#map", e => e.getAttribute("viewBox"));
    await page.mouse.move(vw / 2, vh / 2); await page.mouse.down(); await page.mouse.move(vw / 2 + 80, vh / 2 + 40, { steps: 6 }); await page.mouse.up();
    check(tag + "dragging pans the map", (await page.$eval("#map", e => e.getAttribute("viewBox"))) !== before);

    // the full path opens out of the status bar itself
    const expanded = () => page.$eval("#statusbar", e => e.dataset.expanded === "true");
    await page.tap("#sb-main");
    await page.waitForTimeout(450);
    check(tag + "tapping the status bar extends it with the full path", (await expanded()) && await page.isVisible("#statusbar .route-card .steps"));
    check(tag + "the extended bar stays at the bottom and on screen", Math.abs((await box(page, "#statusbar")).b - vh) < 2 && (await box(page, "#statusbar")).y > vh * 0.3);
    check(tag + "the search card steps aside while the path is open", !(await page.isVisible("#route-form")));
    if (shotsDir) await page.screenshot({ path: path.join(shotsDir, `phone-${label.split(" ")[0]}-3-path.png`) });
    await page.tap("#sb-expand"); await page.waitForTimeout(450);
    check(tag + "the chevron folds it back, keeping the route", !(await expanded()) && (await page.$$(".route-leg")).length > 0 && await page.isVisible("#route-form"));

    // My classes is a sheet you can grow, shrink and close
    await page.tap("#classes-btn"); await page.waitForTimeout(450);
    check(tag + "My classes opens a sheet above the status bar", (await sheet(page)) === "half" && (await box(page, "#panel")).b <= (await box(page, "#statusbar")).y + 2);
    await page.tap("#sheet-grab"); await page.waitForTimeout(450);
    check(tag + "tapping the handle makes it full height", (await sheet(page)) === "full");
    const g = await box(page, "#sheet-grab");
    await page.mouse.move(g.x + g.w / 2, g.y + g.h / 2); await page.mouse.down();
    await page.mouse.move(g.x + g.w / 2, g.y + 160, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(450);
    check(tag + "dragging the handle down shrinks it", (await sheet(page)) === "half");
    await page.tap("#panel-close"); await page.waitForTimeout(450);
    check(tag + "close hides the sheet and brings the route back", (await sheet(page)) === "closed" && (await page.$$(".route-leg")).length > 0);
    await ctx.close();
  }

  // ---- other phones: notches, punch-holes, landscape; nothing should be hidden behind them
  const SCENARIOS = [
    { name: "notch iPhone 13", vp: [390, 664], ua: devices["iPhone 13"].userAgent },
    { name: "iPhone 16 Pro", vp: [402, 712], ua: devices["iPhone 15 Pro"].userAgent },
    { name: "small Android", vp: [360, 640], ua: devices["Galaxy S9+"].userAgent },
    { name: "phone in landscape", vp: [852, 393], ua: devices["iPhone 15 Pro"].userAgent }
  ];
  for (const s of SCENARIOS) {
    const ctx = await browser.newContext({ viewport: { width: s.vp[0], height: s.vp[1] }, hasTouch: true, isMobile: s.vp[0] < 820, userAgent: s.ua, deviceScaleFactor: 2 });
    await ctx.route("https://api.open-meteo.com/**", r => r.abort());
    const page = await ctx.newPage();
    await page.goto(`${base}?weather=rain&time=day&from=RCH&to=MC&noanim=1`);
    await page.waitForTimeout(700);
    const r = await page.evaluate(() => {
      const rect = s => document.querySelector(s).getBoundingClientRect();
      const bar = rect("#statusbar"), card = rect("#route-form"), top = rect(".topbar");
      return { overflow: document.documentElement.scrollWidth > innerWidth + 1, bar: { top: bar.top, bottom: bar.bottom, left: bar.left, right: bar.right },
        card: { top: card.top, bottom: card.bottom }, topbar: top.bottom, w: innerWidth, h: innerHeight, legs: document.querySelectorAll(".route-leg").length };
    });
    const tag = s.name + ": ";
    check(tag + "no sideways scrolling", !r.overflow);
    check(tag + "status bar fully on screen", r.bar.bottom <= r.h + 1 && r.bar.left >= 0 && r.bar.right <= r.w + 1, JSON.stringify(r.bar));
    check(tag + "search card sits below the top bar", r.card.top >= r.topbar, JSON.stringify(r.card));
    check(tag + "route is drawn", r.legs > 0);
    await ctx.close();
  }

  // ---- installable app files
  const { ctx, page } = await open(devices["iPhone 15 Pro"], "");
  const manifest = await (await page.request.get(base + "manifest.webmanifest")).json();
  check("manifest has name, standalone display and icons", manifest.display === "standalone" && manifest.icons.some(i => i.sizes === "512x512"));
  for (const i of manifest.icons) check(`icon ${i.src} exists`, (await page.request.get(base + i.src)).ok());
  check("apple touch icon exists", (await page.request.get(base + "icons/apple-touch-icon.png")).ok());
  check("home-screen meta tags", await page.evaluate(() => !!document.querySelector('meta[name="apple-mobile-web-app-capable"]') && /viewport-fit=cover/.test(document.querySelector('meta[name="viewport"]').content)));
  const sw = await page.evaluate(async () => { const r = await navigator.serviceWorker.ready; return !!r.active; });
  check("service worker installs", sw);
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForSelector(".node");
  check("app opens offline after the first visit", (await page.$$(".node")).length > 30);
  await ctx.setOffline(false);
  await ctx.close();

  check("no script errors", errors.length === 0, errors.join(" | "));
  await browser.close();
  server.close();
  const failed = results.filter(r => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
