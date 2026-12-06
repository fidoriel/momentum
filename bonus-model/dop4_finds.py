"""DOP step 4: turn the model's 1 m map into finds in Potsdam's hazard zones.

A find is one patch of a class the model spotted (building, building site, park,
liveable area), cut to 250 m squares, inside the city boundary and in at least one
hazard zone. It needs a core of at least the class's minimum size above its confidence threshold;
the outline then grows by up to 3 m into neighbouring pixels of the same class down to
50 % confidence. Classes that
did not reach the 90 % precision target in step 3 are not reported.

  flood_rp500  river flood 1-in-500 (worst case), PangeAI flood_river:in_zone
  flood_rp100  river flood 1-in-100, depth > 0, not permanent water
  flood_rp10   river flood 1-in-10, depth > 0, not permanent water
  wildfire     PangeAI wildfire:in_zone (WUI 2020 + burns 2017-24)

Hazard zones: data/raw/grids/hazards_50m.tif (PangeAI export_grid, receipt 3006536abf963ada).

Writes output_dop/finds.geojson, finds_summary.md, overview.jpg,
judge/ (10 finds drawn at random, exactly as the jury draws) and
selfcheck/ (30 more random finds for the team to count by eye).
"""
from __future__ import annotations

import argparse
import json

import numpy as np
from scipy import ndimage

import common as C
import dop_common as D

ZONES = ["flood_rp500", "flood_rp100", "flood_rp10", "wildfire"]
SPLIT = 250                                    # m: finds are cut to squares of this size
MIN_M2 = {1: 25, 2: 400, 3: 1000, 4: 1500}     # smallest find per class
EXPORT_GRID_RECEIPT = "3006536abf963ada"
CROP_RES = 0.2
GROW_CONF = 50                                 # outline growth around confident cores ...
GROW_M = 3                                     # ... by at most this many metres


def zones_for(transform, h, w):
    """Hazard zones on any grid in D.CRS (nearest resampling from the 50 m cells)."""
    import rasterio
    from rasterio.warp import Resampling, reproject

    with rasterio.open(C.HAZARDS) as src:
        desc = list(src.descriptions)

        def band(name):
            out = np.full((h, w), np.nan, np.float32)
            reproject(src.read(desc.index(name) + 1).astype(np.float32), out, src_transform=src.transform,
                      src_crs=src.crs, dst_transform=transform, dst_crs=D.CRS, resampling=Resampling.nearest,
                      src_nodata=np.nan, dst_nodata=np.nan)
            return np.nan_to_num(out, nan=0.0)

        depth = band("flood_river")
        z500 = band("flood_river:in_zone") >= 0.5
        perm = (depth > 0) & ~z500
        return {"flood_rp500": z500, "flood_rp100": (band("flood_river_rp100") > 0) & ~perm,
                "flood_rp10": (band("flood_river_rp10") > 0) & ~perm,
                "wildfire": band("wildfire:in_zone") >= 0.5, "_depth": depth}


