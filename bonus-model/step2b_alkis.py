"""Step 2b (optional): official map data for checking the model in Potsdam.

Downloads the state cadastre ALKIS for Potsdam from the LGB Brandenburg's public
OGC API (no registration): building footprints and actual land use. Used only to
score the model in Potsdam, next to the OSM / Overture labels. It is more complete
than OSM for buildings, so the precision numbers become more trustworthy.

ALKIS has no "building site" class; that class is scored against OSM only.

Source: (c) GeoBasis-DE/LGB, dl-de/by-2-0 (data changed: rasterised to 10 m)
Writes data/labels_alkis.tif (city grid; 255 = not covered).
"""
from __future__ import annotations

import time

import numpy as np
import requests

import common as C

API = "https://ogc-api.geobasis-bb.de/alkis-vereinfacht/v1"
PAGE = 5000

PARK_NUTZART = ("Sport-, Freizeit- und Erholungsfläche",)
LIVEABLE_NUTZART = ("Wohnbaufläche", "Fläche gemischter Nutzung")


def fetch(collection: str, bbox) -> list[dict]:
    url = f"{API}/collections/{collection}/items"
    params = {"f": "json", "limit": PAGE, "bbox": ",".join(f"{v:.6f}" for v in bbox)}
    feats = []
    while url:
        for attempt in range(4):
            try:
                r = requests.get(url, params=params, timeout=180)
                r.raise_for_status()
                break
            except requests.RequestException:
                if attempt == 3:
                    raise
                time.sleep(5 * (attempt + 1))
        j = r.json()
        feats += j.get("features", [])
        print(f"  {collection}: {len(feats):,}", end="\r", flush=True)
        nxt = [l["href"] for l in j.get("links", []) if l.get("rel") == "next"]
        url, params = (nxt[0], None) if nxt and j.get("features") else (None, None)
    print()
    return feats


def to_utm(feats):
    import shapely
    from pyproj import Transformer
    from shapely.geometry import shape

    geoms = np.array([shape(f["geometry"]) for f in feats if f.get("geometry")], dtype=object)
    if len(geoms) == 0:
        return geoms
    tr = Transformer.from_crs("OGC:CRS84", C.CRS, always_xy=True)

    def fn(xy):
        x, y = tr.transform(xy[:, 0], xy[:, 1])
        return np.column_stack([x, y])

    return shapely.transform(geoms, fn)


def main():
    import rasterio
    from rasterio.features import rasterize

    C.ensure_dirs()
    bbox = C.grid_bounds_lonlat()
    print("Downloading ALKIS for Potsdam from the LGB OGC API ...", flush=True)
    nutz = fetch("nutzung", bbox)
    geb = fetch("gebaeude_bauwerk", bbox)

    t, w, h = C.grid()
    labels = np.full((h, w), C.NODATA, dtype=np.uint8)
    # Everything ALKIS covers starts as "other" (0); then paint classes by priority.
    all_nutz = to_utm(nutz)
    if len(all_nutz):
        cover = rasterize(((g, 1) for g in all_nutz), out_shape=(h, w), transform=t, fill=0, dtype="uint8")
        labels[cover > 0] = 0
    for value, kinds in ((4, LIVEABLE_NUTZART), (3, PARK_NUTZART)):
        sel = [f for f in nutz if f["properties"].get("nutzart") in kinds]
        g = to_utm(sel)
        if len(g):
            layer = rasterize(((x, 1) for x in g), out_shape=(h, w), transform=t, fill=0, dtype="uint8")
            labels[layer > 0] = value
    buildings = [f for f in geb if f["properties"].get("gebnutzbez") == "Gebäude"]
    g = to_utm(buildings)
    if len(g):
        layer = rasterize(((x, 1) for x in g), out_shape=(h, w), transform=t, fill=0, dtype="uint8")
        labels[layer > 0] = 1

    with rasterio.open(C.LABELS_ALKIS, "w", **C.profile(1, "uint8", nodata=C.NODATA)) as dst:
        dst.write(labels, 1)
    counts = {C.CLASSES[k]: int((labels == k).sum()) for k in (0, 1, 3, 4)}
    print(f"{len(buildings):,} buildings, {len(nutz):,} land-use areas; pixels {counts}")
    C.log("alkis", source="ALKIS vereinfacht, LGB Brandenburg OGC API (c) GeoBasis-DE/LGB, dl-de/by-2-0",
          api=API, n_buildings=len(buildings), n_land_use=len(nutz),
          classes={"building": "gebaeude_bauwerk with gebnutzbez = Gebäude",
                   "park": PARK_NUTZART, "liveable_area": LIVEABLE_NUTZART}, pixels=counts,
          use="scoring in Potsdam only, not training")


if __name__ == "__main__":
    main()
