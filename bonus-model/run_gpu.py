"""Run the U-Net (GPU) version of the orthophoto pipeline, or single steps.

    python run_gpu.py                  all steps
    python run_gpu.py train finds      e.g. when data_dop/ was copied from another machine

Images and labels are shared with the CPU version (data_dop/); the U-Net writes its own
prediction and results (output_gpu/). See GPU.md for setup.
"""
import os
import subprocess
import sys
from pathlib import Path

STEPS = {
    "images": "dop1_images.py",
    "labels": "dop2_labels.py",
    "train": "gpu3_train.py",
    "finds": "dop4_finds.py",
}

here = Path(__file__).resolve().parent
env = dict(os.environ, BONUS_DOP_VARIANT="gpu")
todo = sys.argv[1:] or list(STEPS)
for name in todo:
    if name not in STEPS:
        sys.exit(f"Unknown step '{name}'. Steps: {', '.join(STEPS)}")
for name in todo:
    print(f"\n=== {name} ===", flush=True)
    r = subprocess.run([sys.executable, str(here / STEPS[name])], cwd=here, env=env)
    if r.returncode:
        sys.exit(f"Step '{name}' failed (exit code {r.returncode}).")
print("\nDone. Results are in bonus-model/output_gpu/.")
