# Bonus model (orthophotos): finds in Potsdam's hazard zones

Everything the model spotted from the orthophotos alone, inside the city boundary, in at
least one hazard zone, above its class's confidence threshold (see metrics.md).
One find = one patch, cut to 250 m squares.
Hazard zones: PangeAI export_grid, receipt `3006536abf963ada`.

| Class | flood_rp500 | flood_rp100 | flood_rp10 | wildfire | All finds | Area (ha) | Labels agree |
|---|---:|---:|---:|---:|---:|---:|---:|
| building | 2,617 | 2,383 | 1,831 | 17,587 | 17,627 | 333.5 | 88 % |
| building_site | 0 | 0 | 0 | 0 | 0 | 0 | - |
| park | 0 | 0 | 0 | 0 | 0 | 0 | - |
| liveable_area | 0 | 0 | 0 | 0 | 0 | 0 | - |

'Labels agree' = share of each find's pixels where ALKIS / OSM says the same class.
If the jury draws 10 finds at random, the mix is roughly 100 % building, 0 % building_site, 0 % park, 0 % liveable_area.
Weighted by that mix, the labels agree with **88 %** of what is drawn. Labels lag behind
reality (new buildings, sites), so the eye check in selfcheck/ is the better estimate.
