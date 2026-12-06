# Bonus model: 10 finds for the eye check

Chosen at random (seed fixed) among the most confident finds of each class, about half
of them in the worst-case river flood zone. Every other find is in finds.geojson.
Each image: left the Sentinel-2 scene with the find outlined, right the same with the
PangeAI hazard zones on top. The coordinate opens a high-resolution aerial view.

| # | Find id | Class | Confidence | Hazard zones | Area m² | Where | Image |
|---|---:|---|---:|---|---:|---|---|
| 1 | 2139 | building | 0.86 | flood_rp500, flood_rp100, flood_rp10, wildfire | 800 | [52.35491, 13.12953](https://www.google.com/maps/@52.354908,13.129531,18z/data=!3m1!1e3) | ![](./find_01_building.png) |
| 2 | 2062 | building | 0.87 | flood_rp500, wildfire | 10,000 | [52.36022, 13.11036](https://www.google.com/maps/@52.360223,13.110361,18z/data=!3m1!1e3) | ![](./find_02_building.png) |
| 3 | 2046 | building | 0.87 | wildfire | 3,200 | [52.36139, 13.11545](https://www.google.com/maps/@52.361393,13.115452,18z/data=!3m1!1e3) | ![](./find_03_building.png) |
| 4 | 2150 | building_site | 0.84 | wildfire | 16,500 | [52.46096, 13.03701](https://www.google.com/maps/@52.460959,13.037011,18z/data=!3m1!1e3) | ![](./find_04_building_site.png) |
| 5 | 2157 | building_site | 0.81 | wildfire | 17,600 | [52.34799, 13.05347](https://www.google.com/maps/@52.347991,13.053473,18z/data=!3m1!1e3) | ![](./find_05_building_site.png) |
| 6 | 2231 | park | 0.80 | flood_rp500, flood_rp100, flood_rp10, wildfire | 6,500 | [52.39407, 13.06306](https://www.google.com/maps/@52.394067,13.063058,18z/data=!3m1!1e3) | ![](./find_06_park.png) |
| 7 | 2205 | park | 0.81 | wildfire | 17,400 | [52.40012, 13.02781](https://www.google.com/maps/@52.400122,13.027806,18z/data=!3m1!1e3) | ![](./find_07_park.png) |
| 8 | 2786 | liveable_area | 0.79 | flood_rp500, flood_rp100, flood_rp10, wildfire | 36,200 | [52.37421, 13.12607](https://www.google.com/maps/@52.374215,13.126071,18z/data=!3m1!1e3) | ![](./find_08_liveable_area.png) |
| 9 | 2760 | liveable_area | 0.76 | flood_rp500, flood_rp100, flood_rp10, wildfire | 10,800 | [52.38114, 13.12218](https://www.google.com/maps/@52.381143,13.122178,18z/data=!3m1!1e3) | ![](./find_09_liveable_area.png) |
| 10 | 2581 | liveable_area | 0.81 | wildfire | 35,000 | [52.39438, 13.11081](https://www.google.com/maps/@52.394376,13.110813,18z/data=!3m1!1e3) | ![](./find_10_liveable_area.png) |
