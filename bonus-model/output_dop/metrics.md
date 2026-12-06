# Bonus model (orthophotos): test scores

Every number comes from **five-fold spatial cross-validation** on the 1 km orthophoto tiles:
each tile is predicted by a model trained only on the other four groups of tiles.

## What the model reports

Confidence thresholds were chosen on tile groups 1-3 (lowest confidence with at least 90 % of pixels matching the labels) and then **checked on groups 4-5**, which played no part in choosing them:

| Class | Min. confidence | Precision when chosen (groups 1-3) | **Precision on unseen groups 4-5** | Recall (4-5) |
|---|---:|---:|---:|---:|
| building | 73 | 90 % | **90 %** | 35 % |
| building_site | 45 | 21 % (target not reached) | **32 %** | 6 % |
| park | 72 | 58 % (target not reached) | **56 %** | 0 % |
| liveable_area | 85 | 80 % (target not reached) | **77 %** | 1 % |

Precision = of the pixels the model reports as this class, how many the labels agree with.
Only precision decides the bonus points (10 random finds, one point per correct find),
so the model is tuned to be sure rather than complete.

## All pixels, no thresholds

Accuracy 86.1 %, macro F1 **41.1 %** (on 1,006,503 randomly sampled labelled pixels).

| Class | Precision | Recall | F1 |
|---|---:|---:|---:|
| other | 87.6 % | 98.1 % | 92.5 % |
| building | 75.1 % | 56.7 % | 64.6 % |
| building_site | 24.6 % | 2.1 % | 3.8 % |
| park | 35.9 % | 1.8 % | 3.5 % |
| liveable_area | 59.7 % | 31.3 % | 41.1 % |

Labels: buildings and residential areas from the official cadastre ALKIS, parks and building
sites from OpenStreetMap / Overture. Labels are not from the photo date, so part of every
'error' is the label, not the model.
