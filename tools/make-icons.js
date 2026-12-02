// Render the app icons (PNG) from an inline SVG design.   node tools/make-icons.js
// Writes icons/icon-192.png, icon-512.png, icon-maskable-512.png and apple-touch-icon.png (180).
const path = require("path"), fs = require("fs");
const { chromium } = require("playwright");
const out = path.join(__dirname, "..", "icons");
fs.mkdirSync(out, { recursive: true });

// A tunnel arch on UW gold, with a route line running through it.
// `pad` shrinks the artwork for maskable icons (Android crops to a circle; keep it in the middle 80%).
const svg = (size, pad, rounded) => `
<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">
  <rect width="100" height="100" rx="${rounded ? 22 : 0}" fill="#e4b429"/>
  <g transform="translate(${pad} ${pad}) scale(${(100 - 2 * pad) / 100})">
    <path d="M18 80 V48 a32 32 0 0 1 64 0 V80 Z" fill="#1d1d1d"/>
    <path d="M30 80 V50 a20 20 0 0 1 40 0 V80 Z" fill="#e4b429"/>
    <path d="M50 92 V58" stroke="#1d1d1d" stroke-width="7" stroke-linecap="round" stroke-dasharray="1 11"/>
    <circle cx="50" cy="44" r="6" fill="#1d1d1d"/>
  </g>
</svg>`;

(async () => {
  const browser = await chromium.launch().catch(() => chromium.launch({ channel: "msedge" })).catch(() => chromium.launch({ channel: "chrome" }));
  const page = await browser.newPage();
  const jobs = [["icon-192.png", 192, 0, true], ["icon-512.png", 512, 0, true], ["icon-maskable-512.png", 512, 12, false], ["apple-touch-icon.png", 180, 0, false]];
  for (const [name, size, pad, rounded] of jobs) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<html><body style="margin:0;background:transparent">${svg(size, pad, rounded)}</body></html>`);
    await (await page.$("svg")).screenshot({ path: path.join(out, name), omitBackground: true });
    console.log("wrote icons/" + name);
  }
  fs.writeFileSync(path.join(out, "icon.svg"), svg(100, 0, true).trim() + "\n");
  console.log("wrote icons/icon.svg");
  await browser.close();
})();
