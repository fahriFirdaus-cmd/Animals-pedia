"""Evaluasi model & sistem untuk semua varian model FaunaScan.

Metrik model : akurasi, precision, recall, F1 (macro), confusion matrix, laporan per kelas.
Metrik sistem: ukuran file, latensi inferensi per gambar (rata-rata & p95, batch=1), RAM (RSS).
Konsistensi  : kesesuaian prediksi top-1 dengan model referensi (Keras FP32).

Contoh: python ml/evaluate.py
"""
import argparse
import json
import os
import subprocess
import sys
import time

import numpy as np

from config import CLASS_NAMES, FIG_DIR, IMG_SIZE, LABELS_ID, MODEL_DIR, RESULT_DIR, SPLIT_DIR

CACHE = RESULT_DIR / "test_cache.npz"
VARIANTS = {
    "Keras FP32 (referensi)": "faunascan.keras",
    "TFLite FP32": "faunascan_fp32.tflite",
    "TFLite FP16": "faunascan_fp16.tflite",
    "TFLite INT8": "faunascan_int8.tflite",
    "ONNX FP32": "faunascan_fp32.onnx",
    "ONNX INT8": "faunascan_int8.onnx",
}
THREADS = 2


def build_cache():
    from PIL import Image
    xs, ys = [], []
    for i, cls in enumerate(CLASS_NAMES):
        d = SPLIT_DIR / "test" / cls
        if not d.exists():
            continue
        for f in sorted(d.iterdir()):
            img = Image.open(f).convert("RGB").resize((IMG_SIZE, IMG_SIZE), Image.BILINEAR)
            xs.append(np.asarray(img, dtype=np.uint8))
            ys.append(i)
    RESULT_DIR.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(CACHE, x=np.stack(xs), y=np.array(ys))


def rss_mb():
    import psutil
    return psutil.Process().memory_info().rss / 1e6


def make_runner(path):
    """Mengembalikan fungsi predict(batch_float32[1,H,W,3]) -> probs[1,C]."""
    if path.suffix == ".keras":
        import tensorflow as tf
        tf.config.threading.set_intra_op_parallelism_threads(THREADS)
        model = tf.keras.models.load_model(path)
        fn = tf.function(lambda x: model(x, training=False))
        return lambda x: fn(x).numpy()
    if path.suffix == ".tflite":
        try:
            from ai_edge_litert.interpreter import Interpreter
        except ImportError:
            import tensorflow as tf
            Interpreter = tf.lite.Interpreter
        it = Interpreter(model_path=str(path), num_threads=THREADS)
        it.allocate_tensors()
        inp, out = it.get_input_details()[0]["index"], it.get_output_details()[0]["index"]

        def run(x):
            it.set_tensor(inp, x)
            it.invoke()
            return it.get_tensor(out).copy()
        return run
    if path.suffix == ".onnx":
        import onnxruntime as ort
        so = ort.SessionOptions()
        so.intra_op_num_threads = THREADS
        sess = ort.InferenceSession(str(path), so, providers=["CPUExecutionProvider"])
        name = sess.get_inputs()[0].name
        return lambda x: sess.run(None, {name: x})[0]
    raise ValueError(path)


def run_single(fname):
    data = np.load(CACHE)
    x = data["x"]
    base = rss_mb()
    t0 = time.perf_counter()
    run = make_runner(MODEL_DIR / fname)
    load_ms = (time.perf_counter() - t0) * 1000
    for _ in range(5):
        run(x[:1].astype(np.float32))
    probs, lat = [], []
    for i in range(len(x)):
        xi = x[i:i + 1].astype(np.float32)
        t = time.perf_counter()
        p = run(xi)
        lat.append((time.perf_counter() - t) * 1000)
        probs.append(p[0])
    print(json.dumps({
        "probs": np.array(probs).tolist(), "lat_ms": lat, "load_ms": load_ms,
        "ram_mb": rss_mb() - base,
    }))


def plot_cm(cm, title, path):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    short = [f"{l['group']}: {l['name']}" for l in LABELS_ID]
    n = len(short)
    fig, ax = plt.subplots(figsize=(13, 11.5))
    im = ax.imshow(cm, cmap="Blues")
    ax.set_xticks(range(n), short, rotation=90, fontsize=7)
    ax.set_yticks(range(n), short, fontsize=7)
    for i in range(n):
        for j in range(n):
            if cm[i, j]:
                ax.text(j, i, cm[i, j], ha="center", va="center", fontsize=6,
                        color="white" if cm[i, j] > cm.max() / 2 else ("black" if i == j else "#c62828"))
    ax.set_xlabel("Prediksi")
    ax.set_ylabel("Label sebenarnya")
    ax.set_title(title)
    fig.colorbar(im, fraction=0.046)
    fig.tight_layout()
    fig.savefig(path, dpi=150)
    plt.close(fig)


def ood_images():
    """Citra non-hewan dari scikit-image untuk uji penolakan out-of-domain."""
    import skimage.data as sd
    from PIL import Image
    names = ["astronaut", "coffee", "rocket", "camera", "hubble_deep_field",
             "immunohistochemistry", "retina", "colorwheel", "page", "brick", "grass", "gravel"]
    out = []
    for n in names:
        im = getattr(sd, n)()
        img = Image.fromarray(im).convert("RGB").resize((IMG_SIZE, IMG_SIZE), Image.BILINEAR)
        out.append((n, np.asarray(img, np.float32)[None]))
    return out


