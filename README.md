# Utopia vs the Earth: Potsdam

> **Judges: please watch the one-minute film first.** It shows the whole plan in the 3D twin, and the rest of this README is easier to follow after it. Click the image to play it on YouTube.

[![Watch the one-minute film on YouTube: Utopia vs the Earth, Potsdam](https://img.youtube.com/vi/vDsi4wJI-y8/maxresdefault.jpg)](https://youtu.be/vDsi4wJI-y8)

**▶ Watch it here: https://youtu.be/vDsi4wJI-y8**

**Team Ambrosia**, *Build Hard or Die Trying* hackathon, TUM.ai Summit. PangeAI organization: **porefi's Organization** (`xs7qGyuoFBWAOuFuKx6U92P1jdriWhNS`), where every call in this repo was made.

Potsdam has 203,777 people and two real hazards, the Havel's river flood and wildfire at the forest edge. Our 2031 plan keeps everyone in the city:
- **Move people out of the hazard zones.** Everyone in the worst-case flood zone, and the most exposed homes at the forest edge, moves to 15 new quarters on safe farmland next to the railway.
- **Give the land back.** The flood plain becomes wetland and the forest plots return to forest.
- **Protect who and what stays.** Smart systems cover those who stay, and the substations, railway and power lines that cannot move are raised above the worst-case water.

PangeAI's own re-run of the plan puts 0 residents in the 1-in-500 flood zone (today 32,484) and 57,398 in the wildfire zone (today 201,632).

| Today: the 1-in-500 flood reaches 9,642 buildings | 2031: the same flood, 0 buildings and 0 people in its zone |
|---|---|
| ![The twin today, 1-in-500 river flood on: the water reaches the old town and the substations show red](docs/img/twin_flood_today.jpg) | ![The twin in Redesign 2031, the same flood: the flood plain is wetland, the substations are raised (green), and the pumping stations are blue squares](docs/img/twin_flood_2031.jpg) |

## For the judges

| The brief asks for | Where it is |
|---|---|
| **Plan for re-scoring** (shapes ref, GeoJSON, team/org) | shapes ref **`9580d5520d8e91c5`**, saved with `save_shapes` (receipts `091900bc4544ae8f`, `bac1de4b53173880`, `4af3a4ab440db485`). The GeoJSON is [data/projects/design_v2.geojson](data/projects/design_v2.geojson): the whole city, `residents` and `built_m2` (footprint) on every shape. Team and organization are above. |
| **Locks:** 100,000+ people, 2+ real hazards, everyone stays, worst case only | [Locks](#locks) |
| **Hazard-proof (30):** fewer people and buildings in each worst case, hazard by hazard | [Hazard-proof](#hazard-proof-30), judged by PangeAI's `read_sites` over the saved plan |
| **Smart (15):** power, transport, shade, shelters, each citing its numbers | [Smart](#smart-15), plus [Resilience](#resilience-the-grid-and-the-railway-above-the-flood-and-the-warning). Every number is listed in [PROJECTS.md](PROJECTS.md). |
| **Sustainable (15)** | [Sustainable](#sustainable-15) |
| **Flair (40)** | [Flair](#flair-40) |
| **Bonus model (+10):** finds from imagery alone, 10 checked at random | [Bonus model](#bonus-model-10): code in [model/](model/), finds in [model/finds.geojson](model/finds.geojson) |
| **3D twin** you can fly through and click, every worst case switchable | `./cli.sh`, see [Run the twin](#run-the-twin) and the guide [twin/POTSDAM.md](twin/POTSDAM.md) |
| **One-minute film** (zipped MP4, PangeAI intro) | **Watch first:** [youtu.be/vDsi4wJI-y8](https://youtu.be/vDsi4wJI-y8). The MP4 is also in [film/potsdam-vs-the-earth.zip](film/). Both were recorded from the twin. |
| **Every receipt** (call_id) | [log/calls.jsonl](log/calls.jsonl) holds each call's arguments; raw replies are in `log/raw/` and re-runs in `log/verified/`. [pangeai_ids.txt](pangeai_ids.txt) lists every ID. [log/RECEIPTS.md](log/RECEIPTS.md) gives each receipt step by step, with what it was for and where the repo cites it. |
| **City boundary, data, code** | [data/boundary/](data/boundary/), [data/raw/](data/raw/), [scripts/](scripts/), [twin/](twin/), see [Repo map](#repo-map) |

**How to check us:**
- **The whole submission:** `./cli.sh validate` holds the repo to the brief and to the organizers' answers, rule by rule ([scripts/validate.py](scripts/validate.py)). It checks:
  - the README points to every part;
  - every receipt was re-run and gave back the same call_id;
  - the plan's ref holds every shape;
  - each hazard is lower than today and no other hazard rises;
  - every project number has a receipt or a named step;
  - the twin draws every project;
  - the film is about a minute long and opens with the PangeAI logo.
- **The twin:** `./cli.sh validate --twin` serves it, opens it in headless Chrome and switches on each worst case and the heat, in Today and in Redesign 2031 ([scripts/twin_check.cjs](scripts/twin_check.cjs)). It fails on any page error, on a flood with no water, on a fire that doesn't start, or on a 2031 project the map doesn't draw.
- **Every logged call:** `./cli.sh replay` re-runs every logged call against PangeAI.
- **The README's numbers:** the results between `report:` markers are written by `./cli.sh report` ([scripts/report.py](scripts/report.py)) from verified receipts only, and `./cli.sh report --check` fails if a number is edited by hand.

## Locks
<!-- report:locks -->
Potsdam (boundary `b9bd66a0cd971fbe`, 188 km²): **203,777 residents** in 2025, all housed in the plan. 2 hazards over the threshold: **river flood** and **wildfire**. Receipt `a1064478d4cc99c9`, details in [log/baseline.md](log/baseline.md).
<!-- /report:locks -->

## Hazard-proof (30)
<!-- report:hazard -->
**Plan for re-scoring:** shapes ref **`9580d5520d8e91c5`**, saved with `save_shapes` in 3 appended batches (receipts `091900bc4544ae8f`, `bac1de4b53173880`, `4af3a4ab440db485`). GeoJSON: [data/projects/design_v2.geojson](data/projects/design_v2.geojson). It is the whole city: 15 new quarter parts, 124 staying city parts, each with `residents` and `built_m2` (building footprint, the GHSL measure). Residents placed: 203,777 of 203,777, so everyone stays. Emptied land is left out.

Judged with `read_sites` at the worst-case layers (17 pages, receipts in [data/projects/design.json](data/projects/design.json), first `1ebd7452ffe51ca2`); today from `check_city` (`a1064478d4cc99c9`).

| Hazard | Residents in zone today | In the plan | Footprint in zone today | In the plan |
|---|---:|---:|---:|---:|
| River flood, 1-in-500 | 32,484 | **0** (−100%) | 2,121,424 m² | **2 m²** (−99.9999%) |
| Wildfire (WUI 2020 + 2017–24 burns) | 201,632 | **57,398** (−71.5%) | 11,499,881 m² | **2,282,142 m²** (−80.2%) |

No one moves into another zone: `check_city` has 0 residents in quake_pga, liquefaction, landslide, hot_days today, and the new quarters sit outside all of them. flood_coast: no number (inland).
<!-- /report:hazard -->

**How the plan gets there:**
- **Flood:** everyone in an H3 hex the worst-case flood touches moves to a new quarter.
- **Wildfire:** the homes most exposed at the forest edge move next.
- **The judged zones are fixed** (JRC flood depth, WUI 2020 + 2017–24 burns), so only where people live changes the score.
- **The defences are on top of that.** The canals, raised substations, pumps and sprinklers below are our own case, made with PangeAI data, and do not change the judged counts.
- **No forest is cleared** for firebreaks, which would cost the Sustainable score.

Rebuild the table's inputs without calls: `./cli.sh judge --from-log`.

**Each solved hazard in the twin, today and then on the 2031 plan** (the counts are the judged ones from the table above: `check_city` `a1064478d4cc99c9` today, `read_sites` over the plan):

| River flood, 1-in-500 years | Wildfire |
|---|---|
| ![River flood: today the water stands between the old town's buildings, with the flooded homes in pink by depth; on the 2031 plan the flood plain is wetland and the homes have moved out](docs/img/flood.webp) | ![Wildfire: today the fire's reach colours the city's homes orange; on the 2031 plan the forest-edge homes are gone, the fire burns in the forest, and the sprinkler line, camera towers and firefighting water guard the homes that stay](docs/img/wildfire.webp) |
| 32,484 residents in the zone today, **0** in the plan | 201,632 residents in the zone today, **57,398** in the plan |

![Redesign 2031: arcs carry 144,656 people from the flood plain and the forest edge to the 15 new quarters by the railway](docs/img/film_redesign.jpg)

## Smart (15)
![The 64 drinking and mist fountains (blue drops) in the twin's 2031 heat view, each within 250 m of the people on hot ground](docs/img/twin_heat_2031.jpg)

<!-- report:smart -->
Every number below comes from a receipt or from a named step in [scripts/23_projects.py](scripts/23_projects.py) and [scripts/27_fountains.py](scripts/27_fountains.py); assumptions are in [data/projects/assumptions.json](data/projects/assumptions.json) and [data/projects/fountains_assumptions.json](data/projects/fountains_assumptions.json), the full list in [PROJECTS.md](PROJECTS.md).

**Demand, sized for the hottest years.** Everyone's household power plus cooling in the 2041-2060 heat, the peak met by heat pumps at COP 3.

| | Value | From |
|---|---:|---|
| cooling degree days a year, 2041-2060 | 606 °C·days | `ceb76eb93d0a927a` |
| days a year above 35 °C, 2041-2060 | 10.1 days | `ceb76eb93d0a927a` |
| residents to supply | 203,777 people | `a1064478d4cc99c9` |
| cooling electricity per resident | 194 kWh a year | `ceb76eb93d0a927a` |
| demand a year | 345 GWh | `a1064478d4cc99c9`; `ceb76eb93d0a927a` |
| peak cooling load | 109 MW electric | `a1064478d4cc99c9` |

**Solar roofs on the 15 new quarters.** Every roof of the new quarters carries panels; the quarters sit on farmland where the solar atlas gives 2.99 kWh/kWp a day.

| | Value | From |
|---|---:|---|
| roof area of the quarters | 1,158,788 m² | data/projects/design_v2.geojson |
| panels | 139 MWp | data/projects/design_v2.geojson |
| power a year | 152 GWh | `c3007f2b3c1985a3`; `0c7ce5b0110ba4ef`; the 1 site reads below |

15 sites in [data/projects/power.geojson](data/projects/power.geojson), each read with `read_sites` (`023fd45efee0ae3f`).

**Solar on 30 % of today's roofs.** Retrofit on the city that stays: today's built surface from GHSL.

| | Value | From |
|---|---:|---|
| built surface of the staying city | 381,553 m² | `7c8cc0f11d6ada25` |
| panels | 13.7 MWp | `7c8cc0f11d6ada25` |
| power a year | 14.8 GWh | `7c8cc0f11d6ada25`; `8226f15d36a4e2ca` |

**Agrivoltaic parks on the sunniest safe farmland.** Res-9 hexes (10.5 ha) that are at least 80 % cropland, outside both hazard zones and protected areas, ranked by the solar atlas; panels stand on stilts, so the land stays farmed and green.

| | Value | From |
|---|---:|---|
| panels | 18.7 MWp | `7f8edea961f900af`; the 2 site reads below |
| power a year | 20.4 GWh | `7f8edea961f900af`; the 2 site reads below |

5 sites in [data/projects/power.geojson](data/projects/power.geojson), each read with `read_sites` (`6414fa4f415830cc`, `847fc79718b9e714`).

**4 wind turbines where the wind atlas is strongest.** Cells with the most wind power at 100 m that are at least 1 km from every 2031 home, outside protected areas, water and the flood.

| | Value | From |
|---|---:|---|
| turbines | 20 MW | data/projects/assumptions.json |
| power a year | 62.3 GWh | `6414fa4f415830cc`; the 2 site reads below |

4 sites in [data/projects/power.geojson](data/projects/power.geojson), each read with `read_sites` (`7f8edea961f900af`, `847fc79718b9e714`).

**The balance, and storage for the hot evenings.** Local supply against the year's demand; solar meets the cooling peak in the afternoon, the batteries carry it after sunset, and the grid links take the rest.

| | Value | From |
|---|---:|---|
| local supply a year | 249 GWh | `6414fa4f415830cc`; `847fc79718b9e714`; `7f8edea961f900af`; `023fd45efee0ae3f`; `c3007f2b3c1985a3`; `0c7ce5b0110ba4ef` |
| demand a year | 345 GWh | `ceb76eb93d0a927a`; `a1064478d4cc99c9` |
| share of demand made in the city | 0.72  | `6414fa4f415830cc`; `847fc79718b9e714`; `7f8edea961f900af`; `023fd45efee0ae3f`; `c3007f2b3c1985a3`; `0c7ce5b0110ba4ef`; `ceb76eb93d0a927a` |
| solar capacity against the cooling peak | 1.58 × | `7c8cc0f11d6ada25`; `a1064478d4cc99c9`; data/projects/design_v2.geojson |
| batteries | 435 MWh | `a1064478d4cc99c9` |

**A rail halt at every new quarter.** The quarters were placed on farmland next to the railways; each gets a halt on the nearest line, so the 144,849 people who move there live a short walk from a train.

| | Value | From |
|---|---:|---|
| residents with a halt in their quarter | 144,849 people | data/projects/design_v2.geojson |

15 sites in [data/projects/transport.geojson](data/projects/transport.geojson), each read with `read_sites` (`023fd45efee0ae3f`, `0c7ce5b0110ba4ef`, `af9ea474c4c77a81`, `c3007f2b3c1985a3`, `e594586aa675023a`).

**Trees and water where the heat lands.** The 12 res-8 hexes with the most 2031 residents under the least green and canopy (greenness and land cover at 10-250 m: street heat itself is not live yet, and hot days are a 28 km grid, so they say how hot, not where). Each is planted up to 30 % canopy, with a pond or fountain square in each.

| | Value | From |
|---|---:|---|
| cooling degree days a year, 2041-2060 | 606 °C·days | `ceb76eb93d0a927a` |
| days a year above 35 °C, 2041-2060 | 10.1 days | `ceb76eb93d0a927a` |
| street trees to plant | 4,099 trees | `6a3c9617fb2cf2fb`; the 2 site reads below |
| residents in the shaded hexes | 44,184 people | `7c8cc0f11d6ada25` |

12 sites in [data/projects/shade.geojson](data/projects/shade.geojson), each read with `read_sites` (`9a909856f5e0324d`, `afced62863442baf`).

**64 drinking and mist fountains within 250 m of the people on hot ground.** The 2041-2060 summers bring about 10 days a year above 35 °C. The people most exposed live where there is little green and no canopy, and in the new quarters, which are built up from day one. Each fountain stands on a square or street at the centre of an H3 hex: a drinking tap, a shallow splash basin that recirculates, and a mist ring that cools the air around it by evaporation on the hot afternoons. They are placed one by one where they bring the most of those people within a 250 m walk, none in the flood zone. They complement the shade project's trees: trees cool for decades once grown, fountains from the first summer.

| | Value | From |
|---|---:|---|
| days a year above 35 °C, 2041-2060 | 10.1 days | `ceb76eb93d0a927a` |
| 2031 residents on hot ground | 151,480 people | `7c8cc0f11d6ada25`; data/derived/design_v2_cells.bin; data/projects/design_v2.geojson |
| fountains | 64 fountains | `7c8cc0f11d6ada25`; `3006536abf963ada`; data/derived/design_v2_cells.bin |
| of them within reach_m | 144,209 people | `7c8cc0f11d6ada25`; data/derived/design_v2_cells.bin |
| share of the people on hot ground within reach | 95.2 % | `7c8cc0f11d6ada25`; data/derived/design_v2_cells.bin |
| people per fountain | 2,253 people | `7c8cc0f11d6ada25`; data/derived/design_v2_cells.bin |
| fountains read with no flood water at their spot | 63 fountains | `20101133198d8622`; `33ad4edac685bced`; `555d114de9e3404e`; `6e61e94e793e6729`; `95c6d1c05cd3f256`; `bc7c7b8be725441f`; `d77963e20ff1aff0`; `ea403e1fa4b1acbd`; the 2 site reads below |
| mist water on the hot days, all fountains | 311 m³ a year | `ceb76eb93d0a927a` |
| pump power, all fountains at once | 32 kW | data/projects/fountains_assumptions.json |

64 sites in [data/projects/fountains.geojson](data/projects/fountains.geojson), each read with `read_sites` (`c8ef817caf7e2eca`, `cd791197a8cba94f`).

**5 shelters on safe ground, with routes out.** One per res-7 district with 1,000 or more people still in a hazard zone in 2031 (mostly homes that stay near forest): the largest existing building outside both zones on flat ground, nearest those people. Each route follows the roads and never crosses the 1-in-500 flood.

| | Value | From |
|---|---:|---|
| people still in a hazard zone in 2031 | 54,861 people | `3006536abf963ada`; `7c8cc0f11d6ada25`; data/derived/design_v2_cells.bin |
| shelter places | 10,972 people | `3006536abf963ada`; `7c8cc0f11d6ada25`; data/projects/assumptions.json |
| shelter floor | 38,403 m² | `3006536abf963ada`; `7c8cc0f11d6ada25`; data/projects/assumptions.json |

10 sites in [data/projects/shelters.geojson](data/projects/shelters.geojson), each read with `read_sites` (`1a359c0a28261651`, `b3b057eeaf7f1c81`).
<!-- /report:smart -->

### Resilience: the grid and the railway above the flood, and the warning
The design moves people out of harm's way, but the substations, railway and power lines stay where they are. As the organizers suggested, each is raised above PangeAI's worst-case water at its spot plus freeboard, with each depth read by `read_sites` ([scripts/25_resilience.py](scripts/25_resilience.py), sites in [data/projects/resilience.geojson](data/projects/resilience.geojson)).

The homes left at the forest edge get a sprinkler line ([scripts/26_sprinklers.py](scripts/26_sprinklers.py)). Its effect is simulated in the twin's own fire: the same fire from 10 starting points, on today, the plan, and the plan with sprinklers ([scripts/fire_compare.mjs](scripts/fire_compare.mjs)).

Four more measures make the people who stay survive a fire ([scripts/28_firesafe.py](scripts/28_firesafe.py)): fire-resistant retrofits of the homes in the zone, smoke-camera towers for an earlier warning, fuel management along the edge without clear-cutting, and firefighting water within 300 m of the whole forest edge. Like the sprinklers, none of them changes the judged count, since the wildfire zone is fixed. They are the case, with data and working, that the organizers said they would weigh, and no forest is cleared for any of them.

![The twin's fire on the 2031 plan: the sprinkler line (cyan) and its battery pumps (teal) along the forest edge, the smoke-camera towers (slate triangles) and the firefighting water points (navy), with the readout counting the people the fire reaches](docs/img/twin_fire_2031.jpg)

<!-- report:resilience -->
Every number below comes from a receipt or from a named step in [scripts/25_resilience.py](scripts/25_resilience.py), [scripts/26_sprinklers.py](scripts/26_sprinklers.py) and [scripts/28_firesafe.py](scripts/28_firesafe.py); assumptions are in [data/projects/resilience_assumptions.json](data/projects/resilience_assumptions.json), [data/projects/sprinklers_assumptions.json](data/projects/sprinklers_assumptions.json) and [data/projects/firesafe_assumptions.json](data/projects/firesafe_assumptions.json), the full list in [PROJECTS.md](PROJECTS.md).

**10 drainage pumping stations at the flood's edge.** Where the 1-in-500 flood borders what stays in 2031 (homes, the new quarters, substations), each station stands on dry ground next to it and lifts the water the flood leaves behind, in hollows and behind the canals' flood gates, back into the river: its catchment's share of the 1-in-100 flood in 48 hours. Pumps cannot hold a river back at its peak, so they do not change who is in the zone; they shorten how long streets, cellars and substations stand in water.

| | Value | From |
|---|---:|---|
| pumping capacity | 50.9 m³/s | `3006536abf963ada`; data/projects/assumptions.json |
| pump power | 3.52 MW | `3006536abf963ada`; data/projects/assumptions.json |
| pump power against the city's solar capacity | 0.021  | `3006536abf963ada`; `8226f15d36a4e2ca` |

10 sites in [data/projects/resilience.geojson](data/projects/resilience.geojson), each read with `read_sites` (`091268c256260e0c`, `992cd2c940cac432`, `d8d35c4920075b66`, `dc0169e5d36f6a05`).

**95 substations raised above the worst-case flood.** The design moves people out of the flood, not the grid. Each substation the 1-in-500 flood reaches is raised on a plinth taller than PangeAI's worst-case depth at its spot plus 0.5 m freeboard, so the power stays on for the people around it.

| | Value | From |
|---|---:|---|
| substations in the worst-case flood zone | 101 substations | `655b43f5b4f678ce`; `3006536abf963ada` |
| of them with water at their spot in read_sites | 95 substations | the 13 site reads below |
| deepest water at a substation | 5 m | the 13 site reads below |
| highest plinth | 5.50 m | the 13 site reads below |
| mean plinth | 1.90 m | the 13 site reads below |

95 sites in [data/projects/resilience.geojson](data/projects/resilience.geojson), each read with `read_sites` (`1f7cc6737fc0ca86`, `2890ce30391af03d`, `38f09f131fa6399c`, `55e389b262f321f9`, `66c6c4f7507b148e`, `aad463c96bbe3519`, `bb3a02ae26b5c8f0`, `bc712b555c68398b`, `db9a943cfae03eee`, `f0d0fe9bf265cb8c`, `f3d9aa2068ce9077`, `f8a9ae1a2db189e9`, `f93b4afc48a205ba`).

**71.9 km of railway on embankments above the flood.** Track the worst-case flood reaches is lifted on embankments (or its existing ones raised) to the deepest water along each section plus 0.5 m, so the halts at the new quarters stay reachable in the flood.

| | Value | From |
|---|---:|---|
| railway sections with water along them | 160 sections | the 17 site reads below |
| length in the flood zone | 71.9 km | `885546ad4f9a7c0a`; the 17 site reads below |
| highest raise | 6 m | the 17 site reads below |

160 sites in [data/projects/resilience.geojson](data/projects/resilience.geojson), each read with `read_sites` (`021d42f64f0ada3d`, `0c8df314e52c544e`, `200078276311e5ee`, `430b5f607bdaec6f`, `46f239e5b81e277b`, `5da222b47938f57b`, `634d82c19c393d93`, `7eb474ab36b66513`, `80def63ffc677822`, `87c42219ccd1f4a4`, `aa85b4fc8dcaaeb9`, `cbc14f73a2e577bd`, `d0f12e989f434e87`, `d6224b838eb76047`, `e19d953ae6872671`, `ede96bf9edacf89c`, `f06ae937a1dce45d`).

**Pylon footings on 57 power-line sections above the flood.** Overhead lines hang far above any flood; their pylons stand in it. Each footing in the worst-case flood is raised to the deepest water along its section plus 0.5 m.

| | Value | From |
|---|---:|---|
| power line sections with water along them | 57 sections | the 6 site reads below |
| length in the flood zone | 31.8 km | `107352c4b77c0dd6`; the 6 site reads below |
| highest raise | 6.10 m | the 6 site reads below |

57 sites in [data/projects/resilience.geojson](data/projects/resilience.geojson), each read with `read_sites` (`1282b8fea18bc0d0`, `65f4278e473e1c61`, `731edca955508180`, `79197d5147664e37`, `e2cd0edae0c32852`, `e400420c1dc94ad6`).

**Defensible space round the power plant and the substations at the forest edge.** The wildfire zone stays as it is in the judges' re-run, so the grid is made to survive a fire instead: 30 m of cleared, non-flammable ground (gravel, mown grass, no stored fuel) round each substation and the HKW Potsdam-Süd plant in the zone. That is far less clearing than a firebreak through the forest, which would cost green land and biodiversity.

| | Value | From |
|---|---:|---|
| substations in the wildfire zone | 497 substations | `655b43f5b4f678ce`; `3006536abf963ada` |
| ground kept clear round them and the plant | 141 ha | `655b43f5b4f678ce`; `4931421354de0439` |

1 sites in [data/projects/resilience.geojson](data/projects/resilience.geojson), each read with `read_sites` (`6a54aa7358a03e54`).

**Warning and evacuation: who leaves when, and where to.** A river flood on the Havel is forecast days ahead: at a 48 h warning the last homes near the flood and the raised substations are checked, and anyone in a hex the water may reach leaves by rail from the halts at the new quarters. A forest fire gives about 1 h: the districts at the forest edge go to their shelter along the routes out by bus and car (at most 35 min at 15 km/h, inside the warning); on foot it would take up to 146 min, so walking is only for the nearest streets. A fire reaches a few districts at a time, not the whole zone, so the shelters keep places for a share of the people at risk; the others go to family, friends or hotels outside the zone.

| | Value | From |
|---|---:|---|
| warning before the worst flood peaks | 48 h | data/projects/resilience.json assumptions |
| warning before a forest fire reaches homes | 1 h | data/projects/resilience.json assumptions |
| shelters | 5 shelters | data/projects/shelters.geojson |
| longest drive to a shelter | 35.1 min | data/projects/shelters.geojson |
| mean drive to a shelter | 20.5 min | data/projects/shelters.geojson |
| longest walk to a shelter | 146 min | data/projects/shelters.geojson |
| mean walk to a shelter | 85.3 min | data/projects/shelters.geojson |
| people the shelters' districts hold | 54,860 people | data/projects/shelters.geojson |
| people still in a hazard zone in 2031 | 54,861 people | data/projects/projects.json |
| shelter places | 10,972 people | data/projects/projects.json |
| share of them a shelter place is kept for | 20 % | data/projects/projects.json |

5 sites in [data/projects/shelters.geojson](data/projects/shelters.geojson).

**39 km of wildfire sprinklers along the forest edge.** The plan still leaves people in the wildfire zone, and the judges' re-run keeps that zone fixed, so the homes at the forest edge are made to survive a fire instead. A sprinkler line runs along every stretch where 2031 homes in the zone meet forest or shrubland: heads every 15 m wet the gardens, roofs and the edge of the trees through the front and the ember shower after it, which is when most houses catch. Each stretch has a pump at the nearest open water (Potsdam's lakes and the Havel) and a battery charged by the city's solar, so it runs for 6 h when the grid fails. No forest is cleared, unlike a firebreak, so green land and biodiversity are kept. It does not stop a crown fire in the forest itself; it keeps sparks from turning into house fires. The largest system, sprinkler-06, covers about 15,629 people.

| | Value | From |
|---|---:|---|
| people living in the wildfire zone in 2031 (this grid) | 58,244 people | `3006536abf963ada`; `7c8cc0f11d6ada25`; data/derived/design_v2_cells.bin |
| of them within ember_m of the forest, covered by a line | 46,639 people | `3006536abf963ada`; `38180474ecad2fd5`; `7c8cc0f11d6ada25`; data/derived/design_v2_cells.bin |
| line hexes read | 182 hexes | `00c1a5b308c45907`; `03dc16ae29c0edc4`; `0b7115a5061c8573`; `122a73ff493067a6`; `21d3e16afac0da86`; `2322993b43a2d6ea`; `26808f3f4b0b9b65`; `43c7dffb81992298`; `66770bdc313d070e`; `696d38d7350d09ec`; `6eea8137cbf1f671`; `74fcc20f238205fc`; `7505cf9a67f075dd`; `7e47a0bf520cc4be`; `7f27f9becd277a87`; `8dabbb9a11c3fda7`; `948331f7fb93a321`; `9e7e8e2129cfeb2c`; `a6103b477cda9842`; `b0b20442245abff4`; `b2d0729b2029e399`; `c8e978eeb3aa8e24`; `d19c86443a3297d2`; `e12ee37d55618aa5`; `ecb35ce28365b4ec`; `f1b11149ecda51b5`; `f44f03327393cf1c`; the 1 site reads below |
| of them in the wildfire zone in read_sites | 182 hexes | `00c1a5b308c45907`; `03dc16ae29c0edc4`; `0b7115a5061c8573`; `122a73ff493067a6`; `21d3e16afac0da86`; `2322993b43a2d6ea`; `26808f3f4b0b9b65`; `43c7dffb81992298`; `66770bdc313d070e`; `696d38d7350d09ec`; `6eea8137cbf1f671`; `74fcc20f238205fc`; `7505cf9a67f075dd`; `7e47a0bf520cc4be`; `7f27f9becd277a87`; `8dabbb9a11c3fda7`; `948331f7fb93a321`; `9e7e8e2129cfeb2c`; `a6103b477cda9842`; `b0b20442245abff4`; `b2d0729b2029e399`; `c8e978eeb3aa8e24`; `d19c86443a3297d2`; `e12ee37d55618aa5`; `ecb35ce28365b4ec`; `f1b11149ecda51b5`; `f44f03327393cf1c`; the 1 site reads below |
| sprinkler systems | 33 systems | `3006536abf963ada`; `38180474ecad2fd5`; `7c8cc0f11d6ada25`; data/derived/design_v2_cells.bin |
| length of sprinkler line | 39.0 km | `3006536abf963ada`; `38180474ecad2fd5`; `7c8cc0f11d6ada25`; data/derived/design_v2_cells.bin |
| sprinkler heads | 2,617 heads | `3006536abf963ada`; `38180474ecad2fd5`; `7c8cc0f11d6ada25`; data/derived/design_v2_cells.bin |
| water flow, all systems at once | 785 L/s | `3006536abf963ada`; `38180474ecad2fd5`; `7c8cc0f11d6ada25`; data/derived/design_v2_cells.bin |
| water for one full run, all systems | 16,958 m³ | `3006536abf963ada`; `38180474ecad2fd5`; `7c8cc0f11d6ada25`; data/derived/design_v2_cells.bin |
| pump power, all systems | 503 kW | `3006536abf963ada`; `38180474ecad2fd5`; `7c8cc0f11d6ada25`; data/derived/design_v2_cells.bin |
| battery for one full run, all systems | 3.77 MWh | `3006536abf963ada`; `38180474ecad2fd5`; `7c8cc0f11d6ada25`; data/derived/design_v2_cells.bin |
| longest main from the water to its line | 1.49 km | `3006536abf963ada`; `38180474ecad2fd5`; `7c8cc0f11d6ada25`; data/derived/design_v2_cells.bin |
| highest lift from the intake to the line | 33.8 m | `7c8cc0f11d6ada25` |
| forest cleared for it | 0 ha | `38180474ecad2fd5`; data/derived/design_v2_cells.bin |
| residents the twin's fire reaches, mean of 10 fire starts: today | 153,487 people | data/projects/fire_sim.json |
| the same, 2031 design without the sprinklers | 42,166 people | data/projects/fire_sim.json |
| the same, 2031 design with the sprinklers | 16,345 people | data/projects/fire_sim.json |
| fewer residents reached thanks to the sprinklers | 61.2 % | data/projects/fire_sim.json |

215 sites in [data/projects/sprinklers.geojson](data/projects/sprinklers.geojson), each read with `read_sites` (`1245c34a583af21b`, `1298335434490ca5`, `1e8b8b3dee6d8b40`, `5033cc04dd41dd88`, `609c6720f606aca7`, `beb9a43f86a59781`).

**Fire-resistant retrofits for 8,631 homes in the wildfire zone.** Most houses lost in a wildfire catch from embers and small flames at the walls, not from the front itself. Every home that stays in the wildfire zone in 2031 gets ember-proof mesh on its vents, gutter guards, sealed eaves and a 1.5 m strip of gravel round the walls, with nothing that burns in it; the 7,313 within 100 m of the forest go first. It is cheap per house and the trees stay. The new quarters are built to the same standard from the start.

| | Value | From |
|---|---:|---|
| homes that stay in the wildfire zone in 2031 | 8,631 homes | `0bbec20fe355bb6d`; `3006536abf963ada`; `38180474ecad2fd5`; `7c8cc0f11d6ada25`; data/derived/design_v2_cells.bin |
| of them within ember_m of the forest, first | 7,313 homes | `0bbec20fe355bb6d`; `3006536abf963ada`; `38180474ecad2fd5`; `7c8cc0f11d6ada25`; data/derived/design_v2_cells.bin |
| cost of the retrofits | 51.8 M€ | `0bbec20fe355bb6d`; data/projects/firesafe_assumptions.json |
| cost of the first round | 43.9 M€ | `0bbec20fe355bb6d`; data/projects/firesafe_assumptions.json |
| residents in the wildfire zone today (2025) in the hexes read, per PangeAI | 96,201 people | `584b14b528eb1250`; `5aab5dd9531d00f7`; `b7e762fc3279bdd0`; `b96906aad387333a`; `ead5a82d02d1dbe5`; the 1 site reads below |
| forest cleared for it | 0 ha | data/derived/design_v2_cells.bin |

40 sites in [data/projects/firesafe.geojson](data/projects/firesafe.geojson), each read with `read_sites` (`3bf49b8f9b5a6391`).

**5 smoke-camera towers over the forests.** A fire found sooner is a smaller fire and a longer warning. Cameras on 40 m towers on the highest ground watch every forest and shrubland cell in the wildfire zone within 8 km and raise the alarm in about 10 minutes, where a call from the public takes about 30. That adds time to the 1 h warning the shelters' routes are planned for (data/projects/resilience_assumptions.json), and the fire brigade reaches the fire while it is still small.

| | Value | From |
|---|---:|---|
| smoke-camera towers | 5 towers | `3006536abf963ada`; `38180474ecad2fd5`; `7c8cc0f11d6ada25` |
| forest and shrubland cells in the wildfire zone watched | 100 % | `3006536abf963ada`; `38180474ecad2fd5` |
| warning gained | 20 min | data/projects/firesafe_assumptions.json |

5 sites in [data/projects/firesafe.geojson](data/projects/firesafe.geojson), each read with `read_sites` (`b30a3659fdb143ab`).

**117 ha of forest edge thinned and grazed, not cleared.** Along the sprinkler line the first 30 m of forest is thinned of its undergrowth, dead wood and low branches, and grazed by sheep and goats in turns through the season, with mown grass between the gardens and the trees. A ground fire there stays low and slow and cannot climb into the crowns or throw as many embers at the houses. The canopy stays, so the green land, the shade and almost all of the carbon stay; the carbon in the undergrowth taken out is counted in the table below.

| | Value | From |
|---|---:|---|
| forest edge along the homes | 39.0 km | `3006536abf963ada`; `38180474ecad2fd5`; `7c8cc0f11d6ada25`; data/derived/design_v2_cells.bin |
| forest thinned and grazed | 117 ha | `3006536abf963ada`; `38180474ecad2fd5`; `7c8cc0f11d6ada25`; data/derived/design_v2_cells.bin; data/projects/firesafe_assumptions.json |
| biomass carbon in the edge forest | 3.82 t C/ha | `7c8cc0f11d6ada25`; `38180474ecad2fd5` |
| biomass carbon removed with the undergrowth | 44.7 t C | `7c8cc0f11d6ada25`; data/projects/firesafe_assumptions.json |
| green land lost | 0 ha | `38180474ecad2fd5` |
| grazing animals | 234 sheep or goats | data/projects/firesafe_assumptions.json |

**Firefighting water within 300 m of the whole forest edge.** A fire engine carries a few thousand litres. Every stretch of the forest edge where 2031 homes stand gets firefighting water within 300 m: a suction point with a hard standing for the engines at the nearest lake or the Havel where it is that close (the sprinkler pumps draw from the same water), or else a buried tank of 192 m³, 96 m³/h for 2 h, the German fire-water rule for homes (DVGW W 405).

| | Value | From |
|---|---:|---|
| water points along the forest edge | 68 points | `3006536abf963ada`; `38180474ecad2fd5`; `7c8cc0f11d6ada25`; data/derived/design_v2_cells.bin |
| of them suction points at open water | 9 points | `3006536abf963ada`; `38180474ecad2fd5`; `7c8cc0f11d6ada25`; data/derived/design_v2_cells.bin |
| of them buried tanks | 59 tanks | `3006536abf963ada`; `38180474ecad2fd5`; `7c8cc0f11d6ada25`; data/derived/design_v2_cells.bin |
| water in the tanks | 11,328 m³ | data/projects/firesafe_assumptions.json |
| water points read | 68 points | `3b4954374215dd6d`; `5b898061d60fa4b6`; `8e994640c1d8dd0e`; `926405a3d843b10d`; `98e2ab9de359da0b`; `ab14de1b01b13231`; `b74bec33e2ce0ed9`; `e42a1962e8882bba`; the 1 site reads below |

68 sites in [data/projects/firesafe.geojson](data/projects/firesafe.geojson), each read with `read_sites` (`d6add03f27530fdb`).
<!-- /report:resilience -->

## Sustainable (15)
<!-- report:sustainable -->
Every number below comes from a receipt or from a named step in [scripts/23_projects.py](scripts/23_projects.py); assumptions are in [data/projects/assumptions.json](data/projects/assumptions.json), the full list in [PROJECTS.md](PROJECTS.md).

**Land kept green and carbon-rich.** The quarters seal only their footprint; the flood plain given back becomes wetland and the forest plots forest, so green land grows against today; the parks keep farming under the panels.

| | Value | From |
|---|---:|---|
| green land today | 15,022 ha | `a1064478d4cc99c9` |
| biomass carbon today | 574,032 t C | `a1064478d4cc99c9` |
| biomass carbon on the quarters' land today | 442 t C | `7c8cc0f11d6ada25`; data/derived/design_v2_cells.bin |
| green land the quarters seal | 115 ha | `c3007f2b3c1985a3`; `0c7ce5b0110ba4ef`; the 1 site reads below |
| built-up land given back to green | 1,586 ha | `ad7d7347e3c8df86`; `a48aaf4a998204b4`; `433af18a603cca09`; the 3 site reads below |
| green land in 2031 | 16,494 ha | `a1064478d4cc99c9`; `c3007f2b3c1985a3`; `0c7ce5b0110ba4ef`; `ad7d7347e3c8df86`; `a48aaf4a998204b4`; `433af18a603cca09`; the 4 site reads below |
| green land change | 1,471 ha | `a1064478d4cc99c9`; `c3007f2b3c1985a3`; `0c7ce5b0110ba4ef`; `ad7d7347e3c8df86`; `a48aaf4a998204b4`; `433af18a603cca09`; the 4 site reads below |
| biomass carbon sealed by the quarters | 119 t C | `7c8cc0f11d6ada25`; `c3007f2b3c1985a3`; `0c7ce5b0110ba4ef`; the 1 site reads below |
| biomass carbon in 2031, before regrowth | 573,913 t C | `a1064478d4cc99c9` |

6 sites in [data/projects/green.geojson](data/projects/green.geojson), each read with `read_sites` (`023fd45efee0ae3f`, `a4dabfa53c2e77d0`, `d0e3d34944c7671f`, `f259dad1712433eb`).
<!-- /report:sustainable -->

## Flair (40)
Everything below is in the twin itself, not only in the film:

| The 1-in-500 flood as a fluid in the 3D city | Both worst cases at once on the 2031 city |
|---|---|
| ![Flood water standing between the buildings of the 3D twin](docs/img/film_flood_again.jpg) | ![The finale: flood and fire together on the redesigned city](docs/img/film_finale.jpg) |

- **A twin you can break.**
  - **The city:** 53,634 buildings on the LGB's 1 m laser terrain, in a 5 km ring of the surrounding landscape.
  - **The hazards:** switch the worst cases on one by one or together. The river rises through 1-in-10, 1-in-100 and 1-in-500 years as a flowing fluid on H3 hexes; fire spreads through the WUI fuel; heat builds where nothing shades.
  - **Click any building** for its residents and every PangeAI value at its spot, each with its receipt.
  - **Live damage:** while a flood or fire runs, the readout counts buildings under water by depth, people, and euros of damage on JRC's depth-damage curve.
- **Today ↔ 2031.** One switch plays the redesign:
  - homes on the flood plain and among the forest sink;
  - the new quarters rise on safe farmland at a rail line;
  - the flood plain turns to wetland and the forest plots to forest;
  - every hazard re-plays on the new city, with today struck through beside it.
- **The 2031 defences, drawn and simulated.** In the plan's flood view you see the 10 drainage pumping stations, the substations on plinths and the railway on embankments. In the fire view you see the 39 km sprinkler line with its 33 battery pumps, 5 smoke-camera towers and 68 firefighting water points; the twin's fire stops at the wet line, and the plan with sprinklers reaches 61% fewer residents than without them. In the heat view you see the 64 drinking and mist fountains within 250 m of 95% of the people on hot ground.
- **The green city.** In 2031 (or with its checkbox) 163,358 trees stand along the streets, in the parks and in the yards, and every building but the landmarks gets a planted roof and climbing plants. Sanssouci, the Neuer Garten, Babelsberg, the churches and the old town keep their face. The trees are placed by rule, not surveyed, and the hazards do not count them ([twin/POTSDAM.md](twin/POTSDAM.md#the-green-city)).
- **Streets into canals.** A slider turns every street wider than X m into a canal, carved into the terrain grid itself. The flood fluid finds it, and the twin shows the water the canals hold and the flooded land they save (−10% of the 1-in-10 flood for every street ≥ 3 m, 5 m deep). The details are in [twin/POTSDAM.md](twin/POTSDAM.md#canals).
- **Smart systems drawn where they go.** Solar roofs, agrivoltaic parks, wind turbines, rail halts, shade hexes and shelters with their routes are layers in the twin ([data/projects/](data/projects/)). Each was placed by a script from PangeAI data and read back with `read_sites`.
- **A scorecard with receipts** (`twin/web/scorecard.js`): today → 2031 for each judged category, each number with chips that open its PangeAI receipt.
- **Every PangeAI layer on the ground.** Sentinel-2 2025 and 2021, 10 m land cover, the model's finds and 21 more PangeAI grids are draped on the terrain under the 3D city, each with its legend and receipts. The aerial photos go down to 0.3 m a pixel near the camera ([twin/POTSDAM.md](twin/POTSDAM.md#pangeai-layers)).
- **The film** ([film/potsdam-vs-the-earth.zip](film/), 59.4 s, made with [pangeai-video/make_beats.py](pangeai-video/make_beats.py) from screen recordings of the twin). Every number on screen comes from a receipt or a file in the repo:
  - 188 km²: `find_place` receipt `39e8dfc8fa4b7d2c`.
  - Today, 32,484 in the flood zone, 201,632 in the wildfire zone and 203,777 residents: `check_city` receipt `a1064478d4cc99c9`.
  - In 2031, 0 and 57,398, so 144,234 fewer in the wildfire zone: `read_sites` over plan `9580d5520d8e91c5`, receipts `1ebd7452ffe51ca2` and the 16 after it in [data/projects/design.json](data/projects/design.json).
  - 144,656 people move to 15 quarters, and 3,122 ha of flood plain become wetland: [data/projects/design_v2.json](data/projects/design_v2.json).
  - The rlx model's 1,484 finds, 84.7% of held-out pixels right, and 1,479 of the finds on mapped buildings or built-up land: [model/report.json](model/report.json).
  - 63 of the 68 building finds (93%) lie on land the plan clears: [pangeai-video/film_numbers.json](pangeai-video/film_numbers.json).
- **Proof built in.** `./cli.sh validate` and `./cli.sh replay` (see [For the judges](#for-the-judges)).

## Bonus model (+10)
<!-- report:bonus -->
Models that read imagery alone, code in [model/aerial.py](model/aerial.py), [model/sentinel.py](model/sentinel.py), [model/train.py](model/train.py), [model/train_rlx.py](model/train_rlx.py), [model/twin_finds.py](model/twin_finds.py), [model/twin_layers.py](model/twin_layers.py). The judges draw 10 finds at random; ten drawn the same way, with our own check of each, are in [model/report.json](model/report.json).

**Sentinel-2, 10 m: rlx U-Net (118,807 weights), 2500 steps on metal**. Images from `find_scenes`: `6c597a14529ecf56`, `b0e5af4ee0ff9711` (main scene 2025-07-01).

- **Teacher:** PangeAI building footprints (receipt 0bbec20fe355bb6d) and ESA WorldCover 2021 at 10 m in PangeAI land_cover (12 export_grid boxes, ece0443d8bdfb412 ... 1608e6ea18d25b2f). The model sees only the image's pixels.
- **Held out** (areas it never trained on): **85%** of 744,354 pixels right, on 2,966,439 training pixels.

| Class | Precision | Recall | Test pixels |
|---|---:|---:|---:|
| water | 94% | 98% | 67,707 |
| building | 47% | 38% | 20,458 |
| liveable | 57% | 73% | 47,067 |
| building site | 26% | 50% | 1,162 |
| trees | 95% | 89% | 366,564 |
| grass and parks | 75% | 82% | 147,029 |
| cropland | 82% | 80% | 94,367 |

- **Finds:** [model/finds.geojson](model/finds.geojson), **1,484** inside a hazard zone (68 building, 71 liveable, 6 building site, 1,339 park); 1,476 in the wildfire zone, 298 in the river flood zone. Each find lists the H3 hexagons it covers.
- **Checked against data the model never saw:** 1,479 of 1,484 finds (99.7%) hold up, by class: a building needs an Overture footprint, liveable land a footprint or GHSL built surface, a park greenness (NDVI) of 0.4 or more or trees of 3 m or more, a building site NDVI under 0.4.

**Aerial photos, high resolution: rlx U-Net (118,375 weights), 3000 steps on metal**, 2 m pixels. Input: aerial photos DOP20c (© GeoBasis-DE/LGB, dl-de/by-2-0) at 2 m, model/aerial.py; cut to the box of the Sentinel-2 scene `6c597a14529ecf56`, `b0e5af4ee0ff9711` (`find_scenes`).

- **Teacher:** PangeAI building footprints (receipt 0bbec20fe355bb6d) and ESA WorldCover 2021 at 10 m in PangeAI land_cover (12 export_grid boxes, ece0443d8bdfb412 ... 1608e6ea18d25b2f). The model sees only the image's pixels.
- **Held out** (areas it never trained on): **83%** of 18,608,850 pixels right, on 74,160,975 training pixels.

| Class | Precision | Recall | Test pixels |
|---|---:|---:|---:|
| water | 94% | 98% | 1,692,675 |
| building | 46% | 46% | 427,011 |
| liveable | 55% | 71% | 1,305,591 |
| building site | 27% | 37% | 28,952 |
| trees | 94% | 86% | 9,123,950 |
| grass and parks | 73% | 78% | 3,671,654 |
| cropland | 80% | 81% | 2,359,017 |

- **Finds:** [model/finds_hr.geojson](model/finds_hr.geojson), **1,832** inside a hazard zone (83 building, 29 liveable, 0 building site, 1,720 park); 1,821 in the wildfire zone, 400 in the river flood zone. Each find lists the H3 hexagons it covers.
- **Checked against data the model never saw:** 1,831 of 1,832 finds (99.9%) hold up, by class: a building needs an Overture footprint, liveable land a footprint or GHSL built surface, a park greenness (NDVI) of 0.4 or more or trees of 3 m or more, a building site NDVI under 0.4.

![The finds over the Sentinel-2 image, by class](model/finds.jpg)

![The high-resolution finds over the aerial photos, by class](model/finds_hr.jpg)

Run it: `./cli.sh model`.
<!-- /report:bonus -->

## Where the data runs out
- **Coastal flood:** `check_city` gives no number for Potsdam (inland); not scored.
- **Soil carbon** is not served yet (`soil_carbon` pending in `list_layers`, receipt `e4ed8844b6adfe00`), so Sustainable counts above-ground biomass carbon only, and biomass is the 2010 map.
- **Heat** has no street-level layer yet (`street_heat` pending): the shade project ranks hexes by greenness and canopy height instead, and `hot_days` is a 28 km climate cell (10 days a year over 35 °C in 2041–2060, under the 30-day rule), so heat is not a scored zone.
- **Flood zones are static** (JRC, 1-in-500 depth): canals and defences cannot change the judged counts; our fluid simulation and its numbers are our own case, not PangeAI's.
- **Wildfire** is a class map (WUI 2020 + burns 2017–24), not fire behaviour: 59% of the city's area and 99% of its people are in it, so a plan can lower it only by moving people, not by firebreaks.
- **Residents in the twin** are our estimate per building (GHSL 2025 shared by floor area); they land within 3% of `check_city` on the flood and 0.1% on wildfire. The judged numbers are PangeAI's, not ours.
- **Bonus model labels** are WorldCover 2021 at 50 m, so the model learns 50 m-pure classes; a patch it calls built-up can be a car park or a yard as well as a roof.

## Run the twin
The built Potsdam data and the renderer are committed, so no build is needed: `./cli.sh` serves the twin on http://localhost:8124/ with only `python3`. Open it in a browser with WebGPU (recent Chrome, Edge or Safari). `?gl=1` forces the WebGL2 fallback.

The full guide is [twin/POTSDAM.md](twin/POTSDAM.md). It covers the simulator, the 2031 projects on the map, the map, satellite and PangeAI layers, the canals, rebuilding the data and the tests.

```sh
./cli.sh            # serve the committed build on http://localhost:8124/ and open it
./cli.sh api        # same, with the Rust API server (/api/v1, marks)
./cli.sh build      # rebuild all Potsdam data (Rust, duckdb, network), then serve
./cli.sh test       # Rust tests + headless-Chrome check

./cli.sh venv       # Python packages for the data scripts and the model (.venv, uv)
./cli.sh login      # sign in to PangeAI once
./cli.sh design     # the 2031 design from the PangeAI exports (no calls)
./cli.sh judge      # save_shapes + read_sites over the design (--from-log: no calls)
./cli.sh projects   # power, transport, shade, shelters, green (calls PangeAI)
./cli.sh model      # bonus model on Sentinel-2 (--source dop: the 2 m aerial version)
./cli.sh sentinel   # pull a Sentinel-2 scene (find_scenes, logged)
./cli.sh twinlayers # the twin's Sentinel-2, land cover, model and PangeAI grid layers (no calls)
./cli.sh report     # README results from the verified receipts (--check)
./cli.sh validate   # the whole submission against the brief (--online, --twin)
./cli.sh replay     # re-run every logged call: the same call_id must come back
./cli.sh receipts   # log/RECEIPTS.md, every ID in the order the work used them
./cli.sh film       # the one-minute film into film/
./cli.sh help
```

These project scripts are run on their own. Each calls PangeAI through `scripts/pangeai.py`, which logs every receipt:
- [scripts/25_resilience.py](scripts/25_resilience.py): substations, railway, power lines, defensible space and warning.
- [scripts/26_sprinklers.py](scripts/26_sprinklers.py): the sprinkler line. `--twin` writes the twin's copy.
- [scripts/27_fountains.py](scripts/27_fountains.py): the fountains. `--twin` writes the twin's copy.
- [scripts/28_firesafe.py](scripts/28_firesafe.py): retrofits, camera towers, fuel management and firefighting water. `--twin` writes the twin's copy.

Three more steps make no calls:
- `node scripts/fire_compare.mjs` runs the fire comparison.
- `python3 -I scripts/twin_pumps.py` writes the pumping stations for the twin.

`PORT=9000 ./cli.sh` changes the port, and `OPEN=0` skips opening the browser.

## Repo map
| Path | What |
|---|---|
| `cli.sh` | One entry point: run, rebuild, judge, report, validate (`./cli.sh help`) |
| `data/boundary/` | City boundary and every saved ref |
| `data/raw/grids/` | PangeAI rasters at 50 m: hazards, land cover, people and land, energy and climate, building height. `10m/` holds land cover at 10 m in 12 boxes. |
| `data/raw/scenes/` | Sentinel-2 scenes from `find_scenes`, clipped to the city |
| `data/raw/features/` | PangeAI features: buildings, roads, substations, power lines, power plants, railways, waterways, protected areas |
| `data/derived/` | Our own computed data (made by `scripts/`) |
| `data/projects/` | The 2031 design, its judged totals, and every project with its numbers, receipts and assumptions |
| `PROJECTS.md` | Every project number with its receipt or step |
| `log/` | `calls.jsonl` (every call), `raw/` (replies), `verified/` (re-runs), `RECEIPTS.md`, `baseline.md` |
| `pangeai_ids.txt` | Every PangeAI ID: call_ids, refs |
| `scripts/` | PangeAI client, design, judge, projects, report and validation, numbered in run order |
| `twin/` | The 3D digital twin: Rust pipeline, static web app, Potsdam data ([twin/POTSDAM.md](twin/POTSDAM.md)) |
| `model/` | Bonus imagery models, the Sentinel-2 puller and the twin's layers |
| `docs/img/` | The README's pictures: screenshots of the twin and stills from the film |
| `pangeai-video/`, `film/` | The film's sources and the one-minute film |
