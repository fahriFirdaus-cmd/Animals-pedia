"""Model kustom FaunaScan: MobileNetV2 fine-tuned 36 spesies, kuantisasi INT8 (ONNX).

Dipakai bersama oleh Cloud API (api/main.py) dan aplikasi terminal (cli/faunascan_cli.py),
sehingga praproses dan ambang keyakinannya identik di kedua platform. Praproses yang sama
juga dipakai aplikasi Android (TFLite) dan web (onnxruntime-web):
foto -> RGB -> resize 224x224 (bilinear) -> float32 piksel 0..255, format NHWC.
"""
from __future__ import annotations

import json
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image

CUSTOM_DIR = Path(__file__).resolve().parent.parent / "models" / "custom"


class CustomClassifier:
    def __init__(self, model_dir: Path = CUSTOM_DIR, threads: int = 2):
        self.model_dir = Path(model_dir)
        self.meta = json.loads((self.model_dir / "meta.json").read_text(encoding="utf-8"))
        self.labels = json.loads((self.model_dir / "labels.json").read_text(encoding="utf-8"))
        self.model_path = self.model_dir / self.meta.get("model_onnx", "faunascan_int8.onnx")
        self.img_size = int(self.meta.get("img_size", 224))
        self.threshold = float(self.meta.get("threshold", 0.5))
        so = ort.SessionOptions()
        so.intra_op_num_threads = threads
        self.sess = ort.InferenceSession(str(self.model_path), so, providers=["CPUExecutionProvider"])
        self.input_name = self.sess.get_inputs()[0].name
        self.sess.run(None, {self.input_name: np.zeros((1, self.img_size, self.img_size, 3), np.float32)})

    @property
    def size_mb(self) -> float:
        return round(self.model_path.stat().st_size / 1e6, 2)

    def preprocess(self, img: Image.Image) -> np.ndarray:
        arr = np.asarray(img.convert("RGB").resize((self.img_size, self.img_size), Image.BILINEAR), dtype=np.float32)
        return arr[None, ...]

    def predict(self, img: Image.Image, top_k: int = 3) -> dict:
        t0 = time.perf_counter()
        x = self.preprocess(img)
        t1 = time.perf_counter()
        probs = self.sess.run(None, {self.input_name: x})[0][0].astype(np.float64)
        t2 = time.perf_counter()
        # Keluaran softmax INT8 terkuantisasi: jumlahnya bisa sedikit meleset dari 1. Normalisasi saja;
        # softmax hanya untuk keluaran berupa logit (ada nilai < 0 atau > 1).
        if probs.min() >= 0 and probs.max() <= 1.0001 and probs.sum() > 0:
            probs = probs / probs.sum()
        else:
            e = np.exp(probs - probs.max())
            probs = e / e.sum()
        order = np.argsort(probs)[::-1]
        best = int(order[0])
        conf = float(probs[best])
        return {
            "index": best,
            "label": self.labels[best],
            "confidence": conf,
            "recognized": conf >= self.threshold,
            "threshold": self.threshold,
            "top": [{"index": int(i), "label": self.labels[int(i)], "confidence": float(probs[int(i)])} for i in order[:top_k]],
            "probs": probs,
            "preprocess_ms": (t1 - t0) * 1000,
            "inference_ms": (t2 - t1) * 1000,
        }
