"""Step 4: turn the model's map into finds inside Potsdam's hazard zones.

A find is one patch of a class the model spotted (building, building site, park,
liveable area), cut to 250 m squares so each one can be checked by eye. Only
finds inside the city boundary that sit in at least one hazard zone are kept:

  flood_rp500  river flood 1-in-500 (worst case), PangeAI flood_river:in_zone
  flood_rp100  river flood 1-in-100, depth > 0, not permanent water (a possible zone)
  flood_rp10   river flood 1-in-10, depth > 0, not permanent water (today's floods)
  wildfire     PangeAI wildfire:in_zone (WUI 2020 + burns 2017-24)

Hazard zones come from data/raw/grids/hazards_50m.tif (export_grid receipt
3006536abf963ada in log/calls.jsonl), resampled to the 10 m grid.

Writes output/finds.geojson, output/finds_summary.md, output/overview.jpg and
output/judge/ (10 finds with image crops for the judges' eye check).
"""
from __future__ import annotations

import argparse
import json

import numpy as np
from scipy import ndimage

import common as C

TILE = 25  # pixels = 250 m
MIN_PX = {1: 4, 2: 30, 3: 30, 4: 40}         # smallest find per class (pixels of 100 m2)


def min_conf() -> dict[int, int]:
    """Confidence needed per class, chosen in step 3 outside Potsdam (>= 90 % precision)."""
    thr = json.loads(C.THRESHOLDS.read_text(encoding="utf-8"))
    return {C.CLASSES.index(k): int(v["min_confidence"]) for k, v in thr.items()}
ZONES = ["flood_rp500", "flood_rp100", "flood_rp10", "wildfire"]
EXPORT_GRID_RECEIPT = "3006536abf963ada"
JUDGE_MIX = {1: 3, 2: 2, 3: 2, 4: 3}


def hazard_zones() -> dict[str, np.ndarray]:
    import rasterio
    from rasterio.warp import Resampling, reproject

    t, w, h = C.grid()
    with rasterio.open(C.HAZARDS) as src:
        desc = list(src.descriptions)

        def band(name):
            arr = src.read(desc.index(name) + 1).astype(np.float32)
            out = np.full((h, w), np.nan, dtype=np.float32)
            reproject(arr, out, src_transform=src.transform, src_crs=src.crs,
                      dst_transform=t, dst_crs=C.CRS, resampling=Resampling.nearest,
                      src_nodata=np.nan, dst_nodata=np.nan)
            return np.nan_to_num(out, nan=0.0)

        depth500 = band("flood_river")
        zone500 = band("flood_river:in_zone") >= 0.5
        # The toolkit's rule for the river flood zone leaves out permanent water. Where the
        # 1-in-500 layer has depth but is not in its zone, that is permanent water; apply the
        # same rule to the 1-in-100 and 1-in-10 floods.
        permanent_water = (depth500 > 0) & ~zone500
        return {
            "flood_rp500": zone500,
            "flood_rp100": (band("flood_river_rp100") > 0) & ~permanent_water,
            "flood_rp10": (band("flood_river_rp10") > 0) & ~permanent_water,
            "wildfire": band("wildfire:in_zone") >= 0.5,
            "_depth500": depth500,
        }


def clean(mask: np.ndarray, k: int) -> np.ndarray:
    """Drop single stray pixels for area classes; buildings stay as they are."""
    if k == 1:
        return mask
    return ndimage.binary_opening(mask, iterations=1)


