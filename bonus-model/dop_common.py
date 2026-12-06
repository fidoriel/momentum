"""Shared settings for the aerial-photo (DOP) pipeline.

Grid: ETRS89 / UTM 33N (EPSG:25833, the CRS of the Brandenburg orthophotos and
ALKIS), 1 m cells, snapped to whole kilometres so every 1 km orthophoto tile is
exactly one 1000 x 1000 block of the grid. It covers the Potsdam boundary.
"""
from __future__ import annotations

import json
import math
import os
from pathlib import Path

import numpy as np

import common as C   # boundary, hazards, class names, colours, provenance log

HERE = C.HERE
REPO = C.REPO
# "gpu" = the U-Net version (gpu3_train.py): same images and labels, own prediction and outputs.
VARIANT = os.environ.get("BONUS_DOP_VARIANT", "").strip().lower()

DATA = HERE / "data_dop"
ZIPS = DATA / "zips"             # original 20 cm tiles (git-ignored, also used for judge crops)
OUT = HERE / ("output_gpu" if VARIANT == "gpu" else "output_dop")
JUDGE = OUT / "judge"
SELFCHECK = OUT / "selfcheck"

MOSAIC = DATA / "dop_1m.tif"     # 4 bands uint8: red, green, blue, near-infrared
LABELS = DATA / "labels_1m.tif"  # uint8 class per pixel (training and scoring only)
PRED = DATA / ("prediction_gpu_1m.tif" if VARIANT == "gpu" else "prediction_1m.tif")
THRESHOLDS = OUT / "thresholds.json"
MODEL = OUT / ("model_unet.pt" if VARIANT == "gpu" else "model.joblib")
PREVIEW = OUT / "dop_preview_5m.tif"

CRS = "EPSG:25833"
RES = 1.0
TILE_M = 1000                    # orthophoto tile size in metres
TILE_PX = int(TILE_M / RES)
DOP_URL = "https://data.geobasis-bb.de/geobasis/daten/dop/rgbi_tif/dop_33{e}-{n}.zip"
DOP_SOURCE = "Digitale Orthophotos DOP20 RGBI, (c) GeoBasis-DE/LGB, dl-de/by-2-0"

CLASSES = C.CLASSES
CLASS_COLOURS = C.CLASS_COLOURS
NODATA = C.NODATA


def tile_bounds_km():
    """(e0, n0, e1, n1) in km: the 1 km tiles that cover the boundary (+100 m)."""
    from rasterio.warp import transform_bounds

    w, s, e, n = C.boundary_shape().bounds
    x0, y0, x1, y1 = transform_bounds("EPSG:4326", CRS, w, s, e, n, densify_pts=21)
    e0, n0 = math.floor((x0 - 100) / 1000), math.floor((y0 - 100) / 1000)
    e1, n1 = math.ceil((x1 + 100) / 1000), math.ceil((y1 + 100) / 1000)
    test_km = os.environ.get("BONUS_DOP_TEST_KM")       # small square for testing
    if test_km:
        k = int(test_km)
        ce, cn = (e0 + e1) // 2, (n0 + n1) // 2
        e0, n0, e1, n1 = ce - k // 2, cn - k // 2, ce - k // 2 + k, cn - k // 2 + k
    return e0, n0, e1, n1


def grid():
    """(transform, width, height) of the 1 m grid."""
    from rasterio.transform import from_origin

    e0, n0, e1, n1 = tile_bounds_km()
    return from_origin(e0 * 1000, n1 * 1000, RES, RES), int((e1 - e0) * TILE_PX), int((n1 - n0) * TILE_PX)


def tiles():
    """All (e_km, n_km, row_off, col_off) tiles of the grid, row-major from the north-west."""
    e0, n0, e1, n1 = tile_bounds_km()
    out = []
    for n in range(n1 - 1, n0 - 1, -1):
        for e in range(e0, e1):
            out.append((e, n, (n1 - 1 - n) * TILE_PX, (e - e0) * TILE_PX))
    return out


def lonlat_bounds():
    from rasterio.transform import array_bounds
    from rasterio.warp import transform_bounds

    t, w, h = grid()
    b = array_bounds(h, w, t)
    return transform_bounds(CRS, "EPSG:4326", *b, densify_pts=21)


def boundary_geom_utm():
    from rasterio.warp import transform_geom
    from shapely.geometry import mapping, shape

    return shape(transform_geom("EPSG:4326", CRS, mapping(C.boundary_shape())))


def boundary_mask(window=None):
    """True inside the city boundary, on the grid (or a (row, col, h, w) window of it)."""
    from rasterio.features import rasterize
    from rasterio.transform import from_origin
    from shapely.geometry import mapping

    t, w, h = grid()
    if window:
        r, c, hh, ww = window
        t = from_origin(t.c + c * RES, t.f - r * RES, RES, RES)
        h, w = hh, ww
    return rasterize([(mapping(boundary_geom_utm()), 1)], out_shape=(h, w), transform=t,
                     fill=0, dtype="uint8").astype(bool)


def profile(count: int, dtype: str, nodata=None, width=None, height=None, transform=None):
    t, w, h = grid()
    p = dict(driver="GTiff", width=width or w, height=height or h, count=count, dtype=dtype, crs=CRS,
             transform=transform or t, compress="deflate", tiled=True, blockxsize=512, blockysize=512,
             BIGTIFF="YES")
    if dtype in ("uint8", "uint16", "int16", "int32"):
        p["predictor"] = 2
    if nodata is not None:
        p["nodata"] = nodata
    return p


def ensure_dirs():
    for d in (DATA, ZIPS, OUT, JUDGE, SELFCHECK):
        d.mkdir(parents=True, exist_ok=True)


def zip_path(e: int, n: int) -> Path:
    return ZIPS / f"dop_33{e}-{n}.zip"


def open_tile_20cm(e: int, n: int):
    """Open the original 20 cm orthophoto of tile (e, n) with rasterio, or None."""
    import zipfile

    import rasterio

    z = zip_path(e, n)
    if not z.exists():
        return None
    with zipfile.ZipFile(z) as zf:
        names = [x for x in zf.namelist() if x.lower().endswith((".tif", ".tiff"))]
    if not names:
        return None
    return rasterio.open(f"/vsizip/{z.as_posix()}/{names[0]}")


def log(step: str, **details):
    C.log(("gpu_" if VARIANT == "gpu" else "dop_") + step, **details)


def load_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))
