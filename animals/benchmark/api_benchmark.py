"""Uji kinerja & konsistensi lintas platform FaunaScan.

1. Mengirim gambar uji ke Cloud API (jalur Web Dashboard) dan mengukur latensi round-trip.
2. Menjalankan model TFLite yang sama dengan yang dipasang di aplikasi Android pada gambar yang sama.

Contoh:
  uvicorn api.main:app --port 8000
  python benchmark/api_benchmark.py --url http://localhost:8000 --n 100
"""
import argparse
import json
import random
import statistics
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import requests
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "ml"))
from config import CLASS_NAMES, MODEL_DIR, RESULT_DIR, SPLIT_DIR  # noqa: E402

IMAGENET_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
IMAGENET_STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)


def tflite_runner():
    try:
        from ai_edge_litert.interpreter import Interpreter
    except ImportError:
        import tensorflow as tf
        Interpreter = tf.lite.Interpreter

    meta = json.loads((MODEL_DIR / "meta.json").read_text(encoding="utf-8"))
    model_name = meta.get("model_tflite", "faunascan_imagenet.tflite")
    it = Interpreter(model_path=str(MODEL_DIR / model_name), num_threads=2)
    it.allocate_tensors()
    in_det = it.get_input_details()[0]
    i, o = in_det["index"], it.get_output_details()[0]["index"]
    nchw = len(in_det["shape"]) == 4 and in_det["shape"][1] == 3
    use_imagenet = meta.get("preprocess", "raw255") == "imagenet"
    n_animal = int(meta.get("num_animal_classes", 36))

    def run(path):
        arr = np.asarray(Image.open(path).convert("RGB").resize((224, 224), Image.BILINEAR), np.float32)
        if use_imagenet:
            arr = (arr / 255.0 - IMAGENET_MEAN) / IMAGENET_STD
        if nchw:
            arr = np.transpose(arr, (2, 0, 1))
        it.set_tensor(i, arr[None, ...])
        it.invoke()
        out = it.get_tensor(o)[0][:n_animal]
        return int(out.argmax())
    return run


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://localhost:8000")
    ap.add_argument("--n", type=int, default=100)
    ap.add_argument("--concurrency", type=int, default=4)
    args = ap.parse_args()

    files = [(p, i) for i, c in enumerate(CLASS_NAMES)
             if (SPLIT_DIR / "test" / c).exists()
             for p in sorted((SPLIT_DIR / "test" / c).iterdir())]
    if not files:
        raise SystemExit("Belum ada data uji di data/split/test. Jalankan scripts/download_animals.py dan ml/prepare_data.py.")
    random.Random(0).shuffle(files)
    files = files[: args.n]

    def call(item):
        path, y = item
        t = time.perf_counter()
        with open(path, "rb") as f:
            r = requests.post(f"{args.url}/api/predict", files={"file": (path.name, f, "image/jpeg")}, timeout=30)
        rt = (time.perf_counter() - t) * 1000
        r.raise_for_status()
        d = r.json()
        top1 = int(np.argmax(d["probs"]))
        return path, y, top1, rt, d["inference_ms"], d["total_ms"], d["recognized"]

    print("Uji latensi sekuensial…")
    seq = [call(it) for it in files]
    print(f"Uji throughput paralel ({args.concurrency} klien)…")
    t0 = time.perf_counter()
    with ThreadPoolExecutor(args.concurrency) as ex:
        list(ex.map(call, files))
    wall = time.perf_counter() - t0

    print("Bandingkan dengan TFLite (model Android)…")
    run = tflite_runner()
    api_pred = [s[2] for s in seq]
    tfl_pred = [run(s[0]) for s in seq]
    y = [s[1] for s in seq]
    rts = [s[3] for s in seq]

    res = {
        "n": len(seq),
        "api_accuracy": round(float(np.mean(np.array(api_pred) == y)), 4),
        "tflite_accuracy": round(float(np.mean(np.array(tfl_pred) == y)), 4),
        "agreement_api_vs_tflite_pct": round(float(np.mean(np.array(api_pred) == tfl_pred)) * 100, 2),
        "api_rejected_pct": round(float(np.mean([not s[6] for s in seq])) * 100, 2),
        "roundtrip_mean_ms": round(statistics.mean(rts), 2),
        "roundtrip_p95_ms": round(float(np.percentile(rts, 95)), 2),
        "server_inference_mean_ms": round(statistics.mean(s[4] for s in seq), 2),
        "server_total_mean_ms": round(statistics.mean(s[5] for s in seq), 2),
        "throughput_req_per_s": round(len(files) / wall, 2),
        "concurrency": args.concurrency,
    }
    RESULT_DIR.mkdir(parents=True, exist_ok=True)
    (RESULT_DIR / "api_benchmark.json").write_text(json.dumps(res, indent=2))
    print(json.dumps(res, indent=2))


if __name__ == "__main__":
    main()
