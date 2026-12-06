"""Step 1: download Sentinel-2 L2A scenes for spring, summer and autumn.

Source: Copernicus Sentinel-2 via Earth Search (the archive behind the PangeAI
find_scenes tool). For each season it takes the most recent date whose scenes
together cover the whole training region (about 50 x 50 km around Potsdam) with
little cloud, and mosaics the tiles of that date onto the region grid.

Several seasons help with what one summer image cannot show: a building site
changes during the year, a park greens up differently from forest and fields.

Writes data/scene_<season>.tif (10 bands, reflectance x 10000), data/scl_<season>.tif
(cloud mask), output/scene_rgb.tif (true-colour summer image of Potsdam,
georeferenced, for checking finds) and output/scene_rgb.jpg (a preview).
"""
from __future__ import annotations

import argparse
import datetime as dt
import sys
from collections import defaultdict

import numpy as np
import requests

import common as C

STAC = "https://earth-search.aws.element84.com/v1"
COLLECTION = "sentinel-2-l2a"


def search(bbox, start: str, end: str, max_cloud: float):
    body = {
        "collections": [COLLECTION],
        "bbox": list(bbox),
        "datetime": f"{start}T00:00:00Z/{end}T23:59:59Z",
        "query": {"eo:cloud_cover": {"lt": max_cloud}},
        "limit": 200,
    }
    items, url = [], f"{STAC}/search"
    while url:
        r = requests.post(url, json=body, timeout=90)
        r.raise_for_status()
        j = r.json()
        items += j.get("features", [])
        nxt = [l for l in j.get("links", []) if l.get("rel") == "next"]
        if nxt and len(items) < 3000:
            url, body = nxt[0]["href"], nxt[0].get("body", body)
        else:
            url = None
    return items


def pick_date(items, region_poly, months):
    """Most recent date whose tiles cover the region with < 5 % cloud each; else the
    date with the best coverage and least cloud."""
    from shapely.geometry import shape
    from shapely.ops import unary_union

    by_date = defaultdict(list)
    for it in items:
        d = it["properties"]["datetime"][:10]
        if int(d[5:7]) in months:
            by_date[d].append(it)
    scored = []
    for d, its in by_date.items():
        cover = unary_union([shape(i["geometry"]) for i in its]).intersection(region_poly).area / region_poly.area
        cloud = max(i["properties"]["eo:cloud_cover"] for i in its)
        scored.append((d, cover, cloud, its))
    if not scored:
        return None
    good = [s for s in scored if s[1] >= 0.99 and s[2] < 5]
    if good:
        return max(good, key=lambda s: s[0])
    return max(scored, key=lambda s: (round(s[1], 2), -s[2]))


def scale_offset(item, asset):
    rb = (asset.get("raster:bands") or [{}])[0]
    scale, offset = float(rb.get("scale", 1e-4)), float(rb.get("offset", 0.0))
    if item["properties"].get("earthsearch:boa_offset_applied"):
        offset = 0.0  # the -0.1 offset is already in the numbers
    return scale, offset


def read_band(href: str, resampling):
    import rasterio
    from rasterio.vrt import WarpedVRT

    t, w, h = C.region_grid()
    with rasterio.open(href) as src:
        with WarpedVRT(src, crs=C.CRS, transform=t, width=w, height=h,
                       resampling=resampling, src_nodata=0, nodata=0) as vrt:
            return vrt.read(1)


