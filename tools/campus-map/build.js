// Build the campus map from OpenStreetMap data.
//   node build.js            -> data/*.json, campus-map.html (and campus-map.png if Playwright is installed)
// Run ./fetch-osm.sh first to download data/campus.osm.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const dir = __dirname, data = f => path.join(dir, 'data', f), src = f => path.join(dir, 'src', f);
const run = (script, ...args) => execFileSync('node', [src(script), ...args], { stdio: 'inherit' });

if (!fs.existsSync(data('campus.osm'))) { console.error('data/campus.osm is missing; run ./fetch-osm.sh first'); process.exit(1); }
run('osm2json.js', data('campus.osm'), data('campus.json'));                         // raw OSM XML -> JSON with way geometry
run('extract.js', data('campus.json'), data('geo.json'));                            // match the app's building codes
run('realdata.js', data('campus.json'), data('geo.json'), data('campus-map.json'));  // roads, paths, transit, tunnels

const html = fs.readFileSync(path.join(dir, 'map-template.html'), 'utf8')
  .replace('/*DATA*/null', fs.readFileSync(data('campus-map.json'), 'utf8'));
fs.writeFileSync(path.join(dir, 'campus-map.html'), html);
console.log('wrote campus-map.html');

let chromium; try { ({ chromium } = require('playwright')); } catch { console.log('playwright not installed; skipping campus-map.png'); process.exit(0); }
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1800, height: 1600 } });
  await p.goto('file://' + path.join(dir, 'campus-map.html'));
  await (await p.$('#map')).screenshot({ path: path.join(dir, 'campus-map.png') });
  await b.close();
  console.log('wrote campus-map.png');
})();
