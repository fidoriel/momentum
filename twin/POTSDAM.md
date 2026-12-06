# The Potsdam twin: user guide and build

The 3D digital twin of the submission ([README](../README.md)). Start it from the repo root with `./cli.sh`; this page covers what each part of it shows, where its data comes from and how to rebuild it. Paths are from the repo root.

## Just look at it
The built Potsdam data (`twin/web/data/potsdam/`) and the threers renderer (`twin/web/threers{,-gl}/`) are committed, so no build is needed. You only need `python3`:
```sh
twin/web/serve.sh --static 8124     # http://localhost:8124/
```
Open it in a browser with WebGPU (recent Chrome, Edge or Safari). Add `?gl=1` to force the WebGL2 fallback; browsers without `navigator.gpu` switch to it on their own. Potsdam is the default city, so `?city=` is not needed.

With a Rust toolchain installed, `twin/web/serve.sh 8124` (no `--static`) builds and runs the API server, which adds `/api/v1` and stores marks in a local SQLite file it creates. If that build fails, it serves static files instead.

## Terrain
The ground is the LGB's DGM: a 1 m bare-earth model from airborne laser scanning (© GeoBasis-DE/LGB, dl-de/by-2-0). The WCS resamples it to a 10 m grid, 28–115 m above sea level. It replaced Copernicus GLO-30 (30 m), a surface model that also measures tree tops and roofs. Moving to the DGM lowered the buildings by 2.6 m on average.

The terrain reaches 5.1 km beyond the city's box on every side (`ground_margin_m` in `twin/crates/pipeline/src/city.rs`): 3001 × 3026 cells in 144 tiles, so the city sits in its landscape instead of ending at a hard edge. The buildings, hazards and scores cover the city alone, as before.

`dem` + `rebase` swap the terrain under the built city without a full rebuild: only each building's ground height in the packs changes. Gids, footprints, heights, layers and hazard numbers stay the same.

## Map, Satellite, Hybrid
The switch at the top right picks the ground under the buildings:
- **Map:** the colour scheme's flat land, water and parks, with hillshade.
- **Satellite:** aerial photos (DOP20c, © GeoBasis-DE/LGB, dl-de/by-2-0) draped on the terrain.
  - Each 2.6 km terrain tile first gets a coarse image from the repo: about 10 m a pixel, 3.8 MB for all 144 tiles. The 72 tiles over the city then get a sharper one within 7 km of the camera, about 2.5 m a pixel, 31 MB in all; the ring of neighbouring tiles round the city keeps the coarse image only.
  - The photos are shaded from the terrain, so hills and valleys read in them too.
  - Near the camera, the browser splits a 2.6 km tile into smaller pieces (1.3 km, 640 m, 320 m). Each piece fetches its own image straight from the LGB's WMS, which sends CORS headers. The 320 m pieces have about 0.3 m a pixel: single trees and cars show.
  - A piece is drawn at once with the best image already in, then swapped when its own arrives (about 2 s each, 6 at a time, nearest first). Only pieces in view fetch images.
  - Nothing is fetched until a photo mode is on. The sharpest level needs network access.
- **Hybrid:** the photos plus OpenStreetMap streets drawn on the ground: major roads in yellow, other streets in white, paths in beige.

The choice is remembered in the browser; `?basemap=satellite` (or `map`, `hybrid`) sets it in the URL. The data comes from `pipeline potsdam basemap` (see `twin/crates/pipeline/FORMAT.md`, "Basemap"). The photos are unlit and do not fade into the haze at a distance.

## PangeAI layers
A second row under Map / Satellite / Hybrid drapes the bonus model's data and every PangeAI grid in the repo on the terrain, under the buildings. A legend under the picker gives each layer's source, scale or classes, and the receipts it came from. Everything outside the city boundary (`39e8dfc8fa4b7d2c`) is dimmed.

