"""Step 2: build training labels from map data (used for training only).

The model never sees these at prediction time: it predicts from the satellite
images alone. Labels say what a 10 m pixel is, over the whole training region:

  building       Overture Maps building footprints (OpenStreetMap, Microsoft, Esri ...)
  building_site  Overture Maps land use: construction, brownfield, greenfield
  park           Overture Maps land use: park, garden, recreation ground, village green
  liveable_area  Overture Maps land use: residential (homes, gardens, yards, streets)
  other          everything else (forest, fields, water, industry, roads outside homes)

Writes data/labels_region.tif (training region) and data/labels.tif (Potsdam window).
"""
from __future__ import annotations

import numpy as np
import requests

import common as C

OVERTURE_STAC = "https://stac.overturemaps.org/catalog.json"
OVERTURE_S3 = "s3://overturemaps-us-west-2/release"

SITE_CLASSES = ("construction", "brownfield", "greenfield")
PARK_CLASSES = ("park", "garden", "recreation_ground", "village_green", "playground", "dog_park")
NOT_PARK = ("nature_reserve", "national_park", "protected_landscape_area", "forest", "wood")


def latest_release() -> str:
    r = requests.get(OVERTURE_STAC, timeout=60)
    r.raise_for_status()
    return r.json()["latest"]


def duck():
    import duckdb
    con = duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial;")
    con.execute("SET s3_region='us-west-2'; SET enable_progress_bar=true;")
    return con


def query(con, release: str, theme: str, typ: str, cols: str, bbox):
    w, s, e, n = bbox
    last = None
    # Newer DuckDB reads Overture geometry as GEOMETRY, older versions as WKB bytes.
    for geom in ("geometry", "ST_GeomFromWKB(geometry)"):
        sql = f"""
            SELECT {cols}, ST_AsWKB({geom}) AS wkb
            FROM read_parquet('{OVERTURE_S3}/{release}/theme={theme}/type={typ}/*.parquet', hive_partitioning=1)
            WHERE bbox.xmin <= {e} AND bbox.xmax >= {w} AND bbox.ymin <= {n} AND bbox.ymax >= {s}
        """
        try:
            return con.execute(sql).fetchall()
        except Exception as err:  # noqa: BLE001 - retry with the other geometry form
            last = err
    raise last


def land_use_class(cls: str | None, subtype: str | None) -> int:
    cls, subtype = (cls or "").lower(), (subtype or "").lower()
    if cls in SITE_CLASSES or subtype == "construction":
        return 2
    if cls in PARK_CLASSES or (subtype == "park" and cls not in NOT_PARK):
        return 3
    if cls == "residential" or subtype == "residential":
        return 4
    return 0


def to_utm(wkbs):
    """WKB in lon/lat -> shapely geometries in the grid CRS (vectorised)."""
    import shapely
    from pyproj import Transformer

    geoms = shapely.from_wkb([bytes(b) for b in wkbs])
    tr = Transformer.from_crs("EPSG:4326", C.CRS, always_xy=True)

    def fn(xy):
        x, y = tr.transform(xy[:, 0], xy[:, 1])
        return np.column_stack([x, y])

    geoms = shapely.transform(geoms, fn)
    keep = np.isin(shapely.get_type_id(geoms), (3, 6))      # polygons and multipolygons
    return geoms[keep & ~shapely.is_empty(geoms)]


def paint(labels, geoms, value):
    from rasterio.features import rasterize

    t, w, h = C.region_grid()
    if len(geoms) == 0:
        return
    layer = rasterize(((g, 1) for g in geoms), out_shape=(h, w), transform=t, fill=0, dtype="uint8")
    labels[layer > 0] = value


def main():
    import rasterio

    C.ensure_dirs()
    bbox = C.lonlat_bounds(region=True)
    release = latest_release()
    print(f"Overture Maps release {release}")
    con = duck()

    print("Querying Overture land use ...", flush=True)
    rows = query(con, release, "base", "land_use", "class, subtype", bbox)
    by_label = {2: [], 3: [], 4: []}
    for cls, sub, wkb in rows:
        lab = land_use_class(cls, sub)
        if lab:
            by_label[lab].append(wkb)
    print("  " + ", ".join(f"{C.CLASSES[k]} {len(v):,}" for k, v in by_label.items()) + " polygons")

    print("Querying Overture buildings (a few minutes for the whole region) ...", flush=True)
    brows = query(con, release, "buildings", "building", "id", bbox)
    print(f"  {len(brows):,} buildings")

    t, w, h = C.region_grid()
    labels = np.zeros((h, w), dtype=np.uint8)
    for value in (4, 3, 2):               # priority: liveable < park < site < building
        paint(labels, to_utm(by_label[value]), value)
    paint(labels, to_utm([r[1] for r in brows]), 1)

    with rasterio.open(C.LABELS_REGION, "w", **C.profile(1, "uint8", nodata=C.NODATA, region=True)) as dst:
        dst.write(labels, 1)
    r0, c0, ch, cw = C.city_window()
    city = labels[r0:r0 + ch, c0:c0 + cw]
    with rasterio.open(C.LABELS, "w", **C.profile(1, "uint8", nodata=C.NODATA)) as dst:
        dst.write(city, 1)

    counts = {C.CLASSES[k]: int((labels == k).sum()) for k in range(len(C.CLASSES))}
    city_counts = {C.CLASSES[k]: int((city == k).sum()) for k in range(len(C.CLASSES))}
    print("Pixels per class, region:", counts)
    print("Pixels per class, Potsdam:", city_counts)
    C.log("labels", source=f"Overture Maps release {release}: buildings, base/land_use",
          classes={"building_site": SITE_CLASSES, "park": PARK_CLASSES, "liveable_area": ["residential"]},
          n_buildings=len(brows), n_land_use={C.CLASSES[k]: len(v) for k, v in by_label.items()},
          pixels_region=counts, pixels_potsdam=city_counts,
          note="labels are only used to train and to score; prediction uses the images alone")


if __name__ == "__main__":
    main()