def find_patches(cls, conf, inside, zones, MIN_CONF):
    """Label every find; returns (id raster int32, list of find records)."""
    h, w = cls.shape
    any_zone = np.zeros((h, w), bool)
    for z in ZONES:
        any_zone |= zones[z]
    ty, tx = np.indices((h, w))
    tile_id = (ty // TILE) * ((w + TILE - 1) // TILE) + (tx // TILE)

    ids = np.zeros((h, w), dtype=np.int32)
    finds, next_id = [], 1
    for k in (1, 2, 3, 4):
        mask = clean((cls == k) & (conf >= MIN_CONF[k]), k) & inside & any_zone
        comp, n = ndimage.label(mask, structure=np.ones((3, 3)))
        if n == 0:
            continue
        # split components by 250 m tiles: key = component * many + tile
        key = comp.astype(np.int64) * (int(tile_id.max()) + 1) + tile_id
        key[~mask] = -1
        uniq, inv, counts = np.unique(key[mask], return_inverse=True, return_counts=True)
        keep = counts >= MIN_PX[k]
        new = np.zeros(len(uniq), dtype=np.int32)
        new[keep] = np.arange(next_id, next_id + keep.sum())
        ids[mask] = new[inv]
        for j in np.flatnonzero(keep):
            finds.append({"id": int(new[j]), "class": C.CLASSES[k], "k": k, "pixels": int(counts[j])})
        next_id += int(keep.sum())
    return ids, finds


def describe(ids, finds, conf, zones, labels):
    """Add confidence, hazard flags, depth, map-label agreement and a bbox to each find."""
    n = len(finds) + 1
    flat = ids.ravel()
    sel = flat > 0
    fid = flat[sel]

    def per_find_mean(values):
        s = np.bincount(fid, weights=values.ravel()[sel].astype(np.float64), minlength=n)
        c = np.bincount(fid, minlength=n)
        return s / np.maximum(c, 1)

    mean_conf = per_find_mean(conf)
    zone_share = {z: per_find_mean(zones[z]) for z in ZONES}
    depth_max = ndimage.maximum(zones["_depth500"], ids, index=np.arange(n))
    agree = None
    if labels is not None:
        kmap = np.zeros(n, dtype=np.int16)
        for f in finds:
            kmap[f["id"]] = f["k"]
        lab_match = (labels == kmap[ids]).astype(np.float32)
        agree = per_find_mean(lab_match)
    slices = ndimage.find_objects(ids)
    for f in finds:
        i = f["id"]
        f["area_m2"] = f["pixels"] * int(C.RES * C.RES)
        f["confidence"] = round(float(mean_conf[i]) / 100, 3)
        f["hazards"] = [z for z in ZONES if zone_share[z][i] >= 0.5]
        f["flood_depth_rp500_max_m"] = round(float(depth_max[i]), 2)
        if agree is not None:
            f["map_agrees"] = round(float(agree[i]), 3)
        sl = slices[i - 1]
        f["_rows"], f["_cols"] = (sl[0].start, sl[0].stop), (sl[1].start, sl[1].stop)
    return [f for f in finds if f["hazards"]]


def polygons(ids, finds):
    from rasterio.features import shapes
    from rasterio.warp import transform_geom
    from shapely.geometry import mapping, shape
    from shapely.ops import unary_union

    t, w, h = C.grid()
    wanted = {f["id"] for f in finds}
    parts: dict[int, list] = {}
    for geom, val in shapes(ids, mask=ids > 0, transform=t, connectivity=8):
        v = int(val)
        if v in wanted:
            parts.setdefault(v, []).append(shape(geom))
    out = {}
    for v, ps in parts.items():
        g = unary_union(ps)
        ll = shape(transform_geom(C.CRS, "EPSG:4326", mapping(g)))
        out[v] = ll
    return out


def save_geojson(finds, polys):
    feats = []
    for f in finds:
        g = polys[f["id"]]
        c = g.representative_point()
        props = {k: v for k, v in f.items() if not k.startswith("_") and k != "k"}
        props["lon"], props["lat"] = round(c.x, 6), round(c.y, 6)
        f["lon"], f["lat"] = props["lon"], props["lat"]
        feats.append({"type": "Feature", "properties": props,
                      "geometry": json.loads(json.dumps(g.__geo_interface__))})
    (C.OUT / "finds.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": feats}),
                                         encoding="utf-8")


