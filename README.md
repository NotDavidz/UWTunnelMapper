# UWTunnelMapper
UWTunnelMapper - A Pathfinder For the Uwaterloo Tunnel-Bridge System

 [Demo Video](https://youtu.be/a2LNMVGKQnQ)

## What it does

- **Real campus map.** Buildings, roads, footpaths, the ION line and the bus stops, from OpenStreetMap. Drag to pan, scroll or pinch to zoom. When the map first loads, the network grows outward from the middle of campus, and the map underneath fades in as it finishes.
- **Simple to start.** Only the *From* and *To* fields sit on the map, with *Swap*, *Clear*, and a slider you drag (or tap) between three route preferences: *Stay inside*, *Weather-aware* and *Shortest*. Type a building or stop code, or tap two on the map, and the route appears.
- **Status bar at the bottom.** It's always on screen and says what to do next:
  - with a route, just the next thing to do, for example "MC → QNC bridge" with "3rd floor → 2nd floor" underneath, or "Walk outside: RCH → MC" with "305 m";
  - with a saved class schedule, how long until your next class and when to leave;
  - otherwise, how to get started.

  Tap it, or its chevron, and it extends upward to show the full path. On a computer it opens by itself when a route is found.
- **Where am I.** The location button shows your position on the map, using the phone's GPS. With a route, the status bar then tells you the next step as you walk, for example "Tunnel to B2, 40 m to B2, 3 min to B1". It tells you when you've arrived, and offers to reroute when you go off the route. Without a route, it says which building you're in or near and offers *Start here*. Your location stays in the browser: it's not stored or sent anywhere. GPS is only a rough guide indoors, so the bar shows its accuracy.
- **Buildings and stops.** All the tunnel-system buildings, plus Village 1 (no tunnels) and Claudette Millar Hall (CMH), whose link to the new residence is not open yet. You can also route to and from transit stops:

  | Code | Stop |
  |---|---|
  | `ION` | ION University of Waterloo station |
  | `UWS` | University of Waterloo Station (GO and GRT) |
  | `LWP` | Laurier-Waterloo Park |
  | `GRT-…` | The GRT stops around Ring Road, University Ave and Columbia |

- **Routes that follow real paths.** Tunnels and bridges join buildings directly. Outdoor sections follow the actual footpaths between building entrances, not straight lines.
- **Weather-aware routing.** Routes use Dijkstra's algorithm. Outdoor walking counts for more in bad weather, so routes move indoors when it's nasty out. Live weather comes from [Open-Meteo](https://open-meteo.com/). Pick a route preference with the slider under the fields. All the numbers live in [`app/weights.js`](app/weights.js), so they're easy to adjust:

  | Setting | Value |
  |---|---|
  | Outdoor walking: clear or cloudy | 1.05× |
  | Outdoor walking: rain | 1.8× |
  | Outdoor walking: snow | 2.2× |
  | Outdoor walking: thunderstorm | 3.5× |
  | Outdoor walking: extreme heat | 1.6× |
  | Outdoor walking: extreme cold | 2× |
  | At night | another 1.2× on top |
  | Going out of the tunnel network, or back in | 15 m each way |
  | Walking past a building between two outdoor walks | 25 m |
  | Tunnel distances (corridors wind) | 1.2× the straight line |
  | Changing floor inside a building | 15 m per floor |

- **Bridge and tunnel floors.** [`app/network.js`](app/network.js) records which floor a bridge or tunnel meets each building on, when it's known:
  - MC's 3rd floor to QNC's 2nd floor (a level bridge);
  - TC's basement to SCH's basement.

  A bridge between different floor numbers is still level. Stairs are only counted when a route arrives in a building on one floor and leaves it on another. Doors are on floor 1. The floors aren't drawn on the map: the path and the status bar name them when they matter.
- **Class schedule planning.** Paste your Quest class schedule, or upload it as a `.txt` or `.ics` file. The app then shows:
  - **Class to class:** the walk between each pair of back-to-back classes, with a warning when the walk is longer than the break.
  - **Connect all buildings:** the minimum spanning tree of the day's buildings, which is the smallest set of walks that links them all.

  The parser follows the approach used by [UW Flow](https://github.com/UWFlow/uwflow) (MIT). Your schedule stays in your browser.
- **Weather and time-of-day look.** The map shows subtle rain, snow, thunderstorm, extreme heat, extreme cold and cloudy effects, plus a night theme. These and the boot animation are turned off when the system asks for reduced motion.
- **Phones.**
  - The map fills the screen and the status bar sits along the bottom. Nothing pops up when you pick a route: tap the status bar to extend it with the full path. *My classes* opens as a sheet; tap or drag its handle to resize or close it.
  - Taps with a slightly wobbling finger still count as taps on Android and iPhone.
  - Add it to your home screen to install it. It works offline after your first visit.
- **Legacy mode.** The *Legacy* switch in the top bar brings back the original schematic map and search (`legacy/`).

## Running it

Open `index.html` in a browser, or serve the folder with any static server. No build step is needed. Showing your location needs the page to be served over https (or from localhost).

Useful URL options:

| Option | Example | Effect |
|---|---|---|
| `from`, `to` | `?from=MC&to=ION` | Show a route |
| `mode` | `?mode=indoor` | `weather`, `indoor` or `shortest` |
| `weather` | `?weather=snow` | `clear`, `cloudy`, `rain`, `snow`, `thunderstorm`, `heat`, `cold` (overrides live weather) |
| `time` | `?time=night` | `day` or `night` |
| `legacy` | `?legacy=1` | Open in legacy mode |
| `tab` | `?tab=schedule` | Open with the class schedule showing |
| `noanim` | `?noanim=1` | Skip the boot-up animation |

## Tests

```sh
npm install
npm test            # routing, floors, stops, location, weather, schedule parsing, outdoor path data
npm run test:ui     # drives index.html in a browser: layout, boot animation, routes, stops, simulated GPS, schedule, legacy mode
npm run test:phone  # iPhone and Android emulation: status bar, sheet, wobbly finger taps, notch and landscape layouts,
                    # offline app (add --shots <dir> to save screenshots)
```

The browser tests use Playwright's Chromium if it is installed, and otherwise fall back to Edge or Chrome. They stub the weather service and simulate GPS, so they need no network.

## Layout

| Path | What it is |
|---|---|
| `index.html`, `app/` | The app. `network.js` (tunnels, closures, floors), `weights.js` (every routing cost), `routing.js` (Dijkstra and spanning tree), `locate.js` (GPS and next-step guidance), `weather.js`, `schedule.js`, `map.js`, `app.js` |
| `app/campus-data.js` | Generated map data. Rebuild it with `npm run build:map` (see `tools/campus-map/README.md`) |
| `manifest.webmanifest`, `sw.js`, `icons/` | Installable app: manifest, offline service worker and icons (`npm run icons` redraws the icons) |
| `legacy/` | The original app, unchanged |
| `tools/campus-map/` | Builds the map data from OpenStreetMap |
| `test/` | Tests |

Map data © OpenStreetMap contributors, [ODbL](https://opendatacommons.org/licenses/odbl/).
