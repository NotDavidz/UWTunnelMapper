# Campus map (real geography)

Builds the map data the app uses (`app/campus-data.js`) from OpenStreetMap, plus a standalone map page and tests for the legacy app's pathfinding.

![Campus map](campus-map.png)

Open `campus-map.html` in a browser to see the map. Add `?route=EXP,LHI,PAC,SLC` to the URL to highlight a route.

## What's on the map

- **Buildings:** the buildings in `app/network.js` (the single list the build reads), drawn as their real outlines. Bridge strips attached to the outlines are removed.
- **Tunnels and outdoor links:** the connections, closures and outdoor links in `app/network.js`. Outdoor links follow the real footpaths between building entrances (see below).
- **Main roads:** Ring Road, University Ave W, Columbia St W and Phillip St.
- **Main paths:** the footpaths that the most shortest walking routes between buildings use.
- **Transit:** the ION line and University of Waterloo station, the combined GO + GRT University of Waterloo Station, and the GRT stops on Ring Rd, University Ave and Columbia.

## Building it

```sh
npm install           # clipper-lib (outline clean-up) and d3 (UI test)
./fetch-osm.sh        # downloads data/campus.osm from api.openstreetmap.org
node build.js         # writes data/campus-map.json, ../../app/campus-data.js, campus-map.html, and campus-map.png if Playwright is installed
```

Pipeline:
1. `src/osm2json.js` converts the raw OpenStreetMap XML.
2. `src/extract.js` matches the app's building codes.
3. `src/realdata.js` produces the roads, main paths, transit stops, tunnels and cleaned outlines.
4. `src/outdoor.js` builds the outdoor walking network and routes walks between buildings on it:
   - **What counts as walkable:** footways, sidewalks, crossings, paths, steps, cycleways and plazas. Plazas can be crossed directly, not just walked around. Roads such as Ring Road stay in the network so it stays joined up, but cost 1.6× so sidewalks are preferred. Steps cost 1.25×.
   - **What is left out:** indoor or upper-level corridors, enclosed bridges, parking aisles, private or `access=no` ways, informal or grass desire paths, and any path segment that runs through a building footprint. Footprints raised off the ground, such as skywalks, don't count. Where a dropped corridor meets a wall, its outdoor end is kept as a doorway.
   - **Doors:** mapped entrances (not emergency exits), plus path dead-ends that stop at a wall. A door only joins a path if the link doesn't cut through a building.
   - **Gaps and islands:** small mapping gaps (up to 6 m) are closed, and only the main connected network is kept.
   - **Transit stops:** the main stops become places you can route to (`places` in the data: `ION`, `UWS`, `LWP`, `GRT-…`). Platforms of one station are merged, and each stop gets walks to nearby buildings.
   - **Walks:** every pair of nearby buildings (or a building and a stop) gets its own direct walk, up to 650 m, so routes never detour through a third building's centre. Each walk records how much of it is actually outside (`walk`), apart from the indoor walk to each door. Buildings whose doors touch get no walk.

   Pass a 4th argument (`node src/outdoor.js data/campus.json data/geo.json data/campus-map.json data/walk-debug.json`) to write the kept and dropped ways and the doors for inspection.
5. `map-template.html` draws the standalone map, and `build.js` copies the data into `app/campus-data.js` for the app.

Building-code notes:
- **E7** is "Pearl Sullivan Engineering Building" in OpenStreetMap, and **DP** is tagged `LIB`.
- **CIM** is placed on the side of the Davis Centre that faces EIT.
- **M4** and **RES** are the construction sites mapped in OpenStreetMap. RES is the residence across University Ave, reached by the bridge from DWE.
- **V1** is "Student Village 1 Central Complex" (`ref=V1`), and **CMH** is Claudette Millar Hall (`short_name=CMH`). The download area is wide enough to include their footpaths.

Open questions:
- The ION colour (`--ion` in `map-template.html`) is a placeholder until the official value is confirmed. GO uses Pantone 364C (about `#4A7729`).
- The `LOGOS` setting in `map-template.html` takes paths to official logo files, if you choose to use them. Check the agencies' trademark terms first.

## Tests

```sh
node test/pathtest.js ../../legacy/script.js data/campus-map.json   # every building pair, compared with real distances
node test/uitest.js ../../legacy                                     # drives legacy/index.html in Chromium (needs Playwright)
```

These test the original app, now in `legacy/`. The new app has its own tests in `../../test`. Results with `legacy/script.js`:

- Every open building can reach every other one. The only unreachable pairs involve M4 or RES, which are closed.
- 692 of 1,406 trips have to go outside, because the campus only joins up through the four outdoor links.
- The slowest query took about 3 ms.
- Fewest-buildings routing picks a 30–40% longer route in 7 pairs. Example: QNC → ESC goes via MC–C2 (255 m) and not B2–B1 (183 m), because ties are broken by list order.
- Browser test: 8 of 12 checks pass. The four failures:
  - Find Path stays disabled while you type, until you leave the box.
  - Enter with empty boxes pops an alert.
  - Each validation logs about 45 lines to the console.
  - The controls run off the screen at phone width.

## Data licence

Map data © OpenStreetMap contributors, available under the [Open Database License (ODbL)](https://opendatacommons.org/licenses/odbl/). `data/campus-map.json` is derived from it, so keep the attribution wherever the map or data is used.