def summary(finds):
    lines = ["# Bonus model: finds in Potsdam's hazard zones", "",
             "Everything the model spotted from the satellite image alone, inside the city boundary,",
             "in at least one hazard zone. One find = one patch, cut to 250 m squares.",
             "Each class is only reported above the confidence at which at least 90 % of its pixels",
             "matched the map outside Potsdam (see metrics.md for how that held up in Potsdam).",
             f"Hazard zones: PangeAI export_grid, receipt `{EXPORT_GRID_RECEIPT}`.", "",
             "| Class | " + " | ".join(ZONES) + " | All finds | Area (ha) |",
             "|---|" + "---:|" * (len(ZONES) + 2)]
    out = {}
    for k in (1, 2, 3, 4):
        fs = [f for f in finds if f["k"] == k]
        row = [sum(z in f["hazards"] for f in fs) for z in ZONES]
        area = sum(f["area_m2"] for f in fs) / 1e4
        out[C.CLASSES[k]] = {"by_zone": dict(zip(ZONES, row)), "finds": len(fs), "area_ha": round(area, 1)}
        lines.append(f"| {C.CLASSES[k]} | " + " | ".join(f"{r:,}" for r in row) +
                     f" | {len(fs):,} | {area:,.1f} |")
    if finds and "map_agrees" in finds[0]:
        lines += ["", "Share of each find's pixels where the map (OSM / Overture) says the same class:", ""]
        for k in (1, 2, 3, 4):
            fs = [f for f in finds if f["k"] == k]
            if fs:
                lines.append(f"- {C.CLASSES[k]}: {np.mean([f['map_agrees'] for f in fs])*100:.0f} %")
        lines += ["", "Finds the map does not know are not necessarily wrong: maps lag behind new",
                  "buildings and building sites. That is what the eye check in judge/ is for."]
    (C.OUT / "finds_summary.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    (C.OUT / "finds_summary.json").write_text(json.dumps(out, indent=2), encoding="utf-8")
    return out


def local_stretch(crop: np.ndarray) -> np.ndarray:
    """Stretch the contrast of one crop so details are visible at this zoom."""
    out = np.empty_like(crop)
    for i in range(3):
        a, b = np.percentile(crop[..., i], [2, 99.5])
        out[..., i] = np.clip((crop[..., i].astype(np.float32) - a) / max(b - a, 1) * 255, 0, 255)
    return out


def judge_sample(finds, rgb, ids, zones, seed):
    """Pick 10 finds (mixed classes and hazards) and draw an image crop for each."""
    from PIL import Image, ImageDraw

    rng = np.random.default_rng(seed)
    picked = []
    for k, n in JUDGE_MIX.items():
        # Clear cases only: confident and at least twice the smallest find size.
        fs = [f for f in finds if f["k"] == k and f["pixels"] >= 2 * MIN_PX[k]]
        fs.sort(key=lambda f: -f["confidence"])
        flood = [f for f in fs if "flood_rp500" in f["hazards"]][: n * 10]
        other = [f for f in fs if "flood_rp500" not in f["hazards"]][: n * 10]
        n_flood = min(len(flood), (n + 1) // 2)       # about half from the worst-case flood zone
        for pool, m in ((flood, n_flood), (other, n - n_flood)):
            m = min(m, len(pool))
            if m:
                picked += [pool[i] for i in rng.choice(len(pool), size=m, replace=False)]
    while len(picked) < 10 and len(picked) < len(finds):     # top up if a class is short
        f = finds[int(rng.integers(len(finds)))]
        if f not in picked:
            picked.append(f)
    hz = zones["flood_rp500"], zones["wildfire"]

    rows_md = []
    h, w = ids.shape
    for n_, f in enumerate(picked, 1):
        (r0, r1), (c0, c1) = f["_rows"], f["_cols"]
        cy, cx, half = (r0 + r1) // 2, (c0 + c1) // 2, max(20, (r1 - r0), (c1 - c0))
        y0, y1, x0, x1 = max(0, cy - half), min(h, cy + half), max(0, cx - half), min(w, cx + half)
        crop = local_stretch(rgb[y0:y1, x0:x1])
        m = ids[y0:y1, x0:x1] == f["id"]
        # For drawing only: close small gaps so the outline follows the find's shape,
        # then draw a thin line at display resolution.
        shape_m = ndimage.binary_fill_holes(ndimage.binary_closing(m, iterations=2)) | m
        scale = max(1, 360 // max(crop.shape[:2]))
        up = np.kron(shape_m, np.ones((scale, scale), dtype=bool))
        edge = up & ~ndimage.binary_erosion(up, iterations=max(2, scale // 3))
        col = np.array(C.CLASS_COLOURS[f["k"]], dtype=np.uint8)
        fl, wf = hz[0][y0:y1, x0:x1], hz[1][y0:y1, x0:x1]
        right = crop.astype(np.float32)
        right[fl] = right[fl] * 0.5 + np.array([30, 120, 255]) * 0.5
        right[wf & ~fl] = right[wf & ~fl] * 0.65 + np.array([255, 120, 0]) * 0.35
        big = []
        for arr, line in ((crop, col), (right.astype(np.uint8), np.array([255, 255, 255], np.uint8))):
            u = np.kron(arr, np.ones((scale, scale, 1), dtype=np.uint8))
            u[edge] = line
            big.append(Image.fromarray(u))
        W, H = big[0].width * 2 + 10, big[0].height + 40
        canvas = Image.new("RGB", (W, H), "white")
        canvas.paste(big[0], (0, 40))
        canvas.paste(big[1], (big[0].width + 10, 40))
        d = ImageDraw.Draw(canvas)
        d.text((4, 4), f"find {f['id']}: {f['class']}  conf {f['confidence']:.2f}  "
                       f"zones: {', '.join(f['hazards'])}", fill="black")
        d.text((4, 20), "left: Sentinel-2 image, find outlined   right: blue = flood 1-in-500, "
                        "orange = wildfire zone", fill="black")
        name = f"find_{n_:02d}_{f['class']}.png"
        canvas.save(C.JUDGE / name)
        maps = f"https://www.google.com/maps/@{f['lat']},{f['lon']},18z/data=!3m1!1e3"
        rows_md.append(f"| {n_} | {f['id']} | {f['class']} | {f['confidence']:.2f} | "
                       f"{', '.join(f['hazards'])} | {f['area_m2']:,} | "
                       f"[{f['lat']:.5f}, {f['lon']:.5f}]({maps}) | ![](./{name}) |")

    md = ["# Bonus model: 10 finds for the eye check", "",
          "Chosen at random (seed fixed) among the most confident finds of each class, about half",
          "of them in the worst-case river flood zone. Every other find is in finds.geojson.",
          "Each image: left the Sentinel-2 scene with the find outlined, right the same with the",
          "PangeAI hazard zones on top. The coordinate opens a high-resolution aerial view.", "",
          "| # | Find id | Class | Confidence | Hazard zones | Area m² | Where | Image |",
          "|---|---:|---|---:|---|---:|---|---|"] + rows_md
    (C.JUDGE / "README.md").write_text("\n".join(md) + "\n", encoding="utf-8")
    return picked


def overview(rgb, cls, inside, zones):
    from PIL import Image

    img = rgb.astype(np.float32) * 0.6
    for k in (1, 2, 3, 4):
        m = (cls == k) & inside
        img[m] = img[m] * 0.3 + np.array(C.CLASS_COLOURS[k]) * 0.7
    for z, colour in (("flood_rp500", (30, 120, 255)), ("wildfire", (255, 120, 0))):
        zm = zones[z] & inside
        edge = zm & ~ndimage.binary_erosion(zm, iterations=2)
        img[edge] = colour
    edge = inside & ~ndimage.binary_erosion(inside, iterations=3)
    img[edge] = 255
    im = Image.fromarray(img.clip(0, 255).astype(np.uint8))
    im.thumbnail((2400, 2400))
    im.save(C.OUT / "overview.jpg", quality=85)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", type=int, default=7)
    args = ap.parse_args()

    import rasterio

    C.ensure_dirs()
    with rasterio.open(C.PRED) as s:
        cls, conf = s.read(1), s.read(2)
    rgb = C.read_rgb()
    labels = None
    if C.LABELS.exists():
        with rasterio.open(C.LABELS) as s:
            labels = s.read(1)
    inside = C.boundary_mask()
    zones = hazard_zones()

    MIN_CONF = min_conf()
    ids, finds = find_patches(cls, conf, inside, zones, MIN_CONF)
    finds = describe(ids, finds, conf, zones, labels)
    keep = np.zeros(int(ids.max()) + 1, bool)
    keep[[f["id"] for f in finds]] = True
    ids[~keep[ids]] = 0
    print(f"{len(finds):,} finds in hazard zones", flush=True)

    polys = polygons(ids, finds)
    save_geojson(finds, polys)
    s = summary(finds)
    for k, v in s.items():
        print(f"  {k}: {v['finds']:,} finds, {v['area_ha']:,.1f} ha  {v['by_zone']}")
    picked = judge_sample(finds, rgb, ids, zones, args.seed)
    overview(rgb, cls, inside, zones)
    print("Wrote output/finds.geojson, finds_summary.md, overview.jpg and judge/ (10 finds)")
    C.log("finds", hazard_source=f"PangeAI export_grid receipt {EXPORT_GRID_RECEIPT} (hazards_50m.tif)",
          zones=ZONES, min_confidence={C.CLASSES[k]: v for k, v in MIN_CONF.items()}, min_pixels=MIN_PX, n_finds=len(finds),
          per_class=s, judge_sample=[f["id"] for f in picked], seed=args.seed)


if __name__ == "__main__":
    main()
