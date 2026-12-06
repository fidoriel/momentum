"""GPU step 3: a U-Net vision model on the orthophotos, tested honestly.

A U-Net (segmentation network) with a ResNet-34 encoder pre-trained on ImageNet looks
at 256 x 256 m windows of the 1 m orthophoto (red, green, blue, near-infrared) and
labels every pixel: other, building, building site, park, liveable area. Unlike the
pixel classifier (dop3_train.py) it sees shapes and context: a roof next to its
shadow, a road between houses, paths through a lawn.

Same honest testing as the CPU version: the 1 km tiles are split into five groups
(folds); each group is predicted by a network trained only on the other four, with
the labels of the held-out tiles hidden even inside training windows. Thresholds for
90 % precision are chosen on groups 1-3 and checked on groups 4-5.

Writes data_dop/prediction_gpu_1m.tif, output_gpu/thresholds.json,
output_gpu/metrics.{md,json} and output_gpu/model_unet.pt (one network on all tiles).

Run with BONUS_DOP_VARIANT=gpu (run_gpu.py does that).
"""
from __future__ import annotations

import argparse
import json
import os
import time

import numpy as np

os.environ.setdefault("BONUS_DOP_VARIANT", "gpu")
import dop_common as D                    # noqa: E402
from dop3_train import (CHECK_FOLDS, CHOOSE_FOLDS, N_FOLDS, at_thresholds,  # noqa: E402
                        pick_thresholds, scores, write_metrics_md)

PATCH = 256
K = len(D.CLASSES)


def device():
    import torch
    if torch.cuda.is_available():
        return torch.device("cuda")
    if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
        return torch.device("mps")
    return torch.device("cpu")


def build_model(pretrained: bool):
    import segmentation_models_pytorch as smp
    return smp.Unet(encoder_name="resnet34", encoder_weights="imagenet" if pretrained else None,
                    in_channels=4, classes=K)


