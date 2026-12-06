# Bonus model: finds in Potsdam's hazard zones

Everything the model spotted from the satellite image alone, inside the city boundary,
in at least one hazard zone. One find = one patch, cut to 250 m squares.
Hazard zones: PangeAI export_grid, receipt `3006536abf963ada`.

| Class | flood_rp500 | flood_rp100 | flood_rp10 | wildfire | All finds | Area (ha) |
|---|---:|---:|---:|---:|---:|---:|
| building | 373 | 342 | 269 | 2,144 | 2,145 | 253.4 |
| building_site | 0 | 0 | 0 | 12 | 12 | 15.3 |
| park | 8 | 6 | 5 | 79 | 79 | 76.0 |
| liveable_area | 71 | 62 | 44 | 633 | 633 | 1,101.3 |

Share of each find's pixels where the map (OSM / Overture) says the same class:

- building: 74 %
- building_site: 100 %
- park: 92 %
- liveable_area: 76 %

Finds the map does not know are not necessarily wrong: maps lag behind new
buildings and building sites. That is what the eye check in judge/ is for.