def calibrate_threshold(allprobs, y, keep=0.95):
    """Kalibrasi ambang keyakinan agar ~95% prediksi benar validasi diterima dan objek non-hewan ditolak."""
    from config import DEFAULT_THRESHOLD
    key = "faunascan_int8.tflite"
    probs = allprobs.get(key)
    if probs is None:
        return
    from PIL import Image
    run = make_runner(MODEL_DIR / key)
    vconf, vcorrect = [], []
    for i, cls in enumerate(CLASS_NAMES):
        d = SPLIT_DIR / "val" / cls
        if not d.exists():
            continue
        for f in sorted(d.iterdir()):
            x = np.asarray(Image.open(f).convert("RGB").resize((IMG_SIZE, IMG_SIZE), Image.BILINEAR), np.float32)[None]
            p = run(x)[0]
            vconf.append(p.max())
            vcorrect.append(p.argmax() == i)
    vconf, vcorrect = np.array(vconf), np.array(vcorrect)
    thr = float(np.quantile(vconf[vcorrect], 1 - keep)) if vcorrect.any() else DEFAULT_THRESHOLD
    conf, pred = probs.max(1), probs.argmax(1)
    correct = pred == y
    thr = round(thr, 3)
    acc_mask = conf >= thr
    ood = []
    for n, x in ood_images():
        p = run(x)[0]
        ood.append({"image": n, "pred": LABELS_ID[int(p.argmax())]["name"], "conf": round(float(p.max()), 4),
                    "rejected": bool(p.max() < thr)})
    info = {
        "threshold": thr,
        "test_coverage_pct": round(acc_mask.mean() * 100, 2),
        "accuracy_on_accepted": round(float((pred[acc_mask] == y[acc_mask]).mean()), 4),
        "wrong_rejected_pct": round(float((~acc_mask & ~correct).sum() / max((~correct).sum(), 1)) * 100, 2),
        "correct_rejected_pct": round(float((~acc_mask & correct).sum() / max(correct.sum(), 1)) * 100, 2),
        "ood_rejected": f"{sum(o['rejected'] for o in ood)}/{len(ood)}",
        "ood_detail": ood,
    }
    meta = json.loads((MODEL_DIR / "meta.json").read_text(encoding="utf-8")) if (MODEL_DIR / "meta.json").exists() else {}
    meta["threshold"] = thr
    meta["img_size"] = IMG_SIZE
    (MODEL_DIR / "meta.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
    (RESULT_DIR / "threshold.json").write_text(json.dumps(info, indent=2, ensure_ascii=False), encoding="utf-8")
    print("\nKalibrasi penolakan:", json.dumps({k: v for k, v in info.items() if k != "ood_detail"}))


def main():
    from sklearn.metrics import (accuracy_score, classification_report, confusion_matrix,
                                 precision_recall_fscore_support)
    FIG_DIR.mkdir(parents=True, exist_ok=True)
    RESULT_DIR.mkdir(parents=True, exist_ok=True)
    if not CACHE.exists():
        build_cache()
    y = np.load(CACHE)["y"]
    results, ref, allprobs = {}, None, {}
    for name, fname in VARIANTS.items():
        if not (MODEL_DIR / fname).exists():
            print("lewati (tidak ada):", fname)
            continue
        print("Evaluasi", name, "...", flush=True)
        out = subprocess.run([sys.executable, __file__, "--single", fname], capture_output=True,
                             text=True, env={**os.environ, "TF_CPP_MIN_LOG_LEVEL": "3"})
        r = json.loads(out.stdout.strip().splitlines()[-1])
        probs = np.array(r["probs"])
        pred = probs.argmax(1)
        if ref is None:
            ref = (probs, pred)
        p, rc, f1, _ = precision_recall_fscore_support(y, pred, average="macro", zero_division=0)
        lat = np.array(r["lat_ms"])
        results[name] = {
            "file": fname, "size_mb": round((MODEL_DIR / fname).stat().st_size / 1e6, 2),
            "accuracy": round(accuracy_score(y, pred), 4), "precision": round(p, 4),
            "recall": round(rc, 4), "f1": round(f1, 4),
            "lat_mean_ms": round(lat.mean(), 2), "lat_p95_ms": round(np.percentile(lat, 95), 2),
            "load_ms": round(r["load_ms"], 1), "ram_mb": round(r["ram_mb"], 1),
            "agree_ref_pct": round((pred == ref[1]).mean() * 100, 2),
            "max_prob_diff": round(float(np.abs(probs - ref[0]).max()), 4),
        }
        tag = fname.replace(".", "_")
        cm = confusion_matrix(y, pred, labels=range(len(CLASS_NAMES)))
        np.savetxt(RESULT_DIR / f"cm_{tag}.csv", cm, fmt="%d", delimiter=",")
        (RESULT_DIR / f"report_{tag}.txt").write_text(classification_report(
            y, pred, target_names=[l["name"] for l in LABELS_ID], digits=4, zero_division=0), encoding="utf-8")
        if fname in ("faunascan.keras", "faunascan_int8.tflite"):
            plot_cm(cm, f"Confusion Matrix – {name}", FIG_DIR / f"cm_{tag}.png")
        print(json.dumps(results[name]))
        allprobs[fname] = probs

    (RESULT_DIR / "evaluation.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
    calibrate_threshold(allprobs, y)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--single")
    a = ap.parse_args()
    run_single(a.single) if a.single else main()
