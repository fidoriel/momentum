"""DOP step 3: train on the orthophotos, test honestly, predict Potsdam at 1 m.

Inputs are the orthophotos only (red, green, blue, near-infrared at 1 m), turned into
per-pixel features: colours, NDVI, brightness, local mean and spread in 3, 9 and 25 m
windows, edges, bright and dark details (morphological top-hats, which pick out roofs
and shadows), and the greenness and built-up share of the surrounding 51 m.

Against overfitting, the grid is cut into its 1 km tiles in five groups (folds). Each
fold is predicted by a model trained on the other four, so every pixel of the map,
every score and every find comes from a model that never saw that tile's labels.

Reporting thresholds: for each class, the lowest confidence at which at least 90 % of
the model's pixels match the labels, chosen on folds 1-3 and then checked on folds 4-5,
which played no part in choosing them.

Writes data_dop/prediction_1m.tif, output_dop/thresholds.json, output_dop/metrics.{md,json}
and output_dop/model.joblib (one model on all tiles, for new images).
"""
from __future__ import annotations

import argparse
import json
import time
import warnings

import numpy as np
from scipy import ndimage

import dop_common as D

N_FOLDS = 5
HALO = 32
TARGET_PRECISION = 0.90
MIN_SUPPORT = 200
CHOOSE_FOLDS = (0, 1, 2)     # thresholds chosen here ...
CHECK_FOLDS = (3, 4)         # ... and checked here


# ---------------------------------------------------------------- features

def features(rgbi: np.ndarray):
    """(4, h, w) uint8 RGBI -> (n, h, w) float32 features, names."""
    r, g, b, n = (rgbi[i].astype(np.float32) for i in range(4))
    bright = (r + g + b) / 3
    ndvi = (n - r) / np.maximum(n + r, 1)
    ndwi = (g - n) / np.maximum(g + n, 1)
    sat = np.max(rgbi[:3], axis=0).astype(np.float32) - np.min(rgbi[:3], axis=0)
    feats = [r, g, b, n, bright, ndvi, ndwi, sat]
    names = ["red", "green", "blue", "nir", "brightness", "ndvi", "ndwi", "saturation"]
    for name, arr in (("brightness", bright), ("ndvi", ndvi), ("nir", n)):
        for size in (3, 9, 25):
            m = ndimage.uniform_filter(arr, size, mode="reflect")
            m2 = ndimage.uniform_filter(arr * arr, size, mode="reflect")
            feats += [m, np.sqrt(np.maximum(m2 - m * m, 0))]
            names += [f"{name}_mean{size}m", f"{name}_std{size}m"]
    grad = np.hypot(ndimage.sobel(bright, 0), ndimage.sobel(bright, 1))
    for size in (3, 9):
        feats.append(ndimage.uniform_filter(grad, size, mode="reflect"))
        names.append(f"edges_mean{size}m")
    feats.append(bright - ndimage.grey_opening(bright, size=(15, 15)))      # small bright things (roofs)
    feats.append(ndimage.grey_closing(bright, size=(15, 15)) - bright)      # small dark things (shadows)
    names += ["bright_tophat15m", "dark_tophat15m"]
    feats.append(ndimage.uniform_filter((bright < 50).astype(np.float32), 9, mode="reflect"))
    names.append("shadow_share9m")
    feats.append(ndimage.uniform_filter(ndvi, 51, mode="reflect"))
    feats.append(ndimage.uniform_filter((ndvi < 0.15).astype(np.float32), 51, mode="reflect"))
    names += ["ndvi_mean51m", "unvegetated_share51m"]
    return np.stack(feats).astype(np.float32), names


def tile_features(src, r0, c0, H, W):
    """Features for one 1 km tile (rows r0.., cols c0..), computed with a halo."""
    from rasterio.windows import Window

    hr0, hc0 = max(0, r0 - HALO), max(0, c0 - HALO)
    hr1, hc1 = min(H, r0 + D.TILE_PX + HALO), min(W, c0 + D.TILE_PX + HALO)
    rgbi = src.read(window=Window(hc0, hr0, hc1 - hc0, hr1 - hr0))
    F, names = features(rgbi)
    sl = (slice(None), slice(r0 - hr0, r0 - hr0 + D.TILE_PX), slice(c0 - hc0, c0 - hc0 + D.TILE_PX))
    valid = (rgbi[:, sl[1], sl[2]] > 0).any(axis=0)
    return F[sl], names, valid


