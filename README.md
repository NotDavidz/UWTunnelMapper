# UWTunnelMapper
UWTunnelMapper - A Pathfinder For the Uwaterloo Tunnel-Bridge System

 [Demo Video](https://youtu.be/a2LNMVGKQnQ)

## What it does

- **Real campus map.** Buildings, roads, footpaths and the ION line from OpenStreetMap. Drag to pan, scroll or pinch to zoom.
- **Routes that follow real paths.** Tunnels and bridges join buildings directly. Outdoor sections follow the actual footpaths between building entrances, not straight lines.
- **Weather-aware routing.** Routes use Dijkstra's algorithm over real distances. Outdoor sections cost a little more even in clear or cloudy weather (1.05×), and more in bad weather (rain 1.8×, snow 2.2×, thunderstorm 3.5×, extreme heat 1.6×, extreme cold 2×, and 1.2× more at night), so routes move indoors when it's nasty out. Tunnels and bridges are rarely at ground level, so each time a route leaves the tunnel network or comes back in, it costs an extra 15 m (stairs and doors). Routes pay that once per trip outside. Walking on past a building between two outdoor walks costs 25 m, so a route never detours through a building's centre for no reason. Tunnel distances are counted as 1.2× the straight line between building centres, since real corridors wind and change floors. Live weather comes from [Open-Meteo](https://open-meteo.com/). You can also pick a route preference: *Weather-aware*, *Stay inside* or *Shortest*.
- **Class schedule planning.** Paste your Quest class schedule, or upload it as a `.txt` or `.ics` file. The app then shows:
  - **Class to class:** the walk between each pair of back-to-back classes, with a warning when the walk is longer than the break.
  - **Connect all buildings:** the minimum spanning tree of the day's buildings, which is the smallest set of walks that links them all.

  The parser follows the approach used by [UW Flow](https://github.com/UWFlow/uwflow) (MIT). Your schedule stays in your browser.
- **Weather and time-of-day look.** The map shows subtle rain, snow, thunderstorm, extreme heat, extreme cold and cloudy effects, plus a night theme. They are turned off when the system asks for reduced motion.
- **Phones.** The map fills the screen, and directions and classes sit in a sheet you drag between three heights. Buildings have finger-sized tap targets. Add it to your home screen to install it: it works offline after your first visit, through a service worker.
- **Status pill (Dynamic Island style).** A small black pill shows your route ("7m"), a countdown to your next class, or the weather. Tap it for a card with details, plus actions such as *Route there* and *Leave by* times.
  - In the installed app on a Dynamic Island iPhone, the pill wraps around the island. It stays between the clock and the battery, and its card drops down below the status bar, because iOS keeps drawing the status bar on top of the page.
  - Everywhere else, the pill floats below the top bar, clear of the cutout. That covers notch iPhones, Android phones with a punch-hole or notch, and phone browsers.
  - Its position follows each phone's own top safe area, because status bars differ in height from model to model.
- **Legacy mode.** The *Legacy map* switch in the top bar brings back the original schematic map and search (`legacy/`).

## Running it

Open `index.html` in a browser, or serve the folder with any static server. No build step is needed.

Useful URL options:

| Option | Example | Effect |
|---|---|---|
| `from`, `to` | `?from=MC&to=DC` | Show a route |
| `mode` | `?mode=indoor` | `weather`, `indoor` or `shortest` |
| `weather` | `?weather=snow` | `clear`, `cloudy`, `rain`, `snow`, `thunderstorm`, `heat`, `cold` (overrides live weather) |
| `time` | `?time=night` | `day` or `night` |
| `legacy` | `?legacy=1` | Open in legacy mode |
| `tab` | `?tab=schedule` | Open the class schedule tab |
| `island` | `?island=1` | Simulate the installed app on a Dynamic Island iPhone (`0` turns the pill off) |
| `standalone`, `safetop` | `?standalone=1&safetop=47` | Simulate the installed app with a given top safe area, e.g. 47 for a notch iPhone or 62 for an iPhone 16 Pro |

## Tests

```sh
npm install
npm test          # routing, weather, schedule parsing, outdoor path data (Node's built-in test runner)
npm run test:ui     # drives index.html in a browser: every weather state, routes, schedule, legacy mode
npm run test:phone  # iPhone 15 Pro emulation: bottom sheet, status pill, offline app, plus notch, punch-hole, other
                    # status bar heights and landscape (add --shots <dir> to save screenshots)
```

The UI test uses Playwright's Chromium if it is installed, and otherwise falls back to Edge or Chrome. It stubs the weather service, so it needs no network.

## Layout

| Path | What it is |
|---|---|
| `index.html`, `app/` | The app. `network.js` (tunnels and closures), `routing.js` (Dijkstra and spanning tree), `weather.js`, `schedule.js`, `map.js`, `app.js` |
| `app/campus-data.js` | Generated map data. Rebuild it with `npm run build:map` (see `tools/campus-map/README.md`) |
| `manifest.webmanifest`, `sw.js`, `icons/` | Installable app: manifest, offline service worker and icons (`npm run icons` redraws the icons) |
| `legacy/` | The original app, unchanged |
| `tools/campus-map/` | Builds the map data from OpenStreetMap |
| `test/` | Tests |

Map data © OpenStreetMap contributors, [ODbL](https://opendatacommons.org/licenses/odbl/).
