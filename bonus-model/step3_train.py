"""Step 3: train the model, test it honestly, and predict Potsdam.

Inputs are the satellite images only: for each season the 10 Sentinel-2 bands,
NDVI / NDBI / MNDWI and texture (mean and spread in 30, 70 and 150 m windows,
310 m NDVI context), plus how NDVI and NDBI change between seasons.

Training data come from the whole region around Potsdam (about 50 x 50 km), so the
model sees many different parks and building sites, not just Potsdam's few. Pixels
are drawn evenly per class and capped per 1 km tile, so a few large parks cannot
dominate. Probabilities are then re-weighted to each class's real share.

Against overfitting, the region is cut into 1 km tiles in five groups (folds).
Each fold is predicted by a model trained on the other four, so every Potsdam pixel,
every score and every find comes from a model that never saw that tile's labels.

Reporting thresholds: for each class, the lowest confidence at which at least 90 %
of the model's pixels match the map, measured outside Potsdam. Those thresholds are
then checked on Potsdam, which played no part in choosing them.

Writes output/prediction.tif, output/thresholds.json, output/metrics.{md,json}
and output/model.joblib (one model on all data, for new scenes).
"""
from __future__ import annotations

import argparse
import json
import time

import numpy as np
from scipy import ndimage

import common as C

BLOCK = 100            # pixels = 1 km: unit of the folds and of the sampling cap
N_FOLDS = 5
TILE = 1024            # processing tile (pixels)
HALO = 32              # > half the largest window (31 px)
TARGET_PRECISION = 0.90
MIN_SUPPORT = 200      # pixels needed before a precision counts


# ---------------------------------------------------------------- features

def season_features(scene: np.ndarray, scl: np.ndarray, tag: str):
    """(bands, h, w) uint16 + SCL -> list of (h, w) float32, names, ndvi, ndbi, valid."""
    valid = ~np.isin(scl, C.SCL_BAD) & (scene > 0).all(axis=0)
    refl = scene.astype(np.float32) / 10000.0
    b = {name: refl[i] for i, name in enumerate(C.BANDS)}

    def nd(a, c):
        return (a - c) / np.maximum(a + c, 1e-4)

    ndvi, ndbi, mndwi = nd(b["nir"], b["red"]), nd(b["swir16"], b["nir"]), nd(b["green"], b["swir16"])
    feats = [refl[i] for i in range(len(C.BANDS))] + [ndvi, ndbi, mndwi]
    names = [f"{tag}_{n}" for n in C.BANDS] + [f"{tag}_ndvi", f"{tag}_ndbi", f"{tag}_mndwi"]
    for name, arr in (("red", b["red"]), ("nir", b["nir"]), ("ndvi", ndvi), ("ndbi", ndbi)):
        for size in (3, 7, 15):
            m = ndimage.uniform_filter(arr, size, mode="reflect")
            m2 = ndimage.uniform_filter(arr * arr, size, mode="reflect")
            feats += [m, np.sqrt(np.maximum(m2 - m * m, 0))]
            names += [f"{tag}_{name}_mean{size * 10}m", f"{tag}_{name}_std{size * 10}m"]
    feats.append(ndimage.uniform_filter(ndvi, 31, mode="reflect"))
    names.append(f"{tag}_ndvi_mean310m")
    feats = [np.where(valid, f, np.nan).astype(np.float32) for f in feats]   # clouds -> missing
    return feats, names, np.where(valid, ndvi, np.nan), np.where(valid, ndbi, np.nan), valid