def tile_fold_map(H, W):
    """Fold number per 1 km tile, as (rows, cols) array."""
    tr, tc = np.indices((H // D.TILE_PX, W // D.TILE_PX))
    return (tc * 2 + tr * 3) % N_FOLDS


class Patches:
    """Random training windows with flips and rotations; held-out tiles' labels hidden."""

    def __init__(self, img, lab, tfold, train_folds, rng, rare_share=0.4):
        self.img, self.lab, self.tfold, self.rng = img, lab, tfold, rng
        H, W = lab.shape
        self.H, self.W = H, W
        self.train_tiles = np.argwhere(np.isin(tfold, train_folds))
        self.train_folds = np.asarray(train_folds)
        # Pixels of the rarer classes in training tiles, to centre some windows on them.
        self.rare = []
        for k in (2, 3):
            rr, cc = np.nonzero(lab[::4, ::4] == k)
            rr, cc = rr * 4, cc * 4
            ok = np.isin(tfold[rr // D.TILE_PX, cc // D.TILE_PX], train_folds)
            if ok.any():
                self.rare.append(np.stack([rr[ok], cc[ok]], 1))
        self.rare = np.concatenate(self.rare) if self.rare else np.zeros((0, 2), int)
        self.rare_share = rare_share

    def one(self):
        rng = self.rng
        for _ in range(20):
            if len(self.rare) and rng.random() < self.rare_share:
                r, c = self.rare[rng.integers(len(self.rare))]
                r0, c0 = r - rng.integers(PATCH), c - rng.integers(PATCH)
            else:
                tr, tc = self.train_tiles[rng.integers(len(self.train_tiles))]
                r0 = tr * D.TILE_PX + rng.integers(-PATCH // 2, D.TILE_PX - PATCH // 2)
                c0 = tc * D.TILE_PX + rng.integers(-PATCH // 2, D.TILE_PX - PATCH // 2)
            r0 = int(np.clip(r0, 0, self.H - PATCH))
            c0 = int(np.clip(c0, 0, self.W - PATCH))
            x = self.img[:, r0:r0 + PATCH, c0:c0 + PATCH]
            y = self.lab[r0:r0 + PATCH, c0:c0 + PATCH].copy()
            rows = (np.arange(r0, r0 + PATCH) // D.TILE_PX)[:, None]
            cols = (np.arange(c0, c0 + PATCH) // D.TILE_PX)[None, :]
            y[~np.isin(self.tfold[rows, cols], self.train_folds)] = D.NODATA   # hide held-out labels
            y[(x == 0).all(0)] = D.NODATA
            if (y != D.NODATA).mean() > 0.2:
                break
        k = rng.integers(4)
        x, y = np.rot90(x, k, axes=(1, 2)), np.rot90(y, k)
        if rng.random() < 0.5:
            x, y = x[:, :, ::-1], y[:, ::-1]
        return np.ascontiguousarray(x), np.ascontiguousarray(y)

    def batch(self, n):
        xs, ys = zip(*(self.one() for _ in range(n)))
        return np.stack(xs), np.stack(ys)


def train_net(img, lab, tfold, train_folds, args, seed, mean, std, dev):
    import torch
    import torch.nn.functional as F

    torch.manual_seed(seed)
    rng = np.random.default_rng(seed)
    data = Patches(img, lab, tfold, train_folds, rng)
    net = build_model(not args.no_pretrained).to(dev)
    counts = np.bincount(lab[::4, ::4][lab[::4, ::4] != D.NODATA], minlength=K)[:K].astype(float)
    cw = torch.tensor(np.clip((counts.sum() / np.maximum(counts, 1)) ** 0.5, 1, 20) /
                      np.clip((counts.sum() / np.maximum(counts, 1)) ** 0.5, 1, 20).min(),
                      dtype=torch.float32, device=dev)
    opt = torch.optim.AdamW(net.parameters(), lr=args.lr, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=args.lr, total_steps=args.steps, pct_start=0.1)
    use_amp = dev.type == "cuda"
    scaler = torch.amp.GradScaler("cuda", enabled=use_amp)
    m_t = torch.tensor(mean, device=dev).view(1, 4, 1, 1)
    s_t = torch.tensor(std, device=dev).view(1, 4, 1, 1)
    net.train()
    t0, run = time.time(), 0.0
    for step in range(1, args.steps + 1):
        xb, yb = data.batch(args.batch)
        x = (torch.from_numpy(xb).to(dev).float() / 255 - m_t) / s_t
        y = torch.from_numpy(yb.astype(np.int64)).to(dev)
        with torch.autocast(device_type=dev.type, dtype=torch.float16, enabled=use_amp):
            loss = F.cross_entropy(net(x), y, weight=cw, ignore_index=D.NODATA)
        opt.zero_grad(set_to_none=True)
        scaler.scale(loss).backward()
        scaler.step(opt)
        scaler.update()
        sched.step()
        run = 0.98 * run + 0.02 * float(loss) if step > 1 else float(loss)
        if step % 100 == 0 or step == args.steps:
            print(f"    step {step}/{args.steps}  loss {run:.3f}  ({time.time() - t0:.0f} s)", end="\r", flush=True)
    print()
    return net


def predict_tile(net, img, r0, c0, mean, std, dev, H, W, margin=32):
    """Class probabilities (K, 1000, 1000) for one 1 km tile, with overlapping windows."""
    import torch

    win, step = 512, 512 - 2 * margin
    R0, C0 = max(0, r0 - margin), max(0, c0 - margin)
    R1, C1 = min(H, r0 + D.TILE_PX + margin), min(W, c0 + D.TILE_PX + margin)
    hh, ww = R1 - R0, C1 - C0
    acc = np.zeros((K, hh, ww), np.float32)
    cnt = np.zeros((hh, ww), np.float32)
    m_t = torch.tensor(mean, device=dev).view(1, 4, 1, 1)
    s_t = torch.tensor(std, device=dev).view(1, 4, 1, 1)
    ys = list(range(0, max(hh - win, 0) + 1, step)) or [0]
    xs = list(range(0, max(ww - win, 0) + 1, step)) or [0]
    if ys[-1] + win < hh:
        ys.append(hh - win)
    if xs[-1] + win < ww:
        xs.append(ww - win)
    net.eval()
    with torch.no_grad():
        for y0 in ys:
            for x0 in xs:
                y1, x1 = min(hh, y0 + win), min(ww, x0 + win)
                patch = img[:, R0 + y0:R0 + y1, C0 + x0:C0 + x1]
                ph, pw = patch.shape[1:]
                pad = np.zeros((4, win, win), np.uint8)
                pad[:, :ph, :pw] = patch
                x = (torch.from_numpy(pad[None]).to(dev).float() / 255 - m_t) / s_t
                with torch.autocast(device_type=dev.type, dtype=torch.float16, enabled=dev.type == "cuda"):
                    p = torch.softmax(net(x).float(), 1)[0, :, :ph, :pw].cpu().numpy()
                # weight the window centre more than its edges
                wy = np.minimum(np.arange(ph) + 1, ph - np.arange(ph))[:, None]
                wx = np.minimum(np.arange(pw) + 1, pw - np.arange(pw))[None, :]
                wgt = np.minimum(np.minimum(wy, wx), margin).astype(np.float32)
                acc[:, y0:y1, x0:x1] += p * wgt
                cnt[y0:y1, x0:x1] += wgt
    prob = acc / np.maximum(cnt, 1e-6)
    return prob[:, r0 - R0:r0 - R0 + D.TILE_PX, c0 - C0:c0 - C0 + D.TILE_PX]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--steps", type=int, default=4000, help="training steps per network")
    ap.add_argument("--batch", type=int, default=16)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--eval", type=int, default=4000, help="scoring pixels per tile")
    ap.add_argument("--no-pretrained", action="store_true", help="do not download ImageNet weights")
    ap.add_argument("--no-final", action="store_true", help="skip the final network on all tiles")
    ap.add_argument("--seed", type=int, default=42)
    args = ap.parse_args()

    import rasterio
    import torch
    from rasterio.windows import Window

    t_start = time.time()
    D.ensure_dirs()
    dev = device()
    print(f"Device: {dev}" + (f" ({torch.cuda.get_device_name(0)})" if dev.type == "cuda" else
                              "  -- no GPU found, this will be slow"))
    with rasterio.open(D.MOSAIC) as s:
        img = s.read()
    with rasterio.open(D.LABELS) as s:
        lab = s.read(1)
    H, W = lab.shape
    tfold = tile_fold_map(H, W)
    valid = (img > 0).any(0)
    mean = [float(img[b][valid].mean() / 255) for b in range(4)]
    std = [float(img[b][valid].std() / 255) + 1e-3 for b in range(4)]
    print(f"Mosaic {W} x {H} px; channel means {np.round(mean, 3).tolist()}")
    rng = np.random.default_rng(args.seed)
    all_tiles = [t for t in D.tiles()]

    pred = np.full((H, W), D.NODATA, np.uint8)
    conf = np.zeros((H, W), np.uint8)
    ev_y, ev_p, ev_c, ev_f = [], [], [], []
    for f in range(N_FOLDS):
        print(f"Fold {f + 1}/{N_FOLDS}: training on the other four tile groups ...", flush=True)
        net = train_net(img, lab, tfold, [g for g in range(N_FOLDS) if g != f], args, args.seed + f, mean, std, dev)
        mine = [(e, n, r0, c0) for e, n, r0, c0 in all_tiles if tfold[r0 // D.TILE_PX, c0 // D.TILE_PX] == f]
        for i, (e, n, r0, c0) in enumerate(mine, 1):
            sl = (slice(r0, r0 + D.TILE_PX), slice(c0, c0 + D.TILE_PX))
            v = valid[sl]
            if not v.any():
                continue
            p = predict_tile(net, img, r0, c0, mean, std, dev, H, W)
            cls = p.argmax(0).astype(np.uint8)
            cf = np.round(p.max(0) * 100).astype(np.uint8)
            cls[~v] = D.NODATA
            pred[sl], conf[sl] = cls, cf
            lt = lab[sl]
            ok = np.flatnonzero((v & (lt != D.NODATA)).ravel())
            if len(ok):
                pick = rng.choice(ok, min(args.eval, len(ok)), replace=False)
                ev_y.append(lt.ravel()[pick])
                ev_p.append(cls.ravel()[pick])
                ev_c.append(cf.ravel()[pick])
                ev_f.append(np.full(len(pick), f, np.int8))
            print(f"    predicting held-out tile {i}/{len(mine)}", end="\r", flush=True)
        print()
        del net
        if dev.type == "cuda":
            torch.cuda.empty_cache()

    y, pc, cc, fo = (np.concatenate(a) for a in (ev_y, ev_p, ev_c, ev_f))
    choose, check = np.isin(fo, CHOOSE_FOLDS), np.isin(fo, CHECK_FOLDS)
    thr = pick_thresholds(y[choose], pc[choose], cc[choose])
    met = {"model": "U-Net, ResNet-34 encoder" + (" (ImageNet pre-trained)" if not args.no_pretrained else ""),
           "thresholds": thr, "check": at_thresholds(y[check], pc[check], cc[check], thr),
           "all": scores(y, pc), "n_eval": int(len(y)), "features": ["red", "green", "blue", "nir (1 m windows)"],
           "split": "5-fold spatial cross-validation on 1 km tiles; thresholds chosen on folds 1-3, checked on 4-5",
           "training": {"steps": args.steps, "batch": args.batch, "patch_m": PATCH, "lr": args.lr}}
    (D.OUT / "metrics.json").write_text(json.dumps(met, indent=2), encoding="utf-8")
    D.THRESHOLDS.write_text(json.dumps(thr, indent=2), encoding="utf-8")
    write_metrics_md(met, D.OUT / "metrics.md")
    md = (D.OUT / "metrics.md").read_text(encoding="utf-8").replace(
        "# Bonus model (orthophotos): test scores", "# Bonus model (orthophotos, U-Net on GPU): test scores")
    (D.OUT / "metrics.md").write_text(md, encoding="utf-8")
    print("Thresholds (chosen on tile groups 1-3) and precision on unseen groups 4-5:")
    for k, v in thr.items():
        a = met["check"][k]
        prec = f"{a['precision'] * 100:.0f} %" if a["precision"] is not None else "-"
        print(f"  {k:14s} conf >= {v['min_confidence']:3d}: chosen {v['precision_when_chosen'] * 100:3.0f} %"
              f"{'' if v['target_reached'] else ' (below target)'}, unseen {prec}, recall {a['recall'] * 100:.0f} %")

    inside = D.boundary_mask()
    pred[~inside] = D.NODATA
    with rasterio.open(D.PRED, "w", **D.profile(2, "uint8", nodata=D.NODATA)) as dst:
        dst.write(pred, 1)
        dst.write(conf, 2)
        dst.set_band_description(1, "class (cross-validated U-Net): " + ", ".join(f"{i}={n}" for i, n in enumerate(D.CLASSES)))
        dst.set_band_description(2, "confidence 0-100")

    if not args.no_final:
        print("Training the final network on all tiles ...", flush=True)
        net = train_net(img, lab, tfold, list(range(N_FOLDS)), args, args.seed, mean, std, dev)
        # Half precision keeps the file under GitHub's 100 MB limit (about 49 MB).
        half = {k: (v.half() if v.is_floating_point() else v) for k, v in net.state_dict().items()}
        torch.save({"state_dict": half, "dtype": "float16 (call .float() after loading)", "arch": "smp.Unet(resnet34, in_channels=4, classes=5)",
                    "classes": D.CLASSES, "mean": mean, "std": std, "thresholds": thr,
                    "input": "orthophoto RGBI uint8 at 1 m, /255, minus mean, divided by std"}, D.MODEL)
    print(f"Done in {(time.time() - t_start) / 60:.1f} min")
    D.log("train", model=met["model"], device=str(dev), training=met["training"], split=met["split"],
          thresholds={k: v["min_confidence"] for k, v in thr.items()},
          precision_unseen={k: v["precision"] for k, v in met["check"].items()},
          macro_f1=round(met["all"]["macro_f1"], 4))


if __name__ == "__main__":
    main()
