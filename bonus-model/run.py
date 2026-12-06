"""Run the whole bonus pipeline, or single steps.

    python run.py                 all steps (scene, labels, alkis, train, finds)
    python run.py scene labels    only these steps
    python run.py train finds     e.g. after changing the model

Extra options go to the scripts themselves, e.g.
    python step1_scene.py --url <image URL from find_scenes>
"""
import subprocess
import sys
from pathlib import Path

STEPS = {
    "scene": "step1_scene.py",
    "labels": "step2_labels.py",
    "alkis": "step2b_alkis.py",
    "train": "step3_train.py",
    "finds": "step4_finds.py",
}

OPTIONAL = {"alkis"}   # official cadastre for scoring; the model works without it

here = Path(__file__).resolve().parent
todo = sys.argv[1:] or list(STEPS)
for name in todo:
    if name not in STEPS:
        sys.exit(f"Unknown step '{name}'. Steps: {', '.join(STEPS)}")
for name in todo:
    print(f"\n=== {name} ===", flush=True)
    r = subprocess.run([sys.executable, str(here / STEPS[name])], cwd=here)
    if r.returncode and name in OPTIONAL:
        print(f"Optional step '{name}' failed; carrying on without it.")
    elif r.returncode:
        sys.exit(f"Step '{name}' failed (exit code {r.returncode}).")
print("\nDone. Results are in bonus-model/output/.")