def fold_of_tile(r0, c0):
    tr, tc = r0 // D.TILE_PX, c0 // D.TILE_PX
    return (tc * 2 + tr * 3) % N_FOLDS


# ---------------------------------------------------------------- scoring

def scores(y_true, y_pred) -> dict:
    from sklearn.metrics import confusion_matrix, precision_recall_fscore_support

    ks = list(range(len(D.CLASSES)))
    p, r, f, n = precision_recall_fscore_support(y_true, y_pred, labels=ks, zero_division=0)
    return {"overall_accuracy": float((y_true == y_pred).mean()), "macro_f1": float(np.mean(f)),
            "per_class": {D.CLASSES[k]: {"precision": float(p[k]), "recall": float(r[k]), "f1": float(f[k]),
                                         "pixels": int(n[k])} for k in ks},
            "confusion_matrix": {"rows_true_cols_pred": D.CLASSES,
                                 "values": confusion_matrix(y_true, y_pred, labels=ks).tolist()}}


def pick_thresholds(y, pred, conf) -> dict:
    out = {}
    for k in range(1, len(D.CLASSES)):
        sel, best, name = pred == k, None, D.CLASSES[k]
        for t in range(40, 100):
            m = sel & (conf >= t)
            n = int(m.sum())
            if n < MIN_SUPPORT:
                break
            prec = float((y[m] == k).mean())
            if best is None or prec > best[1]:
                best = (t, prec, n)
            if prec >= TARGET_PRECISION:
                out[name] = {"min_confidence": t, "precision_when_chosen": round(prec, 3), "pixels": n,
                             "target_reached": True}
                break
        if name not in out:
            t, prec, n = best if best else (101, 0.0, 0)      # 101 = never report this class
            out[name] = {"min_confidence": t, "precision_when_chosen": round(prec, 3), "pixels": n,
                         "target_reached": False}
    return out


def at_thresholds(y, pred, conf, thr) -> dict:
    out = {}
    for k in range(1, len(D.CLASSES)):
        name = D.CLASSES[k]
        m = (pred == k) & (conf >= thr[name]["min_confidence"])
        out[name] = {"precision": float((y[m] == k).mean()) if m.any() else None,
                     "recall": float((m & (y == k)).sum() / max((y == k).sum(), 1)), "pixels_reported": int(m.sum())}
    return out


def write_metrics_md(m, path):
    lines = ["# Bonus model (orthophotos): test scores", "",
             "Every number comes from **five-fold spatial cross-validation** on the 1 km orthophoto tiles:",
             "each tile is predicted by a model trained only on the other four groups of tiles.", "",
             "## What the model reports", "",
             f"Confidence thresholds were chosen on tile groups 1-3 (lowest confidence with at least "
             f"{int(TARGET_PRECISION * 100)} % of pixels matching the labels) and then **checked on groups 4-5**, "
             "which played no part in choosing them:", "",
             "| Class | Min. confidence | Precision when chosen (groups 1-3) | **Precision on unseen groups 4-5** | Recall (4-5) |",
             "|---|---:|---:|---:|---:|"]
    for k, v in m["thresholds"].items():
        a = m["check"][k]
        prec = f"{a['precision'] * 100:.0f} %" if a["precision"] is not None else "nothing reported"
        flag = "" if v["target_reached"] else " (target not reached)"
        lines.append(f"| {k} | {v['min_confidence']} | {v['precision_when_chosen'] * 100:.0f} %{flag} | **{prec}** | "
                     f"{a['recall'] * 100:.0f} % |")
    a = m["all"]
    lines += ["", "Precision = of the pixels the model reports as this class, how many the labels agree with.",
              "Only precision decides the bonus points (10 random finds, one point per correct find),",
              "so the model is tuned to be sure rather than complete.", "",
              "## All pixels, no thresholds", "",
              f"Accuracy {a['overall_accuracy'] * 100:.1f} %, macro F1 **{a['macro_f1'] * 100:.1f} %** "
              f"(on {m['n_eval']:,} randomly sampled labelled pixels).", "",
              "| Class | Precision | Recall | F1 |", "|---|---:|---:|---:|"]
    for k, v in a["per_class"].items():
        lines.append(f"| {k} | {v['precision'] * 100:.1f} % | {v['recall'] * 100:.1f} % | {v['f1'] * 100:.1f} % |")
    lines += ["", "Labels: buildings and residential areas from the official cadastre ALKIS, parks and building",
              "sites from OpenStreetMap / Overture. Labels are not from the photo date, so part of every",
              "'error' is the label, not the model."]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


