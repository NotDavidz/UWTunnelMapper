# Campus map (real geography)

Builds the map data the app uses (`app/campus-data.js`) from OpenStreetMap, plus a standalone map page and tests for the legacy app's pathfinding.

![Campus map](campus-map.png)

Open `campus-map.html` in a browser to see the map. Add `?route=EXP,LHI,PAC,SLC` to the URL to highlight a route.

## What's on the map

- **Buildings:** the 38 buildings in `script.js`, drawn as their real outlines. Bridge strips attached to the outlines are removed.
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
4. `src/outdoor.js` routes outdoor walks along the footpath network (footways, sidewalks, crossings, steps, campus service roads). Each walk goes from a building's centre to its best mapped entrance, along the footpaths, then into the other building. Every building gets walks to its four nearest neighbours, plus the four outdoor links from the original map. Walks that pass through a third building's entrance are dropped, because routing combines the two shorter walks itself.
5. `map-template.html` draws the standalone map, and `build.js` copies the data into `app/campus-data.js` for the app.

Building-code notes:
- **E7** is "Pearl Sullivan Engineering Building" in OpenStreetMap, and **DP** is tagged `LIB`.
- **CIM** is placed on the side of the Davis Centre that faces EIT.
- **M4** and **RES** are the construction sites mapped in OpenStreetMap. RES is the residence across University Ave, reached by the bridge from DWE.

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
