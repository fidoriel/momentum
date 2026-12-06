"""Shared paths, grids and small helpers for the bonus model.

Two grids, both UTM zone 33N (EPSG:32633) with 10 m cells and aligned to each other:

  city grid    the Potsdam boundary from data/boundary/city.geojson plus 300 m.
               Everything that is judged (predictions, finds) lives here.
  region grid  a square of REGION_KM around Potsdam (west Berlin, Falkensee, Werder,
               Teltow ...). Used only for training: more parks and building sites
               to learn from. The city grid is a window inside it.
"""
from __future__ import annotations

import datetime as dt
import json
import math
import os
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
DATA = HERE / "data"          # downloads and intermediate rasters (large ones are git-ignored)
OUT = HERE / "output"         # results that are committed
JUDGE = OUT / "judge"

BOUNDARY = REPO / "data" / "boundary" / "city.geojson"
HAZARDS = REPO / "data" / "raw" / "grids" / "hazards_50m.tif"

LABELS_REGION = DATA / "labels_region.tif"   # uint8 class per pixel, region grid (training only)
LABELS = DATA / "labels.tif"                 # same, city window (to compare finds with the map)
LABELS_ALKIS = DATA / "labels_alkis.tif"     # official cadastre ALKIS, city grid (scoring only, optional)
PRED = OUT / "prediction.tif"                # city grid: band 1 class, band 2 confidence 0-100
SCENE_RGB = OUT / "scene_rgb.tif"            # city grid: true-colour image the model saw (summer)
MODEL = OUT / "model.joblib"
THRESHOLDS = OUT / "thresholds.json"
PROVENANCE = HERE / "provenance.jsonl"

CRS = "EPSG:32633"
RES = 10.0
PAD_M = 300.0
REGION_KM = float(os.environ.get("BONUS_REGION_KM", "50"))  # override for less memory

# Seasons: months to search. The summer scene is the main one (valid mask, preview).
SEASONS = {"spring": (3, 4, 5), "summer": (6, 7, 8), "autumn": (9, 10)}
MAIN_SEASON = "summer"

BANDS = ["blue", "green", "red", "nir", "rededge1", "rededge2", "rededge3",
         "nir08", "swir16", "swir22"]

# Class index -> name. 0 means "nothing we look for" (forest, fields, water, roads...).
CLASSES = ["other", "building", "building_site", "park", "liveable_area"]
CLASS_COLOURS = {
    0: (128, 128, 128),
    1: (230, 40, 40),      # building
    2: (255, 170, 0),      # building site
    3: (40, 200, 80),      # park
    4: (180, 90, 255),     # liveable area
}
NODATA = 255

# Sentinel-2 SCL classes we do not trust: no data, saturated, cloud shadow,
# cloud medium/high probability, cirrus.
SCL_BAD = (0, 1, 3, 8, 9, 10)


def scene_path(season: str) -> Path:
    return DATA / f"scene_{season}.tif"


def scl_path(season: str) -> Path:
    return DATA / f"scl_{season}.tif"


def seasons_on_disk() -> list[str]:
    return [s for s in SEASONS if scene_path(s).exists() and scl_path(s).exists()]


def boundary_shape():
    """City boundary as a shapely geometry in lon/lat."""
    from shapely.geometry import shape
    from shapely.ops import unary_union

    gj = json.loads(BOUNDARY.read_text(encoding="utf-8"))
    feats = gj["features"] if gj.get("type") == "FeatureCollection" else [gj]
    return unary_union([shape(f["geometry"]) for f in feats])


def _city_bounds_utm():
    from rasterio.warp import transform_bounds

    w, s, e, n = boundary_shape().bounds
    x0, y0, x1, y1 = transform_bounds("EPSG:4326", CRS, w, s, e, n, densify_pts=21)
    return (math.floor((x0 - PAD_M) / RES) * RES, math.floor((y0 - PAD_M) / RES) * RES,
            math.ceil((x1 + PAD_M) / RES) * RES, math.ceil((y1 + PAD_M) / RES) * RES)


def grid():
    """(transform, width, height) of the city grid."""
    from rasterio.transform import from_origin

    x0, y0, x1, y1 = _city_bounds_utm()
    return from_origin(x0, y1, RES, RES), int(round((x1 - x0) / RES)), int(round((y1 - y0) / RES))


