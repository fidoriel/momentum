# U-Net version (needs an NVIDIA GPU)

The same task as `run_dop.py`, but with a real vision model: a **U-Net** segmentation network
with a ResNet-34 encoder pre-trained on ImageNet, trained on the 1 m orthophotos (red, green,
blue, near-infrared). It sees shapes and context (a roof next to its shadow, a road between
houses), which the pixel classifier in `dop3_train.py` cannot.

Testing is identical to the CPU version: five-fold spatial cross-validation on the 1 km tiles
(each tile predicted by a network that never saw its labels), thresholds for 90 % precision chosen
on tile groups 1-3 and checked on groups 4-5. Results go to `output_gpu/`.

## Setup

Needs an NVIDIA GPU (8 GB or more is comfortable), Python 3.11 to 3.13, about 25 GB of free disk
and an internet connection.

```
git clone https://github.com/fidoriel/momentum.git
cd momentum
git switch bonus
cd bonus-model
python -m venv .venv
.venv\Scripts\activate                   (macOS / Linux: source .venv/bin/activate)
```

Install PyTorch **with CUDA** using the command from https://pytorch.org/get-started/locally/
(choose Pip and a CUDA version; it looks like
`pip install torch --index-url https://download.pytorch.org/whl/cu128`). Check it:

```
python -c "import torch; print(torch.cuda.is_available(), torch.cuda.get_device_name(0))"
```

That must print `True` and the name of the card. Then:

```
pip install -r requirements_gpu.txt
python run_gpu.py
```

## Time

- Download of the orthophotos (18 GB) and labels: 15 to 40 minutes, depending on the connection.
  **Shortcut:** copy the folder `bonus-model/data_dop/` from a machine that already ran
  `run_dop.py` and start with `python run_gpu.py images train finds` (images only rebuilds the
  1 m mosaic from the cached tiles, nothing is downloaded).
- Training: 6 networks (5 for cross-validation, 1 final) of 4000 steps each, roughly 5 to 10
  minutes per network on a current gaming GPU.

Fewer steps for a quick test: `set BONUS_DOP_VARIANT=gpu` and then `python gpu3_train.py --steps 500`.
If memory runs out on the GPU: `python gpu3_train.py --batch 8`.

## Bringing the results back

Commit `output_gpu/` and `provenance.jsonl` to the `bonus` branch (the large `data_dop/` folder
is git-ignored), or send the `output_gpu/` folder back to the team.
