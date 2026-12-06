# Bonus model: test scores

Scored on 600,000 pixels in held-out 1 km tiles the model never trained on.
Overall accuracy: **88.3 %**.

| Class | Precision | Recall | F1 | Test pixels |
|---|---:|---:|---:|---:|
| other | 93.7 % | 95.7 % | 94.7 % | 489,823 |
| building | 57.4 % | 41.1 % | 47.9 % | 21,046 |
| building_site | 81.2 % | 7.1 % | 13.0 % | 6,534 |
| park | 19.6 % | 4.2 % | 6.9 % | 13,956 |
| liveable_area | 63.3 % | 75.0 % | 68.6 % | 68,641 |

Confusion matrix (rows: map label, columns: model):

| | other | building | building_site | park | liveable_area |
|---|---|---|---|---|---|
| **other** | 468,729 | 2,672 | 54 | 1,896 | 16,472 |
| **building** | 3,632 | 8,645 | 14 | 58 | 8,697 |
| **building_site** | 4,832 | 80 | 461 | 63 | 1,098 |
| **park** | 9,666 | 77 | 5 | 586 | 3,622 |
| **liveable_area** | 13,177 | 3,592 | 34 | 381 | 51,457 |

Labels come from map data (OSM / Overture), which is itself incomplete and
not from the image date, so part of the 'error' is the map, not the model.
