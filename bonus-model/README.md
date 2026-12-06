# Bonus: spotting what stands in Potsdam's hazard zones from imagery alone

A model that looks only at **aerial orthophotos** of Potsdam (red, green, blue and near-infrared)
and spots **buildings, building sites, parks and liveable areas**, then lists every find that sits
in one of the city's hazard zones: the river flood (1-in-10, 1-in-100 and the 1-in-500 worst case)
and the wildfire zone.

## Results

- [output_dop/finds.geojson](output_dop/finds.geojson): **every find** as a polygon, with class,
  confidence, hazard zones and flood depth
- [output_dop/judge/](output_dop/judge/README.md): 10 finds drawn at random, the way the jury draws,
  each with a 20 cm image crop and the hazard zones
- [output_dop/selfcheck/](output_dop/selfcheck/README.md): 30 more random finds that we checked by eye
- [output_dop/metrics.md](output_dop/metrics.md): how precise the model is on tiles it never saw
- [output_dop/finds_summary.md](output_dop/finds_summary.md): finds per class and hazard zone
- [output_dop/overview.jpg](output_dop/overview.jpg): the whole city with all finds, flood zone
  outlined blue, wildfire zone orange
- [output_dop/dop_preview_5m.tif](output_dop/dop_preview_5m.tif): the orthophoto at 5 m, georeferenced
  (the full 20 cm images are public, see Sources)
- [provenance.jsonl](provenance.jsonl): every source and step, with dates and ids

## How it works

| Step | Script | What it does |
|---|---|---|
| 1 | `dop1_images.py` | Downloads every 1 km orthophoto tile that touches Potsdam (Brandenburg DOP20 RGBI, 20 cm, flown 2024) and averages it to a 1 m mosaic. |
| 2 | `dop2_labels.py` | Builds **labels for training and scoring only**: buildings and residential areas from the official cadastre ALKIS, parks and building sites from OpenStreetMap / Overture. |
| 3 | `dop3_train.py` | Turns the photo into 33 features per pixel (colours, vegetation index, brightness, texture in 3 to 51 m windows, edges, roof and shadow details) and trains a gradient-boosted classifier. **Five-fold spatial cross-validation** on the 1 km tiles: every pixel is predicted by a model that never saw that tile's labels. |
| 4 | `dop4_finds.py` | Turns the map into finds, keeps those above their class's confidence threshold, inside the city boundary and in a hazard zone, and draws the random samples with 20 cm crops. |

**Imagery alone.** The labels only teach and score the model. At prediction time it sees nothing
but the orthophoto, so it also finds things the maps do not know yet.

**Built for precision.** The jury draws 10 finds at random and gives a point per correct find, so
the expected score is 10 x precision; how many things the model misses does not matter. Each class
therefore has a confidence threshold: the lowest confidence at which at least 90 % of its pixels
matched the labels on tile groups 1-3. Its precision is then checked on tile groups 4-5, which
played no part in choosing it (see metrics.md). A class that cannot reach the target is not
reported at all.

**Hazard zones** come from the team's PangeAI export (`data/raw/grids/hazards_50m.tif`, receipt
`3006536abf963ada` in [log/calls.jsonl](../log/calls.jsonl)), with the toolkit's own zone rules.
Permanent water is left out of every flood zone, as the toolkit's rule for the 1-in-500 flood does.

## Run it

Needs Python 3.10+, about 25 GB of free disk, 16 GB of memory and an internet connection.

```
cd bonus-model
python -m venv .venv
.venv\Scripts\activate          (macOS / Linux: source .venv/bin/activate)
pip install -r requirements.txt
python run_dop.py
```

Roughly 1 to 2 hours on a laptop, most of it downloading 18 GB of orthophotos and predicting
190 million pixels.

## Vision model on a GPU (U-Net)

With an NVIDIA GPU, `run_gpu.py` trains a **U-Net segmentation network** (ResNet-34 encoder,
ImageNet pre-trained) on the same orthophotos and labels instead of the pixel classifier, with
exactly the same cross-validation and thresholds. Results go to `output_gpu/`. Setup in
[GPU.md](GPU.md).

## Where the data runs out

- **Labels lag behind the photo.** ALKIS and OSM miss some new buildings and building sites; the
  scores count those as model errors even when the model is right.
- **Parks are partly a matter of use, not looks.** A park and a large garden or a meadow with trees
  can look alike from above; the model reports parks only where it is sure.
- **Hazard zones are 50 m cells**, so a find at a zone's edge can be in or out by one cell.

## Earlier version: Sentinel-2 (10 m satellite)

Before we knew aerial photos were allowed, we built the same idea on Sentinel-2 satellite images
(`step1_scene.py` to `step4_finds.py`, results in `output/`). At 10 m a house is one or two pixels and
parks or building sites are hard to tell from other green or bare land (scores in `output/metrics.md`).
That is why the final model uses the orthophotos.

## Sources

- Orthophotos: Digitale Orthophotos DOP20 RGBI, © GeoBasis-DE/LGB, dl-de/by-2-0,
  https://data.geobasis-bb.de/geobasis/daten/dop/rgbi_tif/ (data changed: averaged to 1 m)
- Cadastre: ALKIS vereinfacht, © GeoBasis-DE/LGB, dl-de/by-2-0,
  https://ogc-api.geobasis-bb.de/alkis-vereinfacht/v1 (data changed: rasterised to 1 m)
- Parks and building sites: Overture Maps Foundation / © OpenStreetMap contributors, ODbL
- Hazard zones: PangeAI toolkit export_grid