def tile_features(readers, seasons, r0, r1, c0, c1, H, W):
    """Features for region rows r0:r1, cols c0:c1 (computed with a halo, then cropped)."""
    from rasterio.windows import Window

    hr0, hr1, hc0, hc1 = max(0, r0 - HALO), min(H, r1 + HALO), max(0, c0 - HALO), min(W, c1 + HALO)
    win = Window(hc0, hr0, hc1 - hc0, hr1 - hr0)
    crop = (slice(r0 - hr0, r0 - hr0 + (r1 - r0)), slice(c0 - hc0, c0 - hc0 + (c1 - c0)))
    feats, names, ndvis, ndbis, main_valid = [], [], [], [], None
    for s in seasons:
        scene_ds, scl_ds = readers[s]
        f, n, ndvi, ndbi, valid = season_features(scene_ds.read(window=win), scl_ds.read(1, window=win), s)
        feats += [a[crop] for a in f]
        names += n
        ndvis.append(ndvi[crop])
        ndbis.append(ndbi[crop])
        if s == C.MAIN_SEASON:
            main_valid = valid[crop]
    if len(seasons) > 1:
        with np.errstate(all="ignore"):
            import warnings
            with warnings.catch_warnings():
                warnings.simplefilter("ignore", RuntimeWarning)
                nv, nb = np.stack(ndvis), np.stack(ndbis)
                extra = [np.nanmin(nv, 0), np.nanmax(nv, 0), np.nanmax(nv, 0) - np.nanmin(nv, 0),
                         np.nanstd(nv, 0), np.nanmax(nb, 0) - np.nanmin(nb, 0)]
        feats += [e.astype(np.float32) for e in extra]
        names += ["ndvi_min_seasons", "ndvi_max_seasons", "ndvi_range_seasons", "ndvi_std_seasons",
                  "ndbi_range_seasons"]
    return np.stack(feats), names, main_valid


# ---------------------------------------------------------------- folds and sampling

