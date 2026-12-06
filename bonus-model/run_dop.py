"""Run the orthophoto (DOP) pipeline, or single steps.

    python run_dop.py                    all steps
    python run_dop.py train finds        e.g. after changing the model
"""
import subprocess
import sys
from pathlib import Path

STEPS = {
    "images": "dop1_images.py",
    "labels": "dop2_labels.py",
    "train": "dop3_train.py",
    "finds": "dop4_finds.py",
}

here = Path(__file__).resolve().parent
todo = sys.argv[1:] or list(STEPS)
for name in todo:
    if name not in STEPS:
        sys.exit(f"Unknown step '{name}'. Steps: {', '.join(STEPS)}")
for name in todo:
    print(f"\n=== {name} ===", flush=True)
    r = subprocess.run([sys.executable, str(here / STEPS[name])], cwd=here)
    if r.returncode:
        sys.exit(f"Step '{name}' failed (exit code {r.returncode}).")
print("\nDone. Results are in bonus-model/output_dop/.")
