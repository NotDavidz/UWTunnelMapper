// Drive the legacy app (legacy/index.html) in Chromium and check pathfinding behaviour end to end.
// Usage: node test/uitest.js <legacy dir>   (needs Playwright)
const { chromium } = require('playwright'), fs = require('fs'), path = require('path');
const repo = path.resolve(process.argv[2] || path.join(__dirname, '..', '..', '..', 'legacy'));
// serve d3 locally if installed (npm install), otherwise the page loads it from its CDN
let d3src = null; try { d3src = fs.readFileSync(path.join(__dirname, '..', 'node_modules', 'd3', 'dist', 'd3.min.js'), 'utf8'); } catch {}
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);

(async () => {
  const b = await chromium.launch().catch(() => chromium.launch({ channel: 'msedge' })).catch(() => chromium.launch({ channel: 'chrome' }));
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  if (d3src) await p.route('**/d3.v7.min.js', r => r.fulfill({ body: d3src, contentType: 'application/javascript' }));
  let consoleLines = 0; p.on('console', () => consoleLines++);
  const alerts = []; p.on('dialog', async d => { alerts.push(d.message()); await d.dismiss(); });
  await p.goto('file://' + path.join(repo, 'index.html')); await p.waitForTimeout(800);
  const active = () => p.$$eval('.node.active', ns => ns.map(n => n.id.replace('node-', '')).sort());
  const reset = async () => { await p.keyboard.press('Escape'); await p.waitForTimeout(100); alerts.length = 0; };

  // 1. typing a valid code without leaving the field: is Find Path usable?
  await p.click('#start_txtfield'); await p.keyboard.type('exp'); await p.click('#end_txtfield'); await p.keyboard.type('hh');
  check('Find Path enables while typing (before leaving the box)', !(await p.$eval('#calculate', e => e.disabled)), 'button stays disabled until the field loses focus (onchange)');
  await reset();

  // 2. Enter with empty boxes
  await p.click('body'); await p.keyboard.press('Enter'); await p.waitForTimeout(100);
  check('Enter on empty fields does nothing harmful', alerts.length === 0, alerts.length ? `pops alert "${alerts[0]}"` : "");
  await reset();

  // 3. a normal query, lower-case input
  await p.fill('#start_txtfield', 'exp'); await p.fill('#end_txtfield', 'hh'); await p.dispatchEvent('#end_txtfield', 'change');
  await p.click('#calculate'); await p.waitForTimeout(200);
  const r3 = await active(), msg3 = await p.$eval('#output', e => e.textContent.trim());
  check('EXP → HH highlights a route', r3.length > 2, r3.join(' '));
  check('EXP → HH warns that it goes outside', /Outdoor/i.test(msg3), msg3);
  await reset();

  // 4. clicking buildings fills Start, then Destination, then replaces Destination
  for (const id of ['MC', 'DC', 'E5']) await p.click(`#node-${id} circle`, { force: true });
  const s4 = await p.$eval('#start_txtfield', e => e.value), e4 = await p.$eval('#end_txtfield', e => e.value);
  check('Map clicks fill Start/Destination', s4 === 'MC' && e4 === 'E5', `start=${s4} end=${e4}`);
  await p.click('#calculate'); await p.waitForTimeout(200);
  check('MC → E5 route is all indoor', !(await p.$eval('#output', e => e.textContent)).trim(), (await active()).join(' '));
  await reset();

  // 5. destination is a closed building
  await p.fill('#start_txtfield', 'MC'); await p.fill('#end_txtfield', 'M4'); await p.dispatchEvent('#end_txtfield', 'change');
  const enabled5 = !(await p.$eval('#calculate', e => e.disabled));
  await p.click('#calculate', { force: true }); await p.waitForTimeout(200);
  check('Closed destination (M4) gives a clear message', alerts.some(a => /closed/i.test(a)), `button ${enabled5 ? 'enabled' : 'disabled'}; alert: "${alerts[0] || 'none'}"`);
  await reset();

  // 6. an unknown building code
  await p.fill('#start_txtfield', 'XYZ'); await p.dispatchEvent('#start_txtfield', 'change');
  const icon6 = await p.$eval('#start_prompt_icon', e => e.textContent);
  check('Unknown code is flagged', icon6.includes('❌'), `icon "${icon6}"`);
  await reset();

  // 7. 'o' toggles outdoor paths; QNC → ESC is a tie the app breaks by list order
  await p.click('body'); await p.keyboard.press('o');
  const outOn = await p.$eval('#outside_btn', e => e.textContent.trim());
  check('"o" key toggles outdoor paths', /On/.test(outOn), outOn);
  await reset();
  await p.fill('#start_txtfield', 'QNC'); await p.fill('#end_txtfield', 'ESC'); await p.dispatchEvent('#end_txtfield', 'change');
  await p.click('#calculate'); await p.waitForTimeout(200);
  const r7 = await active();
  check('QNC → ESC takes the shorter way (via B2, B1)', r7.includes('B1') && !r7.includes('MC'), `highlighted: ${r7.join(' ')}`);

  // 8. console noise
  consoleLines = 0; await p.fill('#start_txtfield', 'DC'); await p.dispatchEvent('#start_txtfield', 'change');
  check('Validation does not spam the console', consoleLines < 5, `${consoleLines} console lines for one validation`);

  // 9. phone width
  await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(200);
  const over = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth || [...document.querySelectorAll('#field_prompt_parent *')].some(e => e.getBoundingClientRect().right > window.innerWidth + 1));
  check('Controls fit on a 390px phone screen', !over, over ? 'panel runs off the right edge' : '');

  console.log(results.join('\n'));
  await b.close();
})();