| Layer | What | Receipts |
|---|---|---|
| **Sentinel-2 2025** | the image the bonus model reads: 10 m true colour, 2025-07-01 | `6c597a14529ecf56` |
| **Sentinel-2 2021** | the same tile, 2021-09-03: land bare now but not built then is a building site | `b0e5af4ee0ff9711` |
| **Land cover 10 m** | ESA WorldCover 2021, the class with the largest share of each 10 m cell | 12 `export_grid` boxes, `ece0443d8bdfb412` … `1608e6ea18d25b2f` |
| **Model finds** | the model's finds on the 2025 scene, with the 1-in-500 river flood and wildfire zones | `6c597a14529ecf56`, `3006536abf963ada` |
| **More layers…** | residents, built-up surface, building height; tree height, greenness, biomass carbon, surface water, elevation, slope; solar yield, sunshine, wind speed and power, cooling degree days, hot days; river flood 1-in-500/100/10, wildfire interface classes, landslide, liquefaction | `7c8cc0f11d6ada25`, `1d1ca4ffbeee2ad1`, `8226f15d36a4e2ca`, `3006536abf963ada` |

Continuous layers are coloured from their 2nd to 98th percentile inside the boundary (flood depth from 0 to its 99th), over the 2025 scene in grey. Climate layers (cooling degree days, hot days) are ~28 km cells, so they barely change across the city. Earthquake shaking is 0 everywhere in Potsdam and is left out.

`./cli.sh twinlayers` (`model/twin_layers.py`) cuts all of it to the terrain tiles: `twin/web/data/potsdam/model/layers.json` plus one image per tile and layer (10 m a pixel; the Sentinel-2, land cover and finds layers also at 5 m). No PangeAI calls. `?basemap=s2_2025` (or any layer id) picks one in the URL.