def _region_bounds_utm():
    x0, y0, x1, y1 = _city_bounds_utm()
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    half_x = max(REGION_KM * 500.0, (x1 - x0) / 2)
    half_y = max(REGION_KM * 500.0, (y1 - y0) / 2)
    # Multiples of 10 m, so the city grid sits exactly on region pixels.
    return (math.floor((cx - half_x) / RES) * RES, math.floor((cy - half_y) / RES) * RES,
            math.ceil((cx + half_x) / RES) * RES, math.ceil((cy + half_y) / RES) * RES)


def region_grid():
    """(transform, width, height) of the training region grid."""
    from rasterio.transform import from_origin

    x0, y0, x1, y1 = _region_bounds_utm()
    return from_origin(x0, y1, RES, RES), int(round((x1 - x0) / RES)), int(round((y1 - y0) / RES))


def city_window():
    """(row_off, col_off, height, width) of the city grid inside the region grid."""
    cx0, cy0, cx1, cy1 = _city_bounds_utm()
    rx0, ry0, rx1, ry1 = _region_bounds_utm()
    _, w, h = grid()
    return int(round((ry1 - cy1) / RES)), int(round((cx0 - rx0) / RES)), h, w


def lonlat_bounds(region: bool = False):
    from rasterio.warp import transform_bounds

    x0, y0, x1, y1 = _region_bounds_utm() if region else _city_bounds_utm()
    return transform_bounds(CRS, "EPSG:4326", x0, y0, x1, y1, densify_pts=21)


def grid_bounds_lonlat():
    return lonlat_bounds(region=False)


def boundary_mask():
    """Boolean array on the city grid: True inside the city boundary."""
    from rasterio.features import rasterize
    from rasterio.warp import transform_geom
    from shapely.geometry import mapping

    t, w, h = grid()
    geom = transform_geom("EPSG:4326", CRS, mapping(boundary_shape()))
    return rasterize([(geom, 1)], out_shape=(h, w), transform=t, fill=0, dtype="uint8").astype(bool)


def profile(count: int, dtype: str, nodata=None, region: bool = False):
    t, w, h = region_grid() if region else grid()
    p = dict(driver="GTiff", width=w, height=h, count=count, dtype=dtype, crs=CRS,
             transform=t, compress="deflate", tiled=True, blockxsize=512, blockysize=512,
             BIGTIFF="IF_SAFER")
    if dtype in ("uint8", "uint16", "int16", "int32"):
        p["predictor"] = 2
    if nodata is not None:
        p["nodata"] = nodata
    return p


def log(step: str, **details):
    """Append one line to provenance.jsonl: what was used, from where, and when."""
    rec = {"step": step, "ts": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")}
    rec.update(details)
    with PROVENANCE.open("a", encoding="utf-8") as f:
        f.write(json.dumps(rec, ensure_ascii=False, default=str) + "\n")


def ensure_dirs():
    for d in (DATA, OUT, JUDGE):
        d.mkdir(parents=True, exist_ok=True)


def gdal_env():
    """GDAL settings for reading public cloud-optimised GeoTIFFs over HTTPS."""
    return dict(
        GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
        AWS_NO_SIGN_REQUEST="YES",
        GDAL_HTTP_MAX_RETRY="5",
        GDAL_HTTP_RETRY_DELAY="2",
        CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif,.TIF,.tiff",
        GDAL_HTTP_MULTIRANGE="YES",
        GDAL_HTTP_MERGE_CONSECUTIVE_RANGES="YES",
        GDAL_CACHEMAX="1024",
    )


def stretch_rgb(rgb: np.ndarray, lo=2, hi=98) -> np.ndarray:
    """(3, h, w) reflectance -> (h, w, 3) uint8 with a percentile stretch."""
    out = np.zeros(rgb.shape[1:] + (3,), dtype=np.uint8)
    valid = np.isfinite(rgb).all(axis=0) & (rgb > 0).any(axis=0)
    if not valid.any():
        return out
    for i in range(3):
        band = rgb[i]
        a, b = np.percentile(band[valid], [lo, hi])
        out[..., i] = np.clip((band - a) / max(b - a, 1e-6) * 255, 0, 255).astype(np.uint8)
    out[~valid] = 0
    return out


def read_rgb() -> np.ndarray:
    """The committed true-colour image of the city grid as (h, w, 3) uint8."""
    import rasterio
    with rasterio.open(SCENE_RGB) as s:
        return np.moveaxis(s.read(), 0, 2)
