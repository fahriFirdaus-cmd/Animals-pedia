"""Membagi dataset hewan kustom (36 spesies, 6 kelompok) menjadi train/val/test secara stratified.

Sumber data:
  1. scripts/download_animals.py (unduhan otomatis berlisensi terbuka dari iNaturalist API), atau
  2. Kaggle "Animal Image Dataset (90 Different Animals)" / iNaturalist / Snapshot Serengeti.

Contoh:
  python ml/prepare_data.py --src data/animals_raw --max-per-class 200
"""
import argparse
import json
import random
import shutil
from pathlib import Path

from config import CLASS_NAMES, SEED, SPLIT_DIR


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True, help="Folder berisi subfolder per spesies sesuai CLASS_NAMES")
    ap.add_argument("--max-per-class", type=int, default=200)
    ap.add_argument("--val", type=float, default=0.15)
    ap.add_argument("--test", type=float, default=0.15)
    args = ap.parse_args()

    src = Path(args.src)
    rng = random.Random(SEED)
    if SPLIT_DIR.exists():
        shutil.rmtree(SPLIT_DIR)

    summary = {}
    for cls in CLASS_NAMES:
        cls_dir = src / cls
        if not cls_dir.exists():
            print(f"[PERINGATAN] Folder tidak ditemukan, dilewati: {cls_dir}")
            continue
        files = sorted(
            p for p in cls_dir.iterdir()
            if p.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"}
        )
        rng.shuffle(files)
        files = files[: args.max_per_class]
        n = len(files)
        n_test = round(n * args.test)
        n_val = round(n * args.val)
        parts = {
            "test": files[:n_test],
            "val": files[n_test:n_test + n_val],
            "train": files[n_test + n_val:],
        }
        summary[cls] = {k: len(v) for k, v in parts.items()}
        for split, items in parts.items():
            out = SPLIT_DIR / split / cls
            out.mkdir(parents=True, exist_ok=True)
            for f in items:
                shutil.copy2(f, out / f.name)

    SPLIT_DIR.mkdir(parents=True, exist_ok=True)
    (SPLIT_DIR / "summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    tot = {s: sum(v[s] for v in summary.values()) for s in ("train", "val", "test")}
    print(json.dumps(summary, indent=2))
    print("TOTAL:", tot)


if __name__ == "__main__":
    main()
