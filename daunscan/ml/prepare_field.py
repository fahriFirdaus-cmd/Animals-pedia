"""Menambahkan foto lapangan satwa liar (iNaturalist / Snapshot Serengeti / camera-trap) ke dataset FaunaScan.

Foto lapangan disiapkan dengan pemisahan deduplikasi average-hash agar evaluasi lapangan
tidak bocor ke data latih.

Contoh:
  python ml/prepare_field.py --src data/animals_field
"""
import argparse
import json
import random
import shutil
from pathlib import Path

from PIL import Image

from config import CLASS_NAMES, DATA_DIR, SEED, SPLIT_DIR

FIELD_DIR = DATA_DIR / "field_test"


def ahash(img):
    """Average-hash 16x16 untuk mendeteksi gambar duplikat/hampir sama."""
    import numpy as np
    a = np.asarray(img.convert("L").resize((16, 16)), dtype=np.float32)
    return (a > a.mean()).tobytes()


def save_small(src, dst):
    try:
        img = Image.open(src).convert("RGB").resize((256, 256), Image.BILINEAR)
    except Exception:
        return False
    dst.parent.mkdir(parents=True, exist_ok=True)
    img.save(dst.with_suffix(".jpg"), quality=92)
    return img


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True, help="Folder berisi subfolder train/<spesies> dan test/<spesies>")
    ap.add_argument("--val", type=float, default=0.15)
    args = ap.parse_args()
    rng = random.Random(SEED)
    src = Path(args.src)
    if FIELD_DIR.exists():
        shutil.rmtree(FIELD_DIR)

    stats = {"train": 0, "val": 0, "field_test": 0, "skipped": 0, "field_duplicates_removed": 0}
    seen = set()
    for cls in CLASS_NAMES:
        tr_dir = src / "train" / cls
        files = sorted(p for p in tr_dir.glob("*") if p.is_file()) if tr_dir.exists() else []
        rng.shuffle(files)
        n_val = round(len(files) * args.val)
        for i, f in enumerate(files):
            split = "val" if i < n_val else "train"
            img = save_small(f, SPLIT_DIR / split / cls / f"field_{i:04d}")
            if img:
                seen.add(ahash(img))
            stats[split if img else "skipped"] += 1

    for cls in CLASS_NAMES:
        test_dir = src / "test" / cls
        for i, f in enumerate(sorted(test_dir.glob("*")) if test_dir.exists() else []):
            dst = FIELD_DIR / cls / f"field_{i:04d}"
            img = save_small(f, dst)
            if not img:
                stats["skipped"] += 1
            elif ahash(img) in seen:
                dst.with_suffix(".jpg").unlink()
                stats["field_duplicates_removed"] += 1
            else:
                stats["field_test"] += 1

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    (DATA_DIR / "field_summary.json").write_text(json.dumps(stats, indent=2), encoding="utf-8")
    print(stats)


if __name__ == "__main__":
    main()

