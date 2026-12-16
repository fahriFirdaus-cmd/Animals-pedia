"""Uji lapangan: mengevaluasi model pada foto satwa liar (iNaturalist / camera-trap) di luar data latih.

Contoh:
  python ml/evaluate_field.py --model models/faunascan_int8.tflite --tag v1
"""
import argparse
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from config import CLASS_NAMES, DATA_DIR, IMG_SIZE, LABELS_ID, MODEL_DIR, RESULT_DIR  # noqa: E402
from evaluate import make_runner  # noqa: E402

FIELD_DIR = DATA_DIR / "field_test"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default=str(MODEL_DIR / "faunascan_int8.tflite"))
    ap.add_argument("--meta", default=None, help="meta.json berisi ambang (default: di samping model)")
    ap.add_argument("--tag", default="current")
    args = ap.parse_args()
    model = Path(args.model)
    meta = Path(args.meta) if args.meta else model.parent / "meta.json"
    thr = json.loads(meta.read_text(encoding="utf-8"))["threshold"] if meta.exists() else 0.45

    run = make_runner(model)
    ys, ps = [], []
    for i, cls in enumerate(CLASS_NAMES):
        d = FIELD_DIR / cls
        if not d.exists():
            continue
        for f in sorted(d.iterdir()):
            x = np.asarray(Image.open(f).convert("RGB").resize((IMG_SIZE, IMG_SIZE), Image.BILINEAR), np.float32)[None]
            ps.append(run(x)[0])
            ys.append(i)
    y, P = np.array(ys), np.array(ps)
    pred, conf = P.argmax(1), P.max(1)
    groups = np.array([LABELS_ID[k]["group"] for k in range(len(CLASS_NAMES))])
    acc_mask = conf >= thr
    res = {
        "model": model.name, "tag": args.tag, "threshold": thr, "n": int(len(y)),
        "top1_accuracy": round(float((pred == y).mean()), 4),
        "top3_accuracy": round(float(np.mean([y[i] in np.argsort(P[i])[-3:] for i in range(len(y))])), 4),
        "group_accuracy": round(float((groups[pred] == groups[y]).mean()), 4),
        "coverage": round(float(acc_mask.mean()), 4),
        "accuracy_on_accepted": round(float((pred[acc_mask] == y[acc_mask]).mean()), 4) if acc_mask.any() else None,
        "mean_confidence": round(float(conf.mean()), 4),
    }
    RESULT_DIR.mkdir(parents=True, exist_ok=True)
    (RESULT_DIR / f"field_{args.tag}.json").write_text(json.dumps(res, indent=2), encoding="utf-8")
    print(json.dumps(res, indent=2))


if __name__ == "__main__":
    main()