def tile_finds(cls, conf, lab, inside, zones, thr, r0, c0, next_id):
    """Finds inside one 1 km tile. Returns (id raster, list of finds)."""
    from rasterio.features import shapes
    from rasterio.transform import from_origin
    from shapely.geometry import shape

    t, _, _ = D.grid()
    tt = from_origin(t.c + c0 * D.RES, t.f - r0 * D.RES, D.RES, D.RES)
    any_zone = np.zeros(cls.shape, bool)
    for z in ZONES:
        any_zone |= zones[z]
    sub = (np.arange(cls.shape[0])[:, None] // SPLIT) * 100 + (np.arange(cls.shape[1])[None, :] // SPLIT)
    ids = np.zeros(cls.shape, np.int32)
    finds = []
    for k in (1, 2, 3, 4):
        if k not in thr:                       # class did not reach the precision target: not reported
            continue
        core = (cls == k) & (conf >= thr[k]) & inside & any_zone
        if k != 1:
            core = ndimage.binary_opening(core, iterations=2)
        if not core.any():
            continue
        # A find needs a confident core of at least MIN_M2. Its outline may then grow by up to
        # GROW_M metres into less confident pixels of the same class, so it covers more of the
        # roof than the sunny half, and pieces of one roof merge into one find. (Unlimited growth
        # was tested and spilled onto pavement: label agreement fell from 94 % to 86 %.)
        ccomp, _ = ndimage.label(core, structure=np.ones((3, 3)))
        sizes = np.bincount(ccomp.ravel())
        big = np.flatnonzero(sizes * D.RES * D.RES >= MIN_M2[k])
        core = np.isin(ccomp, big[big > 0])
        grow = (cls == k) & (conf >= min(GROW_CONF, thr[k])) & inside & any_zone
        mask = ndimage.binary_dilation(core, iterations=int(GROW_M / D.RES), mask=grow) | core
        comp, n = ndimage.label(mask, structure=np.ones((3, 3)))
        if n == 0:
            continue
        key = comp.astype(np.int64) * 10000 + sub
        uniq, inv, cnt = np.unique(key[mask], return_inverse=True, return_counts=True)
        keep = cnt * D.RES * D.RES >= MIN_M2[k]
        new = np.zeros(len(uniq), np.int32)
        new[keep] = np.arange(next_id, next_id + keep.sum())
        ids[mask] = new[inv]
        for j in np.flatnonzero(keep):
            finds.append({"id": int(new[j]), "k": k, "class": D.CLASSES[k], "area_m2": int(cnt[j] * D.RES * D.RES)})
        next_id += int(keep.sum())
    if not finds:
        return ids, finds, next_id

    n = next_id
    lo = finds[0]["id"]
    fid = ids[ids > 0] - lo
    m = len(finds)

    def mean(values):
        return np.bincount(fid, weights=values[ids > 0].astype(np.float64), minlength=m) / \
            np.maximum(np.bincount(fid, minlength=m), 1)

    mconf = mean(conf)
    zs = {z: mean(zones[z]) for z in ZONES}
    depth = ndimage.maximum(zones["_depth"], ids, index=[f["id"] for f in finds])
    kmap = np.zeros(m, np.int16)
    for f in finds:
        kmap[f["id"] - lo] = f["k"]
    agree_px = np.zeros(cls.shape, np.float32)
    agree_px[ids > 0] = (lab[ids > 0] == kmap[fid]).astype(np.float32)
    known = np.zeros(cls.shape, np.float32)
    known[ids > 0] = (lab[ids > 0] != D.NODATA).astype(np.float32)
    agree = mean(agree_px) / np.maximum(mean(known), 1e-9)

    polys = {}
    for geom, val in shapes(ids, mask=ids > 0, transform=tt, connectivity=8):
        polys.setdefault(int(val), []).append(shape(geom))
    from shapely.ops import unary_union
    out = []
    for i, f in enumerate(finds):
        j = f["id"] - lo
        f["confidence"] = round(float(mconf[j]) / 100, 3)
        f["hazards"] = [z for z in ZONES if zs[z][j] >= 0.5]
        f["flood_depth_rp500_max_m"] = round(float(depth[i]), 2)
        f["labels_agree"] = round(float(agree[j]), 3)
        f["_geom"] = unary_union(polys[f["id"]]).simplify(0.5)
        if f["hazards"]:
            out.append(f)
    return ids, out, next_id


def crop_20cm(x0, y0, x1, y1):
    """True-colour crop at 20 cm from the original orthophoto tiles."""
    import math

    from rasterio.transform import from_origin
    from rasterio.warp import Resampling, reproject

    w, h = int(round((x1 - x0) / CROP_RES)), int(round((y1 - y0) / CROP_RES))
    out = np.zeros((3, h, w), np.uint8)
    tt = from_origin(x0, y1, CROP_RES, CROP_RES)
    for e in range(math.floor(x0 / 1000), math.floor((x1 - 1e-6) / 1000) + 1):
        for n in range(math.floor(y0 / 1000), math.floor((y1 - 1e-6) / 1000) + 1):
            ds = D.open_tile_20cm(e, n)
            if ds is None:
                continue
            with ds:
                win = ds.window(max(x0, e * 1000), max(y0, n * 1000), min(x1, (e + 1) * 1000), min(y1, (n + 1) * 1000))
                win = win.round_offsets().round_lengths()
                part = ds.read([1, 2, 3], window=win)
                reproject(part, out, src_transform=ds.window_transform(win), src_crs=ds.crs or D.CRS,
                          dst_transform=tt, dst_crs=D.CRS, resampling=Resampling.bilinear, init_dest_nodata=False)
    return np.moveaxis(out, 0, 2), tt


def draw_find(f, path, title):
    from PIL import Image, ImageDraw
    from rasterio.transform import rowcol

    g = f["_geom"]
    bx0, by0, bx1, by1 = g.bounds
    half = max(30.0, (bx1 - bx0) / 2 + 15, (by1 - by0) / 2 + 15)
    cx, cy = (bx0 + bx1) / 2, (by0 + by1) / 2
    x0, y0, x1, y1 = cx - half, cy - half, cx + half, cy + half
    rgb, tt = crop_20cm(x0, y0, x1, y1)
    h, w = rgb.shape[:2]
    z = zones_for(tt, h, w)
    right = rgb.astype(np.float32)
    fl, wf = z["flood_rp500"], z["wildfire"] & ~z["flood_rp500"]
    right[fl] = right[fl] * 0.55 + np.array([30, 120, 255]) * 0.45
    right[wf] = right[wf] * 0.7 + np.array([255, 120, 0]) * 0.3
    left_im, right_im = Image.fromarray(rgb), Image.fromarray(right.astype(np.uint8))
    rings = []
    for poly in getattr(g, "geoms", [g]):
        rings.append(poly.exterior.coords)
    for im, colour in ((left_im, D.CLASS_COLOURS[f["k"]]), (right_im, (255, 255, 255))):
        d = ImageDraw.Draw(im)
        for ring in rings:
            pts = [((x - x0) / CROP_RES, (y1 - y) / CROP_RES) for x, y in ring]
            d.line(pts + [pts[0]], fill=tuple(colour), width=3)
    scale = 1 if w >= 400 else 2
    left_im = left_im.resize((w * scale, h * scale))
    right_im = right_im.resize((w * scale, h * scale))
    canvas = Image.new("RGB", (left_im.width * 2 + 10, left_im.height + 44), "white")
    canvas.paste(left_im, (0, 44))
    canvas.paste(right_im, (left_im.width + 10, 44))
    dr = ImageDraw.Draw(canvas)
    dr.text((4, 4), title, fill="black")
    dr.text((4, 22), f"left: orthophoto 20 cm ({2 * half:.0f} m wide), find outlined   "
                     "right: blue = flood 1-in-500, orange = wildfire zone", fill="black")
    canvas.save(path)


def round_coords(geom, nd=6):
    """~10 cm precision is plenty and keeps finds.geojson small."""
    def r(c):
        return [r(x) for x in c] if isinstance(c[0], (list, tuple)) else [round(c[0], nd), round(c[1], nd)]
    return {"type": geom["type"], "coordinates": r(geom["coordinates"])}


def sample_sheet(finds, n, seed, folder, heading, intro, with_checkbox):
    rng = np.random.default_rng(seed)
    picked = [finds[i] for i in rng.choice(len(finds), size=min(n, len(finds)), replace=False)]
    rows = []
    for i, f in enumerate(picked, 1):
        name = f"find_{i:02d}_{f['class']}.png"
        draw_find(f, folder / name, f"#{i}  find {f['id']}: {f['class']}  conf {f['confidence']:.2f}  "
                                    f"zones: {', '.join(f['hazards'])}")
        maps = f"https://www.google.com/maps/@{f['lat']},{f['lon']},19z/data=!3m1!1e3"
        row = (f"| {i} | {f['id']} | {f['class']} | {f['confidence']:.2f} | {', '.join(f['hazards'])} | "
               f"{f['area_m2']:,} | [{f['lat']:.5f}, {f['lon']:.5f}]({maps}) | ![](./{name}) |")
        rows.append(row + (" |" if with_checkbox else ""))
    head = "| # | Find id | Class | Confidence | Hazard zones | Area m² | Where | Image |"
    sep = "|---|---:|---|---:|---|---:|---|---|"
    if with_checkbox:
        head += " Correct? |"
        sep += "---|"
    (folder / "README.md").write_text("\n".join([heading, "", *intro, "", head, sep, *rows]) + "\n", encoding="utf-8")
    return picked


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", type=int, default=7)
    args = ap.parse_args()

    import rasterio
    from rasterio.transform import from_origin
    from rasterio.warp import transform_geom
    from rasterio.windows import Window
    from shapely.geometry import mapping, shape

    D.ensure_dirs()
    thr_json = D.load_json(D.THRESHOLDS)
    thr = {D.CLASSES.index(k): int(v["min_confidence"]) for k, v in thr_json.items() if v["target_reached"]}
    skipped = [k for k, v in thr_json.items() if not v["target_reached"]]
    if skipped:
        print(f"Not reported (below the 90 % precision target): {', '.join(skipped)}")
    t, W, H = D.grid()
    finds, next_id = [], 1
    pred, lab_ds = rasterio.open(D.PRED), rasterio.open(D.LABELS)
    all_tiles = D.tiles()
    for i, (e, n, r0, c0) in enumerate(all_tiles, 1):
        win = Window(c0, r0, D.TILE_PX, D.TILE_PX)
        inside = D.boundary_mask((r0, c0, D.TILE_PX, D.TILE_PX))
        if not inside.any():
            continue
        cls, conf = pred.read(1, window=win), pred.read(2, window=win)
        lab = lab_ds.read(1, window=win)
        tt = from_origin(t.c + c0 * D.RES, t.f - r0 * D.RES, D.RES, D.RES)
        zones = zones_for(tt, D.TILE_PX, D.TILE_PX)
        _, fs, next_id = tile_finds(cls, conf, lab, inside, zones, thr, r0, c0, next_id)
        finds += fs
        print(f"  tile {i}/{len(all_tiles)}: {len(finds):,} finds so far", end="\r", flush=True)
    print(f"\n{len(finds):,} finds in hazard zones")

    feats = []
    for f in finds:
        ll = shape(transform_geom(D.CRS, "EPSG:4326", mapping(f["_geom"])))
        c = ll.representative_point()
        f["lon"], f["lat"] = round(c.x, 6), round(c.y, 6)
        props = {k: v for k, v in f.items() if not k.startswith("_") and k != "k"}
        feats.append({"type": "Feature", "properties": props, "geometry": round_coords(mapping(ll))})
    (D.OUT / "finds.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": feats}),
                                         encoding="utf-8")

    summ, lines = {}, ["# Bonus model (orthophotos): finds in Potsdam's hazard zones", "",
                       "Everything the model spotted from the orthophotos alone, inside the city boundary, in at",
                       "least one hazard zone, above its class's confidence threshold (see metrics.md).",
                       "One find = one patch, cut to 250 m squares.",
                       f"Hazard zones: PangeAI export_grid, receipt `{EXPORT_GRID_RECEIPT}`.", "",
                       "| Class | " + " | ".join(ZONES) + " | All finds | Area (ha) | Labels agree |",
                       "|---|" + "---:|" * (len(ZONES) + 3)]
    for k in (1, 2, 3, 4):
        fs = [f for f in finds if f["k"] == k]
        row = [sum(z in f["hazards"] for f in fs) for z in ZONES]
        area = sum(f["area_m2"] for f in fs) / 1e4
        agree = float(np.mean([f["labels_agree"] for f in fs])) if fs else float("nan")
        summ[D.CLASSES[k]] = {"by_zone": dict(zip(ZONES, row)), "finds": len(fs), "area_ha": round(area, 1),
                              "labels_agree": round(agree, 3) if fs else None}
        lines.append(f"| {D.CLASSES[k]} | " + " | ".join(f"{r:,}" for r in row) +
                     f" | {len(fs):,} | {area:,.1f} | {agree * 100:.0f} % |" if fs else
                     f"| {D.CLASSES[k]} | " + " | ".join("0" for _ in ZONES) + " | 0 | 0 | - |")
    share = {k: v["finds"] / max(len(finds), 1) for k, v in summ.items()}
    exp = sum(share[k] * (summ[k]["labels_agree"] or 0) for k in summ)
    lines += ["", "'Labels agree' = share of each find's pixels where ALKIS / OSM says the same class.",
              f"If the jury draws 10 finds at random, the mix is roughly " +
              ", ".join(f"{share[k] * 100:.0f} % {k}" for k in summ) + ".",
              f"Weighted by that mix, the labels agree with **{exp * 100:.0f} %** of what is drawn. Labels lag behind",
              "reality (new buildings, sites), so the eye check in selfcheck/ is the better estimate."]
    (D.OUT / "finds_summary.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    (D.OUT / "finds_summary.json").write_text(json.dumps(summ, indent=2), encoding="utf-8")
    for k, v in summ.items():
        print(f"  {k}: {v['finds']:,} finds, {v['area_ha']:,.1f} ha, labels agree {v['labels_agree']}")

    if finds:
        print("Drawing 10 random finds for the jury view and 30 for the self-check (20 cm crops) ...", flush=True)
        jury = sample_sheet(finds, 10, args.seed, D.JUDGE, "# Bonus model: 10 finds drawn at random",
                            ["Drawn uniformly at random from all finds (fixed seed), the way the jury draws.",
                             "Left: the 20 cm orthophoto with the find outlined. Right: the same with the PangeAI",
                             "hazard zones. The coordinate opens an aerial view for comparison."], False)
        check = sample_sheet([f for f in finds if f not in jury], 30, args.seed + 1, D.SELFCHECK,
                             "# Self-check: 30 more random finds",
                             ["Fill in the last column (yes / no) by eye. The share of 'yes' estimates the",
                              "bonus points: 10 random finds x that share."], True)
    overview(finds)
    pred.close()
    lab_ds.close()
    D.log("finds", hazard_source=f"PangeAI export_grid receipt {EXPORT_GRID_RECEIPT}", zones=ZONES,
          min_confidence={D.CLASSES[k]: v for k, v in thr.items()}, min_area_m2=MIN_M2, n_finds=len(finds),
          per_class=summ, seed=args.seed)


def overview(finds):
    import rasterio
    from PIL import Image
    from rasterio.features import rasterize

    with rasterio.open(D.PREVIEW) as s:
        rgb = np.moveaxis(s.read(), 0, 2).astype(np.float32) * 0.6
        tt, h, w = s.transform, s.height, s.width
    for k in (1, 2, 3, 4):
        gs = [f["_geom"] for f in finds if f["k"] == k]
        if gs:
            m = rasterize(((g, 1) for g in gs), out_shape=(h, w), transform=tt, all_touched=True).astype(bool)
            rgb[m] = rgb[m] * 0.2 + np.array(D.CLASS_COLOURS[k]) * 0.8
    z = zones_for(tt, h, w)
    inside = rasterize([(D.boundary_geom_utm(), 1)], out_shape=(h, w), transform=tt).astype(bool)
    for name, col in (("flood_rp500", (30, 120, 255)), ("wildfire", (255, 120, 0))):
        zm = z[name] & inside
        rgb[zm & ~ndimage.binary_erosion(zm, iterations=2)] = col
    rgb[inside & ~ndimage.binary_erosion(inside, iterations=3)] = 255
    im = Image.fromarray(rgb.clip(0, 255).astype(np.uint8))
    im.thumbnail((3000, 3000))
    im.save(D.OUT / "overview.jpg", quality=85)


if __name__ == "__main__":
    main()