def download_season(season, its):
    """Mosaic all tiles of one date onto the region grid. Returns (stack, scl, info)."""
    from rasterio.enums import Resampling

    t, w, h = C.region_grid()
    its = sorted(its, key=lambda i: i["properties"]["eo:cloud_cover"])   # clearest tile wins overlaps
    stack = np.zeros((len(C.BANDS), h, w), dtype=np.uint16)
    scl = np.zeros((h, w), dtype=np.uint8)
    info = {"items": [i["id"] for i in its], "offsets": {}}
    for it in its:
        filled = scl > 0
        print(f"  {it['id']} (cloud {it['properties']['eo:cloud_cover']:.2f} %)", flush=True)
        s = read_band(it["assets"]["scl"]["href"], Resampling.nearest).astype(np.uint8)
        new = (s > 0) & ~filled
        if not new.any():
            continue
        scl[new] = s[new]
        for i, b in enumerate(C.BANDS):
            asset = it["assets"][b]
            dn = read_band(asset["href"], Resampling.bilinear).astype(np.float32)
            scale, offset = scale_offset(it, asset)
            has = new & (dn > 0)
            refl = dn[has] * scale + offset
            if offset < 0 and refl.size and (refl <= 0).mean() > 0.2:
                offset, refl = 0.0, dn[has] * scale   # offset was already applied
            info["offsets"][f"{it['id']}:{b}"] = offset
            stack[i][has] = np.clip(refl * 10000, 1, 65535).astype(np.uint16)
        print(f"    {new.mean() * 100:.0f} % of the region from this tile", flush=True)
    return stack, scl, info


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--start", default="2025-03-01")
    ap.add_argument("--end", default=dt.date.today().isoformat())
    ap.add_argument("--max-cloud", type=float, default=20.0, help="per tile, for the search")
    ap.add_argument("--seasons", default=",".join(C.SEASONS))
    args = ap.parse_args()

    import rasterio
    from shapely.geometry import box

    C.ensure_dirs()
    region_ll = C.lonlat_bounds(region=True)
    region_poly = box(*region_ll)
    t, w, h = C.region_grid()
    print(f"Region {w * C.RES / 1000:.0f} x {h * C.RES / 1000:.0f} km, searching {args.start} to {args.end} ...")
    items = search(region_ll, args.start, args.end, args.max_cloud)
    print(f"{len(items)} candidate tiles")

    chosen = {}
    for season in args.seasons.split(","):
        pick = pick_date(items, region_poly, C.SEASONS[season])
        if pick is None:
            print(f"{season}: no scene found, skipped")
            continue
        d, cover, cloud, its = pick
        print(f"{season}: {d}, {len(its)} tiles, cover {cover * 100:.0f} %, max tile cloud {cloud:.1f} %")
        with rasterio.Env(**C.gdal_env()):
            stack, scl, info = download_season(season, its)
        with rasterio.open(C.scene_path(season), "w", **C.profile(len(C.BANDS), "uint16", nodata=0, region=True)) as dst:
            dst.write(stack)
            for i, b in enumerate(C.BANDS):
                dst.set_band_description(i + 1, b)
            dst.update_tags(date=d, items=",".join(info["items"]), scale="1/10000 reflectance")
        with rasterio.open(C.scl_path(season), "w", **C.profile(1, "uint8", nodata=0, region=True)) as dst:
            dst.write(scl, 1)
        bad = float(np.isin(scl, C.SCL_BAD).mean() * 100)
        med = {b: round(float(np.median(stack[i][stack[i] > 0])) / 10000, 3) if (stack[i] > 0).any() else 0
               for i, b in enumerate(C.BANDS[:4])}
        print(f"  masked {bad:.1f} %, median reflectance {med}")
        chosen[season] = {"date": d, "items": info["items"], "cover": round(cover, 3),
                          "max_tile_cloud": cloud, "masked_percent": round(bad, 2),
                          "median_reflectance": med}
        if season == C.MAIN_SEASON:
            write_city_rgb(stack, d, info["items"])
        del stack, scl

    if C.MAIN_SEASON not in chosen:
        sys.exit("No summer scene found; widen --start/--end.")
    C.log("scenes", source="Copernicus Sentinel-2 L2A via Earth Search", stac=f"{STAC}/collections/{COLLECTION}",
          region=f"{C.CRS}, {C.RES:.0f} m, {w} x {h}", seasons=chosen)


def write_city_rgb(stack, date, items):
    """True-colour image of the city window, georeferenced, small enough for the repo."""
    import rasterio
    from PIL import Image

    r0, c0, h, w = C.city_window()
    rgb = C.stretch_rgb(stack[[2, 1, 0], r0:r0 + h, c0:c0 + w].astype(np.float32))
    Image.fromarray(rgb).save(C.OUT / "scene_rgb.jpg", quality=88)
    prof = C.profile(3, "uint8")
    prof.pop("predictor", None)
    prof.update(compress="jpeg", jpeg_quality=90, photometric="ycbcr")
    with rasterio.open(C.SCENE_RGB, "w", **prof) as dst:
        dst.write(np.moveaxis(rgb, 2, 0))
        dst.update_tags(date=date, items=",".join(items),
                        note="Sentinel-2 true colour (B04, B03, B02), 2-98 % stretch")
    print("  wrote output/scene_rgb.tif and output/scene_rgb.jpg")


if __name__ == "__main__":
    main()