def fold_of(rows, cols):
    return ((cols // BLOCK) * 2 + (rows // BLOCK) * 3) % N_FOLDS


def folds(h: int, w: int) -> np.ndarray:
    by, bx = np.indices((h, w))
    return fold_of(by, bx)


def capped_sample(cand, W, per_class, cap, rng):
    """Random pixels from `cand` (flat indices), at most `cap` per 1 km tile."""
    if len(cand) == 0:
        return cand
    cand = cand[rng.permutation(len(cand))]
    r, c = cand // W, cand % W
    tile = (r // BLOCK) * (W // BLOCK + 1) + c // BLOCK
    order = np.argsort(tile, kind="stable")
    cand, tile = cand[order], tile[order]
    starts = np.r_[0, np.flatnonzero(np.diff(tile)) + 1]
    rank = np.arange(len(tile)) - np.repeat(starts, np.diff(np.r_[starts, len(tile)]))
    cand = cand[rank < cap]
    if len(cand) > per_class:
        cand = rng.choice(cand, per_class, replace=False)
    return np.sort(cand)


# ---------------------------------------------------------------- scoring

def scores(y_true, y_pred) -> dict:
    from sklearn.metrics import confusion_matrix, precision_recall_fscore_support

    ks = list(range(len(C.CLASSES)))
    p, r, f, n = precision_recall_fscore_support(y_true, y_pred, labels=ks, zero_division=0)
    cm = confusion_matrix(y_true, y_pred, labels=ks)
    return {
        "overall_accuracy": float((y_true == y_pred).mean()),
        "macro_f1": float(np.mean(f)),
        "per_class": {C.CLASSES[k]: {"precision": float(p[k]), "recall": float(r[k]),
                                     "f1": float(f[k]), "pixels": int(n[k])} for k in ks},
        "confusion_matrix": {"rows_true_cols_pred": C.CLASSES, "values": cm.tolist()},
    }


def pick_thresholds(y, pred, conf) -> dict:
    """Per class: lowest confidence (0-100) where >= TARGET_PRECISION of the model's
    pixels match the map. If never reached, the confidence with the best precision."""
    out = {}
    for k in range(1, len(C.CLASSES)):
        sel = pred == k
        best = None
        for t in range(40, 100):
            m = sel & (conf >= t)
            n = int(m.sum())
            if n < MIN_SUPPORT:
                break
            prec = float((y[m] == k).mean())
            if best is None or prec > best[1]:
                best = (t, prec, n)
            if prec >= TARGET_PRECISION:
                out[C.CLASSES[k]] = {"min_confidence": t, "precision_outside_potsdam": round(prec, 3),
                                     "pixels": n, "target_reached": True}
                break
        if C.CLASSES[k] not in out:
            t, prec, n = best if best else (99, 0.0, 0)
            out[C.CLASSES[k]] = {"min_confidence": t, "precision_outside_potsdam": round(prec, 3),
                                 "pixels": n, "target_reached": False}
    return out


def at_thresholds(y, pred, conf, thr) -> dict:
    out = {}
    for k in range(1, len(C.CLASSES)):
        name = C.CLASSES[k]
        m = (pred == k) & (conf >= thr[name]["min_confidence"])
        out[name] = {"precision": float((y[m] == k).mean()) if m.any() else None,
                     "recall": float((m & (y == k)).sum() / max((y == k).sum(), 1)),
                     "pixels_reported": int(m.sum())}
    return out


def alkis_check(ya, pred, conf, thr) -> dict:
    """Precision of what the model reports, against the official cadastre (ALKIS)."""
    out = {}
    for k in (1, 3, 4):
        name = C.CLASSES[k]
        m = (pred == k) & (conf >= thr[name]["min_confidence"]) & (ya != C.NODATA)
        out[name] = {"precision": float((ya[m] == k).mean()) if m.any() else None,
                     "pixels_checked": int(m.sum())}
    return out


def write_metrics_md(m: dict, path):
    P = m["potsdam"]
    lines = [
        "# Bonus model: test scores",
        "",
        "Every number here comes from **five-fold spatial cross-validation**: the region is cut into",
        "1 km tiles in five groups, and each group is predicted by a model trained only on the other",
        "four. So no score below, and no find, comes from a model that saw that tile's labels.",
        "",
        f"Training region: {m['region']}. Seasons: {', '.join(m['seasons'])}.",
        "",
        "## What the model reports (after its confidence thresholds)",
        "",
        "Thresholds were chosen **outside Potsdam** (lowest confidence with at least "
        f"{int(TARGET_PRECISION * 100)} % of pixels matching the map), then checked **on Potsdam**:",
        "",
        "| Class | Min. confidence | Precision outside Potsdam | **Precision in Potsdam** | Recall in Potsdam |",
        "|---|---:|---:|---:|---:|",
    ]
    for k, v in m["thresholds"].items():
        a = P["at_thresholds"][k]
        prec = f"{a['precision'] * 100:.0f} %" if a["precision"] is not None else "no pixels"
        flag = "" if v["target_reached"] else " (target not reached)"
        lines.append(f"| {k} | {v['min_confidence']} | {v['precision_outside_potsdam'] * 100:.0f} %{flag} | "
                     f"**{prec}** | {a['recall'] * 100:.0f} % |")
    if "alkis_at_thresholds" in P:
        lines += ["", "Checked again in Potsdam against the **official cadastre (ALKIS, LGB Brandenburg)**,",
                  "which is more complete than OSM. ALKIS has no building-site class; its park class is",
                  "the broader 'sport, leisure and recreation area'.", "",
                  "| Class | Precision vs ALKIS | Pixels checked |", "|---|---:|---:|"]
        for k, v in P["alkis_at_thresholds"].items():
            prec = f"{v['precision'] * 100:.0f} %" if v["precision"] is not None else "-"
            lines.append(f"| {k} | **{prec}** | {v['pixels_checked']:,} |")
    lines += [
        "",
        "Precision = of the pixels the model reports as this class, how many the map agrees with.",
        "Recall = of the map's pixels of this class, how many the model reports. The model is",
        "tuned to be sure rather than complete.",
        "",
        "## All pixels, no thresholds (Potsdam)",
        "",
        f"Overall accuracy {P['all']['overall_accuracy'] * 100:.1f} %, macro F1 (classes weighted equally) "
        f"**{P['all']['macro_f1'] * 100:.1f} %**. Accuracy looks high mainly because most pixels are 'other'.",
        "",
        "| Class | Precision | Recall | F1 | F1 range over folds | Pixels |",
        "|---|---:|---:|---:|---:|---:|",
    ]
    for k, v in P["all"]["per_class"].items():
        sp = P["f1_range"][k]
        lines.append(f"| {k} | {v['precision'] * 100:.1f} % | {v['recall'] * 100:.1f} % | {v['f1'] * 100:.1f} % | "
                     f"{sp[0] * 100:.0f}-{sp[1] * 100:.0f} % | {v['pixels']:,} |")
    lines += ["", "Confusion matrix (rows: map label, columns: model):", "",
              "| | " + " | ".join(C.CLASSES) + " |", "|---" * (len(C.CLASSES) + 1) + "|"]
    for k, row in enumerate(P["all"]["confusion_matrix"]["values"]):
        lines.append(f"| **{C.CLASSES[k]}** | " + " | ".join(f"{v:,}" for v in row) + " |")
    lines += ["", "The map labels (OSM / Overture) are incomplete and not from the image dates, so part",
              "of every 'error' is the map, not the model."]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


# ---------------------------------------------------------------- main

def make_model(seed: int, max_iter: int):
    from sklearn.ensemble import HistGradientBoostingClassifier
    # No early stopping: a random pixel split would leak neighbours of the training pixels.
    return HistGradientBoostingClassifier(max_iter=max_iter, learning_rate=0.08, max_leaf_nodes=63,
                                          l2_regularization=1.0, early_stopping=False, random_state=seed)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--per-class", type=int, default=60000, help="training pixels per class")
    ap.add_argument("--tile-cap", type=int, default=300, help="max training pixels per class and 1 km tile")
    ap.add_argument("--eval", type=int, default=800000, help="pixels outside Potsdam for choosing thresholds")
    ap.add_argument("--iters", type=int, default=400)
    ap.add_argument("--seed", type=int, default=42)
    args = ap.parse_args()

    import joblib
    import rasterio

    t_start = time.time()
    C.ensure_dirs()
    rng = np.random.default_rng(args.seed)
    seasons = C.seasons_on_disk()
    if C.MAIN_SEASON not in seasons:
        raise SystemExit("No summer scene in data/. Run step 1 first.")
    print(f"Seasons: {', '.join(seasons)}")

    with rasterio.open(C.LABELS_REGION) as s:
        labels = s.read(1)
    with rasterio.open(C.scl_path(C.MAIN_SEASON)) as s:
        scl = s.read(1)
    H, W = labels.shape
    valid = (scl > 0) & ~np.isin(scl, C.SCL_BAD)
    del scl
    cr0, cc0, ch, cw = C.city_window()
    in_city = np.zeros((H, W), bool)
    in_city[cr0:cr0 + ch, cc0:cc0 + cw] = True
    lab_flat, valid_flat, city_flat = labels.ravel(), valid.ravel(), in_city.ravel()

    # Training pixels: whole region, even per class, capped per tile.
    train_idx = np.concatenate([
        capped_sample(np.flatnonzero(valid_flat & (lab_flat == k)), W, args.per_class, args.tile_cap, rng)
        for k in range(len(C.CLASSES))])
    # Pixels outside Potsdam to choose thresholds (random, realistic class mix).
    out_cand = np.flatnonzero(valid_flat & ~city_flat)
    eval_idx = np.sort(rng.choice(out_cand, min(args.eval, len(out_cand)), replace=False))
    del out_cand
    print(f"Training pixels: {len(train_idx):,} (" +
          ", ".join(f"{C.CLASSES[k]} {int((lab_flat[train_idx] == k).sum()):,}" for k in range(len(C.CLASSES))) +
          f"); threshold pixels outside Potsdam: {len(eval_idx):,}")

    # One pass over the region: features for the sampled pixels and the whole city window.
    readers = {s: (rasterio.open(C.scene_path(s)), rasterio.open(C.scl_path(s))) for s in seasons}
    want = np.concatenate([train_idx, eval_idx])
    want_r, want_c = want // W, want % W
    Xwant, names, Xcity = None, None, None
    n_tiles = ((H + TILE - 1) // TILE) * ((W + TILE - 1) // TILE)
    done = 0
    for r0 in range(0, H, TILE):
        for c0 in range(0, W, TILE):
            r1, c1 = min(H, r0 + TILE), min(W, c0 + TILE)
            sel = np.flatnonzero((want_r >= r0) & (want_r < r1) & (want_c >= c0) & (want_c < c1))
            touches_city = r0 < cr0 + ch and r1 > cr0 and c0 < cc0 + cw and c1 > cc0
            done += 1
            if len(sel) == 0 and not touches_city:
                continue
            F, names, _ = tile_features(readers, seasons, r0, r1, c0, c1, H, W)
            if Xwant is None:
                Xwant = np.full((len(want), len(names)), np.nan, dtype=np.float32)
                Xcity = np.full((len(names), ch, cw), np.nan, dtype=np.float32)
            if len(sel):
                Xwant[sel] = F[:, want_r[sel] - r0, want_c[sel] - c0].T
            if touches_city:
                a0, a1 = max(r0, cr0), min(r1, cr0 + ch)
                b0, b1 = max(c0, cc0), min(c1, cc0 + cw)
                Xcity[:, a0 - cr0:a1 - cr0, b0 - cc0:b1 - cc0] = F[:, a0 - r0:a1 - r0, b0 - c0:b1 - c0]
            print(f"  features: tile {done}/{n_tiles}", end="\r", flush=True)
    print(f"  features: {len(names)} per pixel, done in {time.time() - t_start:.0f} s        ")
    for ds in readers.values():
        ds[0].close()
        ds[1].close()

    Xtr, ytr = Xwant[:len(train_idx)], lab_flat[train_idx]
    Xev, yev = Xwant[len(train_idx):], lab_flat[eval_idx]
    fold_tr = fold_of(train_idx // W, train_idx % W)
    fold_ev = fold_of(eval_idx // W, eval_idx % W)
    city_valid = valid[cr0:cr0 + ch, cc0:cc0 + cw]
    city_lab = labels[cr0:cr0 + ch, cc0:cc0 + cw]
    city_fold = folds(H, W)[cr0:cr0 + ch, cc0:cc0 + cw]
    fold_region = None

    ev_pred = np.zeros(len(eval_idx), np.uint8)
    ev_conf = np.zeros(len(eval_idx), np.uint8)
    city_cls = np.full((ch, cw), C.NODATA, np.uint8)
    city_conf = np.zeros((ch, cw), np.uint8)
    Xcity_flat = Xcity.reshape(len(names), -1)
    per_fold = []

    def weights(clf, area_mask_flat, y_seen):
        real = np.bincount(lab_flat[area_mask_flat], minlength=len(C.CLASSES))[clf.classes_]
        seen = np.bincount(y_seen, minlength=len(C.CLASSES))[clf.classes_]
        return (real / real.sum()) / np.maximum(seen / seen.sum(), 1e-9)

    for f in range(N_FOLDS):
        t0 = time.time()
        tr = fold_tr != f
        clf = make_model(args.seed + f, args.iters).fit(Xtr[tr], ytr[tr])
        if fold_region is None:
            fold_region = folds(H, W).ravel()
        wts = weights(clf, valid_flat & (fold_region != f), ytr[tr])

        def proba(X):
            p = clf.predict_proba(X) * wts
            return p / p.sum(1, keepdims=True)

        e = fold_ev == f
        if e.any():
            p = proba(Xev[e])
            ev_pred[e], ev_conf[e] = clf.classes_[p.argmax(1)], np.round(p.max(1) * 100)
        target = np.flatnonzero((city_valid & (city_fold == f)).ravel())
        for i in range(0, len(target), 250_000):
            idx = target[i:i + 250_000]
            p = proba(Xcity_flat[:, idx].T)
            city_cls.ravel()[idx] = clf.classes_[p.argmax(1)]
            city_conf.ravel()[idx] = np.round(p.max(1) * 100)
        sc = scores(city_lab.ravel()[target], city_cls.ravel()[target])
        per_fold.append({"fold": f, "train_pixels": int(tr.sum()), "potsdam_pixels": int(len(target)),
                         "f1": {k: v["f1"] for k, v in sc["per_class"].items()}})
        print(f"  fold {f + 1}/{N_FOLDS}: trained on {int(tr.sum()):,} px, predicted {len(target):,} unseen "
              f"Potsdam px, macro F1 {sc['macro_f1'] * 100:.1f} %  ({time.time() - t0:.0f} s)", flush=True)

    thr = pick_thresholds(yev, ev_pred, ev_conf)
    ok = city_valid.ravel()
    yc, pc, cc = city_lab.ravel()[ok], city_cls.ravel()[ok], city_conf.ravel()[ok]
    f1s = np.array([[pf["f1"][k] for k in C.CLASSES] for pf in per_fold])
    t, w_, h_ = C.region_grid()
    m = {
        "region": f"{w_ * C.RES / 1000:.0f} x {h_ * C.RES / 1000:.0f} km around Potsdam",
        "seasons": seasons, "features": names, "train_pixels": int(len(train_idx)),
        "split": f"{N_FOLDS}-fold spatial cross-validation on 1 km tiles",
        "thresholds": thr,
        "outside_potsdam": {"all": scores(yev, ev_pred), "at_thresholds": at_thresholds(yev, ev_pred, ev_conf, thr)},
        "potsdam": {"all": scores(yc, pc), "at_thresholds": at_thresholds(yc, pc, cc, thr),
                    "f1_range": {k: [float(f1s[:, i].min()), float(f1s[:, i].max())]
                                 for i, k in enumerate(C.CLASSES)},
                    "n_pixels": int(ok.sum())},
        "folds": per_fold,
    }
    if C.LABELS_ALKIS.exists():
        with rasterio.open(C.LABELS_ALKIS) as s_:
            ya = s_.read(1).ravel()[ok]
        m["potsdam"]["alkis_at_thresholds"] = alkis_check(ya, pc, cc, thr)
    (C.OUT / "metrics.json").write_text(json.dumps(m, indent=2), encoding="utf-8")
    C.THRESHOLDS.write_text(json.dumps(thr, indent=2), encoding="utf-8")
    write_metrics_md(m, C.OUT / "metrics.md")
    if "alkis_at_thresholds" in m["potsdam"]:
        print("Precision in Potsdam against the official cadastre (ALKIS):",
              ", ".join(f"{k} {v['precision'] * 100:.0f} %" if v["precision"] is not None else f"{k} -"
                        for k, v in m["potsdam"]["alkis_at_thresholds"].items()))
    print("Thresholds (chosen outside Potsdam) and precision in Potsdam (vs OSM):")
    for k, v in thr.items():
        a = m["potsdam"]["at_thresholds"][k]
        prec = f"{a['precision'] * 100:.0f} %" if a["precision"] is not None else "-"
        print(f"  {k:14s} conf >= {v['min_confidence']:2d}: outside {v['precision_outside_potsdam'] * 100:3.0f} %"
              f"{'' if v['target_reached'] else ' (below target)'}, Potsdam {prec}, recall {a['recall'] * 100:.0f} %")

    with rasterio.open(C.PRED, "w", **C.profile(2, "uint8", nodata=C.NODATA)) as dst:
        dst.write(city_cls, 1)
        dst.write(city_conf, 2)
        dst.set_band_description(1, "class (cross-validated): " + ", ".join(f"{i}={n}" for i, n in enumerate(C.CLASSES)))
        dst.set_band_description(2, "confidence 0-100")

    print("Training the final model on all training pixels ...", flush=True)
    clf = make_model(args.seed, args.iters).fit(Xtr, ytr)
    wts = weights(clf, valid_flat, ytr)
    joblib.dump({"model": clf, "features": names, "seasons": seasons, "classes": C.CLASSES,
                 "class_weights": wts, "thresholds": thr,
                 "note": "multiply predict_proba by class_weights and renormalise; report a class only "
                         "above its min_confidence"}, C.MODEL, compress=3)
    print(f"Wrote output/prediction.tif, thresholds.json, metrics.md and model.joblib "
          f"({(time.time() - t_start) / 60:.1f} min)")
    C.log("train", model="sklearn HistGradientBoostingClassifier", seasons=seasons, n_features=len(names),
          region=m["region"], train_pixels=int(len(train_idx)), validation=m["split"],
          thresholds={k: v["min_confidence"] for k, v in thr.items()},
          potsdam_precision_at_thresholds={k: v["precision"] for k, v in m["potsdam"]["at_thresholds"].items()},
          potsdam_macro_f1=round(m["potsdam"]["all"]["macro_f1"], 4))


if __name__ == "__main__":
    main()