# ---------------------------------------------------------------- main

def make_model(seed, iters):
    from sklearn.ensemble import HistGradientBoostingClassifier
    return HistGradientBoostingClassifier(max_iter=iters, learning_rate=0.1, max_leaf_nodes=63,
                                          l2_regularization=1.0, early_stopping=False, random_state=seed)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cap", type=int, default=300, help="training pixels per class and 1 km tile")
    ap.add_argument("--eval", type=int, default=4000, help="scoring pixels per tile")
    ap.add_argument("--iters", type=int, default=300)
    ap.add_argument("--seed", type=int, default=42)
    args = ap.parse_args()

    import joblib
    import rasterio
    from rasterio.windows import Window

    t_start = time.time()
    D.ensure_dirs()
    rng = np.random.default_rng(args.seed)
    t, W_, H_ = D.grid()
    H, W = H_, W_
    all_tiles = D.tiles()
    src = rasterio.open(D.MOSAIC)
    lab_ds = rasterio.open(D.LABELS)

    # Pass 1: sample training and scoring pixels tile by tile.
    Xs, ys, folds_s, kinds = [], [], [], []           # kind 0 = train, 1 = eval
    counts = np.zeros((N_FOLDS, len(D.CLASSES)), np.int64)
    names = None
    for i, (e, n, r0, c0) in enumerate(all_tiles, 1):
        lab = lab_ds.read(1, window=Window(c0, r0, D.TILE_PX, D.TILE_PX))
        if (lab == D.NODATA).all():
            continue
        F, names, valid = tile_features(src, r0, c0, H, W)
        ok = valid & (lab != D.NODATA)
        if not ok.any():
            continue
        f = fold_of_tile(r0, c0)
        counts[f] += np.bincount(lab[ok], minlength=len(D.CLASSES))[:len(D.CLASSES)]
        flat_ok = np.flatnonzero(ok.ravel())
        lab_flat = lab.ravel()
        pick = []
        for k in range(len(D.CLASSES)):
            cand = flat_ok[lab_flat[flat_ok] == k]
            if len(cand):
                pick.append(rng.choice(cand, min(args.cap, len(cand)), replace=False))
        tr = np.concatenate(pick)
        ev = rng.choice(flat_ok, min(args.eval, len(flat_ok)), replace=False)
        Ff = F.reshape(len(names), -1)
        for idx, kind in ((tr, 0), (ev, 1)):
            Xs.append(Ff[:, idx].T.copy())
            ys.append(lab_flat[idx])
            folds_s.append(np.full(len(idx), f, np.int8))
            kinds.append(np.full(len(idx), kind, np.int8))
        print(f"  sampling tile {i}/{len(all_tiles)}  ({time.time() - t_start:.0f} s)", end="\r", flush=True)
    X, y = np.concatenate(Xs), np.concatenate(ys)
    fold_s, kind = np.concatenate(folds_s), np.concatenate(kinds)
    del Xs
    print(f"\n{len(names)} features; training pixels {int((kind == 0).sum()):,}, scoring pixels {int((kind == 1).sum()):,}")

    # Train one model per fold on the other four.
    models = []
    for f in range(N_FOLDS):
        t0 = time.time()
        m = (kind == 0) & (fold_s != f)
        clf = make_model(args.seed + f, args.iters).fit(X[m], y[m])
        real = counts[np.arange(N_FOLDS) != f].sum(0)[clf.classes_].astype(float)
        seen = np.bincount(y[m], minlength=len(D.CLASSES))[clf.classes_].astype(float)
        wts = (real / real.sum()) / np.maximum(seen / seen.sum(), 1e-9)
        models.append((clf, wts))
        print(f"  fold {f + 1}/{N_FOLDS} trained on {int(m.sum()):,} px ({time.time() - t0:.0f} s)", flush=True)

    def proba(f, Xp):
        clf, wts = models[f]
        p = clf.predict_proba(Xp) * wts
        p /= p.sum(1, keepdims=True)
        return clf.classes_[p.argmax(1)].astype(np.uint8), np.round(p.max(1) * 100).astype(np.uint8)

    ev = kind == 1
    pred, conf = np.zeros(len(y), np.uint8), np.zeros(len(y), np.uint8)
    for f in range(N_FOLDS):
        m = ev & (fold_s == f)
        if m.any():
            pred[m], conf[m] = proba(f, X[m])
    choose = ev & np.isin(fold_s, CHOOSE_FOLDS)
    check = ev & np.isin(fold_s, CHECK_FOLDS)
    thr = pick_thresholds(y[choose], pred[choose], conf[choose])
    met = {"thresholds": thr, "check": at_thresholds(y[check], pred[check], conf[check], thr),
           "all": scores(y[ev], pred[ev]), "n_eval": int(ev.sum()), "features": names,
           "split": "5-fold spatial cross-validation on 1 km tiles; thresholds chosen on folds 1-3, checked on 4-5"}
    (D.OUT / "metrics.json").write_text(json.dumps(met, indent=2), encoding="utf-8")
    D.THRESHOLDS.write_text(json.dumps(thr, indent=2), encoding="utf-8")
    write_metrics_md(met, D.OUT / "metrics.md")
    print("Thresholds (chosen on tile groups 1-3) and precision on unseen groups 4-5:")
    for k, v in thr.items():
        a = met["check"][k]
        prec = f"{a['precision'] * 100:.0f} %" if a["precision"] is not None else "-"
        print(f"  {k:14s} conf >= {v['min_confidence']:3d}: chosen {v['precision_when_chosen'] * 100:3.0f} %"
              f"{'' if v['target_reached'] else ' (below target)'}, unseen {prec}, recall {a['recall'] * 100:.0f} %")

    # Pass 2: predict every tile inside Potsdam with the model that did not train on it.
    with rasterio.open(D.PRED, "w", **D.profile(2, "uint8", nodata=D.NODATA)) as dst:
        for i, (e, n, r0, c0) in enumerate(all_tiles, 1):
            inside = D.boundary_mask((r0, c0, D.TILE_PX, D.TILE_PX))
            if not inside.any():
                continue
            F, _, valid = tile_features(src, r0, c0, H, W)
            todo = np.flatnonzero((inside & valid).ravel())
            cls = np.full(D.TILE_PX * D.TILE_PX, D.NODATA, np.uint8)
            cf = np.zeros(D.TILE_PX * D.TILE_PX, np.uint8)
            if len(todo):
                cls[todo], cf[todo] = proba(fold_of_tile(r0, c0), F.reshape(len(names), -1)[:, todo].T)
            win = Window(c0, r0, D.TILE_PX, D.TILE_PX)
            dst.write(cls.reshape(D.TILE_PX, D.TILE_PX), 1, window=win)
            dst.write(cf.reshape(D.TILE_PX, D.TILE_PX), 2, window=win)
            print(f"  predicting tile {i}/{len(all_tiles)}  ({time.time() - t_start:.0f} s)", end="\r", flush=True)
        dst.set_band_description(1, "class (cross-validated): " + ", ".join(f"{i}={n}" for i, n in enumerate(D.CLASSES)))
        dst.set_band_description(2, "confidence 0-100")
    print()

    print("Training the final model on all tiles ...", flush=True)
    m = kind == 0
    clf = make_model(args.seed, args.iters).fit(X[m], y[m])
    real = counts.sum(0)[clf.classes_].astype(float)
    seen = np.bincount(y[m], minlength=len(D.CLASSES))[clf.classes_].astype(float)
    joblib.dump({"model": clf, "features": names, "classes": D.CLASSES,
                 "class_weights": (real / real.sum()) / np.maximum(seen / seen.sum(), 1e-9), "thresholds": thr,
                 "note": "features from dop3_train.features(); multiply predict_proba by class_weights, "
                         "renormalise, report a class only above its min_confidence"}, D.MODEL, compress=3)
    src.close()
    lab_ds.close()
    print(f"Done in {(time.time() - t_start) / 60:.1f} min")
    D.log("train", model="sklearn HistGradientBoostingClassifier", inputs="orthophoto RGBI at 1 m, 33 features",
          split=met["split"], thresholds={k: v["min_confidence"] for k, v in thr.items()},
          precision_unseen={k: v["precision"] for k, v in met["check"].items()},
          macro_f1=round(met["all"]["macro_f1"], 4))


if __name__ == "__main__":
    warnings.simplefilter("ignore", RuntimeWarning)
    main()
