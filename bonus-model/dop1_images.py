"""DOP step 1: download the Brandenburg orthophotos for Potsdam and build a 1 m mosaic.

Source: Digitale Orthophotos DOP20 RGBI of the LGB Brandenburg, 1 km tiles with
red, green, blue and near-infrared at 20 cm, free under dl-de/by-2-0:
https://data.geobasis-bb.de/geobasis/daten/dop/rgbi_tif/

Every tile that touches the Potsdam boundary is downloaded (about 230 x 80 MB) and
averaged to 1 m. The 20 cm originals stay in data_dop/zips/ for the judges' crops.

Writes data_dop/dop_1m.tif and output_dop/dop_preview_5m.tif (+ .jpg).
"""
from __future__ import annotations

import concurrent.futures as cf
import time

import numpy as np
import requests

import dop_common as D


def needed_tiles():
    from shapely.geometry import box

    area = D.boundary_geom_utm().buffer(100)
    return [t for t in D.tiles() if box(t[0] * 1000, t[1] * 1000, (t[0] + 1) * 1000, (t[1] + 1) * 1000).intersects(area)]


def download(e: int, n: int) -> tuple[int, int, str]:
    path = D.zip_path(e, n)
    if path.exists() and path.stat().st_size > 1_000_000:
        return e, n, "cached"
    url = D.DOP_URL.format(e=e, n=n)
    part = path.with_suffix(".part")
    for attempt in range(5):
        try:
            with requests.get(url, stream=True, timeout=120) as r:
                if r.status_code == 404:
                    return e, n, "missing"
                r.raise_for_status()
                with open(part, "wb") as f:
                    for chunk in r.iter_content(1 << 20):
                        f.write(chunk)
            part.replace(path)
            return e, n, "downloaded"
        except requests.RequestException:
            time.sleep(5 * (attempt + 1))
    return e, n, "failed"


def tile_to_1m(e: int, n: int):
    """(4, 1000, 1000) uint8 RGBI at 1 m for tile (e, n), or None, plus info."""
    from rasterio.enums import Resampling
    from rasterio.transform import from_origin
    from rasterio.warp import reproject

    ds = D.open_tile_20cm(e, n)
    if ds is None:
        return None, {}
    with ds:
        info = {"bands": ds.count, "res": ds.res[0], "crs": str(ds.crs), "tags": ds.tags()}
        if ds.count < 4:
            return None, info
        src = ds.read([1, 2, 3, 4])
        if src.dtype != np.uint8:                      # 16-bit delivery: bring to 8 bit
            src = np.clip(src / (256.0 if src.max() > 255 else 1.0), 0, 255).astype(np.uint8)
        out = np.zeros((4, D.TILE_PX, D.TILE_PX), dtype=np.uint8)
        reproject(src, out, src_transform=ds.transform, src_crs=ds.crs or D.CRS,
                  dst_transform=from_origin(e * 1000, (n + 1) * 1000, D.RES, D.RES), dst_crs=D.CRS,
                  resampling=Resampling.average, src_nodata=None, dst_nodata=0)
    return out, info


def main():
    import rasterio
    from rasterio.windows import Window

    D.ensure_dirs()
    todo = needed_tiles()
    print(f"{len(todo)} orthophoto tiles of 1 km touch Potsdam; downloading (about 80 MB each) ...", flush=True)
    status = {}
    t0 = time.time()
    with cf.ThreadPoolExecutor(max_workers=4) as pool:
        futs = [pool.submit(download, e, n) for e, n, _, _ in todo]
        for i, f in enumerate(cf.as_completed(futs), 1):
            e, n, s = f.result()
            status[(e, n)] = s
            print(f"  {i}/{len(todo)} dop_33{e}-{n}: {s}  ({time.time() - t0:.0f} s)", end="\r", flush=True)
    print()
    bad = [k for k, s in status.items() if s in ("failed", "missing")]
    if bad:
        print(f"  {len(bad)} tiles could not be downloaded: {bad[:10]} ... (run again to retry)")

    t, w, h = D.grid()
    infos = {}
    with rasterio.open(D.MOSAIC, "w", **D.profile(4, "uint8", nodata=0)) as dst:
        for i, (e, n, r, c) in enumerate(todo, 1):
            arr, info = tile_to_1m(e, n)
            if arr is not None:
                dst.write(arr, window=Window(c, r, D.TILE_PX, D.TILE_PX))
                infos[f"{e}-{n}"] = info
            print(f"  mosaic {i}/{len(todo)}", end="\r", flush=True)
        for b, name in enumerate(["red", "green", "blue", "nir"], 1):
            dst.set_band_description(b, name)
    print(f"\nWrote {D.MOSAIC.relative_to(D.HERE)} ({w} x {h} px at 1 m)")

    # Small georeferenced preview for the repo (5 m, true colour).
    from PIL import Image
    from rasterio.enums import Resampling
    from rasterio.transform import from_origin

    import common as C
    with rasterio.open(D.MOSAIC) as src:
        prev = src.read([1, 2, 3], out_shape=(3, h // 5, w // 5), resampling=Resampling.average)
    rgb = C.stretch_rgb(prev.astype(np.float32), lo=1, hi=99)
    prof = D.profile(3, "uint8", width=w // 5, height=h // 5,
                     transform=from_origin(t.c, t.f, 5.0, 5.0))
    prof.pop("predictor", None)
    prof.update(compress="jpeg", jpeg_quality=85, photometric="ycbcr", BIGTIFF="NO")
    with rasterio.open(D.PREVIEW, "w", **prof) as dst:
        dst.write(np.moveaxis(rgb, 2, 0))
    im = Image.fromarray(rgb)
    im.thumbnail((2400, 2400))
    im.save(D.OUT / "dop_preview.jpg", quality=85)

    sample = next(iter(infos.values()), {})
    D.log("images", source=D.DOP_SOURCE, url="https://data.geobasis-bb.de/geobasis/daten/dop/rgbi_tif/",
          tiles=len(todo), downloaded=sum(s == "downloaded" for s in status.values()),
          cached=sum(s == "cached" for s in status.values()), failed=bad,
          original=f"{sample.get('res')} m, {sample.get('bands')} bands, {sample.get('crs')}",
          tags_example=sample.get("tags"), grid=f"{D.CRS}, {D.RES} m, {w} x {h}")


if __name__ == "__main__":
    main()