**◎ Finds** opens the bonus model's panel and draws what the rlx model found on the map, over any basemap, each class in its colour: buildings `#e63946`, liveable land (paved, streets, yards) `#8338ec`, building sites `#ffbe0b`, parks and green near homes `#06d6a0`. A lighter shade means confidence under 0.9.
- **Two models:** *Sentinel-2 · 10 m* (the 2025 and 2021 scenes) and *Aerial · 2 m* (the high-res version on the LGB's photos), switched in the panel.
- **Scorecard:** finds per class (each chip switches its class on or off), how many data the model never saw confirms, finds per hazard zone, and the held-out precision and recall per class. All of it updates as the **confidence slider** moves, and the map redraws with it.
- **Click a find**, where no building is, for its card: class, confidence, area, zones, what PangeAI's footprints, GHSL, greenness and tree height say there, the **H3 resolution-10 hexagons** it covers (the twin's and the design's hexes), and its receipts. Finds no independent data confirms are flagged. "See it" switches between what the model read and the aerial photo; the find stays outlined in cyan.
- **Judge 10** flies to ten random finds in turn, the way the judges check them; **The report's 10** replays the sample in `model/report.json`.

`model/twin_finds.py` (run by `./cli.sh twinlayers`) writes the shapes and cards: `twin/web/data/potsdam/model/finds.bin` and `twin/web/data/potsdam/model/finds.json`. `?finds` opens the panel from the URL.

To add another Sentinel-2 scene:
```sh
./cli.sh sentinel --year 2023                          # least cloudy scene of summer 2023
./cli.sh sentinel --start 2024-03-01 --end 2024-04-30  # any period up to 10 years
./cli.sh sentinel --list                               # the scenes pulled so far
```
`model/sentinel.py` asks `find_scenes` through `scripts/pangeai.py`, so the call and its receipt are logged. A period already asked for is not asked again. It saves the scene clipped to the city as `data/raw/scenes/<key>_<date>.tif` (10 m, UTM, the receipt in its tags), lists it in `model/scenes.json` and rebuilds the layers, so the twin gets a "Sentinel-2 <year>" button.

## Use the simulator
The **Hazards** tab opens on the simulator:
- **Scenarios:** river flood at 1-in-10, 1-in-100 and 1-in-500 years (the worst case), wildfire, and summer heat. Switch any of them on or off; **All on** / **All off** switch everything. With several on, a building takes the colour of the first one that reaches it (floods first, then heat, then wildfire).
- **Count hazards per building:** colours each building by how many of the three hazards reach it.
- **Impact:** what the scenarios that are on reach together: buildings, estimated residents, floor area, substations, the power plant, and km of power lines, railways and waterways. Under it are the judged resident counts from `check_city` (receipt `a1064478d4cc99c9`).
- **Live damage** (`twin/web/damage.js`), under the readout while a simulation runs. Each building knows the H3 hex it stands on (the `hex` column of `hazards.bin`), and the flood fluid and the fire post their state per hex a few times a second:
  - **River flood:** buildings under water now, split by depth (under 0.5 m, 0.5–1.5 m, deeper), the people in them and the peak, and the damage so far. Damage follows the deepest water each building has had, on JRC's European depth-damage curve for homes (Huizinga et al. 2017), times the building's footprint times €700/m² for structure and contents (our estimate). Only the flood's own land counts, as in the scored zone. With canals on, the same flood without canals is counted too, and the readout shows what the canals save.
  - **Wildfire:** buildings in the fire now, buildings reached, people moved out, and the value in the fire's path (floor area × €2,000/m² to rebuild, our estimate). The fire map says where fire can reach, not what burns down, so this is the value at stake, not a loss.
  - **In Redesign 2031,** the same water and fire are also counted on today's city, shown struck through, so the readout shows both cities under the same flood or fire as it spreads.
- **Infrastructure:** substations, power lines, the power plant, railways, waterways and protected areas, drawn on the ground. Each has its own switch.
- **2031 projects on the map** (`twin/web/overlay.js`, in Redesign 2031):
  - **Flood:** the 10 drainage pumping stations (blue squares with their m³/s, `pumps.json` from `scripts/twin_pumps.py`), the raised substations and the railway on embankments.
  - **Wildfire:** the 39 km sprinkler line along the forest edge (cyan) and its 33 pumps on batteries (teal), from `scripts/26_sprinklers.py --twin`. In the twin this line is shown only while the twin's own [sprinkler line](#the-sprinkler-line-against-the-wildfire) is off, and the fire no longer uses it: it protected people but few buildings. `scripts/fire_compare.mjs` still runs it (a hex it wets catches at a tenth of the usual chance, `WET` in `twin/web/fire-sim.js`). The smoke-camera towers (slate triangles) and the firefighting water points (navy circles at open water, diamonds for buried tanks) come from `scripts/28_firesafe.py --twin`. `scripts/fire_compare.mjs` runs the same fire 10 times on today, the 2031 design, and the design with sprinklers (`data/projects/fire_sim.json`).
  - **Heat:** the 64 drinking and mist fountains (blue drops, each labelled with the people within 250 m), from `scripts/27_fountains.py --twin`.
- **Building card:** click a building for its estimated residents and every PangeAI value at its location, each with its receipt.

- **Pontoon streets:** every street at least as wide as the slider says (3–20 m, carriageway width) is a floating pontoon. Three modes:
  - **Street:** pontoons raised to street level and locked; cars drive on them.
  - **Channel:** pontoons lowered into canals 0.5–5 m deep (slider); boats float in them.
  - **Auto:** channels while a river flood, the wildfire or the hot day is on, streets otherwise.

  Flood gates where the channels meet a river (Automatic, Closed, Open); after the flood the channels drain the residual water through them. The channels are cut into the terrain grid itself, so the ground you see has them and the flood fluid finds them there. `?canals=8` starts in channel mode for streets 8 m wide or wider. More in [Pontoon streets](#pontoon-streets) and [Canals](#canals).

How the numbers are made (all in `twin/crates/pipeline/src/hazards.rs`):
- A building is in a zone when at least half of its 50 m cell is. The 1-in-100 and 1-in-10 floods count where the 1-in-500 zone holds and their own depth is over 0.
- **Residents** are estimated per building: each 50 m cell's 2025 population (GHSL) is shared among its buildings by floor area, weighted by use. People in a cell with no building go to the nearest buildings, up to 150 m away. The estimate lands within 3% of `check_city` for the worst-case flood (31,448 vs 32,484) and within 0.1% for wildfire (201,842 vs 201,632).
- **Heat** is a proxy: sealed ground × (1 − cooling from trees, water and other vegetation) over 150 m, from ESA WorldCover. Heat is not a scored zone here (10 hot days a year, under the 30-day rule).
- The pipeline writes `twin/web/data/potsdam/hazards.json` and `hazards.bin` (a per-building table), `infra_*.bin` (ground meshes) and generated layers in `twin/layers/potsdam/`. The browser computes each scenario's impact from these, so a redesigned city can be scored the same way.

## Pontoon streets
The vision: the wide streets are floating pontoons that rise and fall with the street level.
- **Normal days:** the pontoons are raised to street level and locked in place. They are ordinary streets with cars.
- **Floods:** the pontoons are lowered, and each street becomes a channel. The channels hold and carry the flood water out through the flood gates. Boats float on them, and people can swim in them.
- **Wildfire:** the pontoons are lowered too. The channels fill with water, and water sprayers along them wet the land beside them.
- **Hot days:** the open water is a surface for evaporation, which cools the streets around it.

In the twin (Hazards tab, "Pontoon streets"):
- **Modes:** Street, Channel, or Auto (lowered while a river flood, the wildfire or the hot day is on).
- **Traffic** (`twin/web/traffic.js`, in the ground worker):
  - Cars in street mode: one per 60 m of pontoon street, 30–50 km/h. Boats in channel mode: one per 140 m, 5–12 km/h.
  - All of them drive on the right of the street centrelines from `streets.bin` and turn into another pontoon street at each junction (or turn round at a dead end). Boats float on the flood water where it stands higher than the channel.
  - Vehicles are drawn only within about 1.3 camera distances of the view's centre, and not at all from more than 7 km away, where they would be under a pixel.
- **Water sprayers:**
  - When the wildfire is on in channel mode, a sprayer stands every 60 m along each channel, on alternating sides, and its jet sweeps the land beside the channel.
  - The H3 hexes the channels run through stay wet: the fire cannot spread into them, and a wet hex that is burning goes out.
  - With streets ≥ 8 m that is 1,216 sprayers and 641 wet hexes.
  - In a Node run of the fire alone (flat ground; wet hexes approximated as those the streets cross), the sprayers cut the burnt hexes from 9,010 to 6,838 and the hexes with homes the fire reaches from 6,206 to 4,124.
- **How to see it:**
  1. Open the Hazards tab.
  2. Pick a mode under "Pontoon streets".
  3. Zoom in to a few hundred metres over a wide street. (`?canals=8#1333,-70,260,40,50` starts in channel mode there.)
  4. Switch a river flood on to see the channels take the water, and the wildfire on for the sprayers.
  5. Under "Flood gates", **Fly to the gates** (then **Next gate**) takes the camera to each gate in turn. Gates exist only in channel mode, where a channel meets a river or lake: green squares while open, red while shut.

In street mode the pontoon streets are drawn as dark asphalt at street level; in channel mode as blue channels.
- **Water in the channels:**
  - In channel mode the channels are kept filled from the rivers, 1 m deep (at most 80 % of the channel depth) so the boats can float, and 90 % full in a wildfire. That water takes part in the flood simulation, so filled channels take that much less flood water.
  - The water is drawn where it really is: in the carved channel at each hex's water level, smoothed along the channel and never above the street. On the land, each flooded hex is a flat surface at its water level, and the terrain hides it wherever the ground stands higher, so the shoreline follows the terrain instead of the hex outline.
  - The channel bed is drawn grey (dry concrete) so you can see the channels fill.
  - Boats float only where the water in the channel is at least 0.4 m deep. Channels on embankments drain downhill and stay dry.
  - While no flood has run, locks hold each stretch of channel level: the pumped water runs along the channels but never out over the land. (Before, it ran downhill and piled up in the low streets: up to 1,400 ha of water on the land in a wildfire with no flood at all.) After a flood, what it leaves on the land stays as residual water.
- **Close streets merge:** where two carved streets are a single terrain cell (10 m) apart, for example the two carriageways of a dual carriageway, the cell between them is carved too, and they become one channel. With streets ≥ 8 m that adds 200 cells.
- **Not modelled yet:** the pontoons themselves (their structure and the lowering) and people swimming. The cooling from evaporation is modelled simply: see [A hot day](#a-hot-day).

## The sprinkler line against the wildfire
The **"Sprinkler line between the forest and the buildings"** checkbox under the scenarios is on by default in Redesign 2031 and off today; `?firebarriers=1` or `=0` sets it at load.
- **Where it goes:** the fewest H3 hexes that, kept wet, cut every way the fire can take from the deep forest (where the fires start: hexes of fuel ≥ 0.85 with six such neighbours) to any hex with buildings. That is a minimum vertex cut, computed in the browser with a max flow (Dinic) in about 60 ms: 364 hexes today, 221 in the 2031 city (fewer buildings near the forest). Buildings that stand in the deep forest itself cannot be cut off.
- **Why it moved:** the earlier placements protected people but not buildings. In a Node run of 5 fire starts on the 2031 city, the forest-edge line from `scripts/26_sprinklers.py` (539 hexes, placed by where residents stay; a wet hex still catches at a tenth of the chance) left about 27,000 buildings reached on average, against 36,700 with no line. The minimum cut leaves 19. The edge line of the earlier twin (every edge from wildland into the scored zone, 2,594 edges) stopped the fire too, but it is more than seven times as long.
- **How it works in the model:** a hex on the line does not burn (its ground is soaked), so the fire cannot cross it. The assumption matters: if a soaked hex still caught at a tenth of the chance, one row would not hold. In the same Node run it needs three rows (1,821 hexes) to bring the buildings reached down to about 5,700.
- **On the map:** a blue pipe along each line hex's edges toward the forest, with a sprinkler every 8 m spraying all the time (about 6,800 in the 2031 city). The pipes are always drawn; the jets near the camera (within about 1.5 camera distances, closer than 4 km). While the line is on, the overlay hides the earlier forest-edge line's cyan dots and pumps.
- **Browser run** (worst-case wildfire): today with no line the fire burns 9,715 hexes and reaches 45,464 buildings; in the 2031 city with the line it burns 2,683 and reaches 35 buildings (76 people).
- Code: `sprinklerLine` and `setBarriers` in `twin/web/fire-sim.js`, `sendFireBarriers` in `twin/web/terrain-worker.js`, `homeHexes` in `twin/web/hazards.js`.

## A hot day
Switching **Summer heat** on runs a hot day (`twin/web/heat-sim.js`, in the ground worker), from 06:00 to 22:00 in about a minute. In Auto mode the pontoons go down for it.
- **The air outside the city** follows a day over 35 °C: 22 °C at 05:00, 36 °C at 15:00.
- **The city:** each H3 hex is warmer than that air by up to 3 K in full sun, in proportion to the heat proxy of its buildings (footprint-weighted). Hexes without buildings are not warmer.
- **The water:** open water (the rivers and lakes, and in channel mode the channels that hold water in the flood fluid) evaporates at the Penman (1948) open-water rate: a sun term and a wind-and-dry-air term, with a 14 °C dew point and 2.5 m/s of wind. That is up to about 0.9 mm an hour in the afternoon.
- **The cooling:** the latent heat cools a hex by up to 2.5 K when all of it is water, at 500 W/m² (calibrated to the roughly 2.5 K that urban blue space is cooler than its surroundings; Völker et al. 2013). A channel covers its share of the hex and replaces the sealed street it was.
- **Spread:** each hex follows its target with a half-hour lag and exchanges heat with its neighbours, more downwind (west-southwesterly).
- **Comparison:** the same day runs with the streets as streets, so the panel can say how much cooler the channels make it.
- **On the map:** near the camera the hexes are draped on the ground in 0.5 K classes, under the parks and every street layer and cut away over the channels, so the streets and channels stay in sight. **Temperature** shows the warmth over the air outside the city (blue cooler, red warmer; within ±0.25 K nothing is drawn). **Cooling by the channels** shows only the difference the channels make. The pontoon streets, the channels and the Hybrid streets are drawn over it. Vapour puffs rise off the channel water (up to about 30 m) and drift downwind; how many and how big follows the evaporation rate. They are a picture of the rate, not a simulation of the vapour.
- **Readout:** the time, the air, the evaporation rate, the m³ (and mm) the channels gave to the air, how much cooler it is along the channels (mean and most), and how many people live where it is at least 0.5 K cooler.
- **Browser run** (streets ≥ 8 m, the Hot day film): at 15:00 the air along the channels is 0.2 K cooler on average than with streets, up to 0.6 K; by 17:30 the channels have given about 6,500 m³ of water to the air (6 mm), and over the whole day about 7,000 m³ (7.7 mm). That is modest, and the model says so: a channel 8–20 m wide covers about a tenth of a 66 m hex.
- **Not modelled:** buildings' shade, the night (heat stored in the city), and the humidity the water adds to the air.

## The green city
The **"Green city: trees, green roofs and climbing plants"** checkbox (under Today / Redesign) is on by default in Redesign 2031 and off today; `?green=1` or `=0` sets it at load. It is drawn, not modelled: no tree, roof or wall plant changes the flood, the fire (no fuel is added) or the heat (no shade, no evaporation).
- **Trees:** 163,358 trees, placed by rule over the twin's own data by `scripts/29_greening.mjs`, not a tree survey. Street trees go on both sides of every street that is not a motorway, trunk road, link or service way, one every 13 m, 2.5 m beyond the carriageway (66,968). Park trees are scattered over the parks (31,165). Yard trees go in the free ground within 40 m of a building: gardens and courtyards (65,225). No tree stands on or within 2 m of a building, on a carriageway, on water, on the railway, in a historic garden or within 60 m of a landmark, and trees stay at least 6 m apart. The forests are not planted: the aerial photo has them.
- **On the map:** low-poly trees standing on the terrain: a trunk and a round crown (broadleaf, in three greens) or a cone (pine), 6–24 m tall. They are built in 1 km squares within about 2–5 km of the camera's target, none from 12 km out (`setTrees` in `twin/web/terrain-worker.js`).
- **Buildings:** every other building gets a planted roof (sedum and grasses, a few gravel patches) and climbing plants in about half of its 6 m wall bays, from the ground up to 3–14 m. These are drawn in the building shader (`twin/web/shaders.js`, `U.GREEN`), so they rise and sink with the buildings. A building that a hazard layer colours keeps more of its own colour.
- **Left as they are:** 909 buildings keep their face (`landmarks.json`, flagged as landmarks in `twin/web/worker.js`). These are every building in the historic gardens (Park Sanssouci, Park Charlottenhof, Neuer Garten, Park Babelsberg, Pfingstberg, Park Sacrow: the park pieces round the palaces, 526 buildings), the 62 churches and other places of worship (their OSM building class), and the listed landmarks round Sanssouci, the old town, the Holländisches Viertel, the Alexandrowka, the Telegrafenberg and Babelsberg (the building under each point and those whose middle is within its radius; the list is in the script). The historic gardens get no new trees either.

## Films
Under **Play simulation** (which plays every scenario in turn), each hazard has its own film that starts from a clean city: **Flood defences**, **Wildfire defences** and **Hot day**. `?play=flood`, `?play=fire`, `?play=heat` (or `?play=tour`) starts one once the Hazards tab is open; add `&film` to hide the hover cards for a recording.
- **Each film** opens with a title card, then flies the camera low and flat (about 150–260 m from what it looks at, 15° over the horizon) along the defences while they rise out of the ground (the flood barriers) or start spraying (the sprinklers). Then it runs the hazard and pulls back, still low, to watch. A caption at the bottom reads the simulation live.
- **Flood defences:** the pontoons go down into channels; the camera starts at the flood gate nearest the old town (a wall across the channel), then glides along the bank barriers (2 m crest) as they rise. Then the 1-in-500 flood runs against them, with the flooded land compared with the same flood without the barriers.
- **Wildfire defences:** the camera glides along the sprinkler lines at the forest edge nearest the old town as their sprinklers start, then along a channel with its sprayers running. Then the wildfire runs, with the hexes burning, burnt, and the homes' hexes reached.
- **Browser runs:** flood, 1,358 ha flooded with the barriers vs 2,044 ha without (1,309 of 1,629 bank edges hold); wildfire, 1,415 hexes burnt and no homes' hexes reached.
- **Hot day:** the camera follows a pontoon street with cars in the morning. At 10:00 the pontoons are lowered, the channels fill from the Havel and the camera follows a channel with boats and vapour. Then it pulls back to show what the channels change, and the afternoon.
- Code: `twin/web/films.js` (the films), `flyTo` in `twin/web/app.js` (camera flights: about the ground's height, with easing for a glide), `setRise` in `twin/web/terrain-worker.js` (the barriers rising).

## Canals
Code: `twin/web/canals.js`, the canal part of `flood-sim.js`, and `twin/crates/pipeline/src/streets.rs` (`pipeline potsdam streets` writes `streets.bin`).
- **Street widths** come from OpenStreetMap. Each street uses the first of these that exists: its tagged width (`width:carriageway`, else `width`), else its `lanes` × a lane width for its class (German design widths: 2.75 m on residential streets up to 3.75 m on motorways), else the usual lane count for its class. Of the 1,819 km of drivable streets, 108 km have a tagged width and 373 km a lane count; the rest use the class. The panel shows this split for the streets you pick. Tunnels and bridges are never carved.
- **Carving:** each terrain cell (10 m) is lowered by the canal depth × the share of the cell the canal covers, using 16 sample points per cell. So the carved volume in the grid matches the canals' real volume (about 4% less than length × width × depth, because where streets meet the overlap is counted once). A canal narrower than 10 m shows as a shallower, 10 m wide trough. The canal bed follows the slope of the street. The drawn tiles are meshed again, and a blue ribbon marks each canal.
- **Flood:** the fluid reads, for each H3 hex, the volume carved into that hex's cells and which hex edges a canal crosses. A hex fills its canals first: its water surface stays in the canal until the canals are full, and only water above that stands on the land. Water flows from hex to hex along a canal even while it is below ground. Over land it flows only once it stands above ground. JRC's flood brings each hex the same volume of water as before, so the canals lower the standing water by what they hold and carry it on downhill. Water in canals outside the flood's own zone stays there instead of draining away.
- **Flood gates** sit wherever a hex with canals borders a river or lake hex (the canal's outlet, at least 4 m wide). Three modes, switchable while the flood runs:
  - **Automatic** (default): flap gates. Water leaves the canals for the river whenever the canal stands higher, and the river never comes in.
  - **Closed:** shut both ways.
  - **Open:** open both ways, so a rising river runs into the canals.

  A gate is a flood barrier on the bank: while shut it stops all water across its bank edge, along the canal and over the land, until the river rises over its crest and spills over. On the map each is a wall across the channel where it reaches the river, green while open and red while shut. **Fly to the gates** in the panel visits them in turn. The panel counts them and adds up the water that passed them each way.
- **Flood barriers along every bank** (a checkbox, with a crest height of 0.5–4 m over the land behind):
  - Every hex edge from the land to a river or lake gets a barrier in the fluid. On the map the walls stand on the real shore (the outline of the water polygons, in 20 m pieces), not on the hex edges, which zigzag across the water and the land. Each piece shows the state of the nearest bank edge of its hex: grey while it holds, orange where the river spills over. The gate mode applies to all of them.
  - Behind the barriers the fluid no longer fills the land up to JRC's flood map. Only the water that spills over arrives, with its volume kept, so a barrier holds back what it holds back.
  - The comparison fluid then runs the same physics without barriers. The panel and the damage readout ("barriers save …") compare against that.
  - In the 1-in-500 flood (browser run), barriers with a 1.2 m crest leave 1,748 ha flooded against 1,917 ha without; the river spills over 682 of 1,629 bank edges. With a 3 m crest, 273 ha stay flooded and the river spills over 53 edges.
  - Without the barriers the flood follows JRC as before (4,263 ha). The physics alone floods less, because the model's rivers rise 2 m for 400 simulated seconds, not for days.
- **Residual water** (switched on with the canals; a checkbox): when the flood goes off, the rivers fall back to their beds within 60 s and carry off whatever reaches them. The water on the land runs back over the ground and, where there are canals, into them and through the gates. Water with no way down stays: soaking away takes days, longer than the simulation runs. The pipes get a little friction (0.02 /s) so the water does not slosh for ever, and the recession runs at 60 simulated seconds a second for up to 3,000 s. With the checkbox off, the receding flood fades out as before.
- **Comparison:** while canals are on, a second fluid runs the same flood without them. The panel shows flooded land with and without canals, and how much water the canals hold. The building and resident counts come from JRC's static maps and do not change with the canals.
- **What it does to Potsdam** (Node runs on the committed data):
  - Streets ≥ 8 m (74 km), 2 m deep: carves 1.55 million m³, of which 1.2 million m³ lies inside the hex grid. The flooded land in the 1-in-500 flood (about 90 million m³ of water) barely changes. After it, 2,694 ha of residual water stays without canals, 2,679 ha with them (25 gates on Automatic, 0.39 million m³ drained to the rivers).
  - Every street ≥ 3 m (1,743 km), 5 m deep: carves 41 million m³. The 1-in-10 flood covers 2,012 ha instead of 2,244 ha. Its residual water drops from 1,644 ha to 1,464 ha with 762 gates on Automatic (−11 %, 17.9 million m³ drained), 1,519 ha with them closed, 1,473 ha with them open (open lets 5.6 million m³ of river water into the canals during the flood).
  - Most residual water lies in hollows below the rivers' normal level. Gates can't drain it by gravity; that would take pumps.

## Rebuild the data
Needs Rust (stable), the [`duckdb`](https://duckdb.org) CLI on `PATH` (`brew install duckdb`) and network access (Overture Maps buildings, the LGB's DGM terrain and aerial imagery, OpenStreetMap streets). It also reads the PangeAI exports already in the repo: `data/boundary/city.geojson`, `data/raw/grids/*.tif` and `data/raw/features/*.geojson`.
```sh
cd twin
cargo run --release -p pipeline -- potsdam all      # fetch, join, years, ground, basemap, streets, tiles, layers, verify, compress
cargo run --release -p pipeline -- potsdam basemap  # aerial imagery + streets only (after ground)
cargo run --release -p pipeline -- potsdam streets  # street centrelines + widths for the canals (streets.bin)
cargo run --release -p pipeline -- potsdam dem      # the terrain alone (no duckdb needed) ...
cargo run --release -p pipeline -- potsdam rebase   # ... then stand the built buildings on it
cargo run --release -p pipeline -- potsdam layers   # hazard layers only (after new PangeAI exports)
cargo run --release -p pipeline -- potsdam compress # rerun after any step that rewrites web/data/potsdam/
```
Downloads are cached in `twin/cache/`. The steps run in the order listed above, and each one can be run on its own.

The green city's trees and landmark list (`trees.bin`, `landmarks.json`) come from the tiles, streets, parks and water above: run `node scripts/29_greening.mjs` from the repo root after rebuilding them.

## Rebuild the renderer (optional)
Only needed if you change threers itself. Clone [threers](https://github.com/eugenehp/threers), then run:
```sh
THREERS=/path/to/threers twin/web/sync-threers.sh
```
The committed renderer is the October build (`build-id` 1792107842). The latest threers (`c32b662`, 0.1.3) builds, but the twin draws only the sky with it, on WebGPU and WebGL2 alike. That build is kept in `twin/web/.threers-build/` (ignored by git). The pack parser's triangulator lives in `twin/web/vendor/Earcut.js`, because threers no longer ships `web/deps/Earcut.js`.

## Tests
```sh
cd twin && cargo test -p api -p tilefmt
node web/tools/shoot.cjs --city potsdam --port 8124   # screenshots, console errors, frame times
```
`shoot.cjs` needs the server running, a local Chrome, and `puppeteer-core`. By default it loads `puppeteer-core` from the threers checkout; set `PUPPETEER=/path/to/puppeteer-core` to use a different copy.

Every PangeAI call behind the data is in `log/calls.jsonl`, with its receipt.
