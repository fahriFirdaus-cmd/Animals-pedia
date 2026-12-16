"""Optimasi & kompresi model FaunaScan: TFLite (FP32, FP16, INT8) dan ONNX (FP32, INT8).

Menghasilkan model kustom FaunaScan sekaligus memperbarui models/labels.json & models/meta.json
ke mode 'custom_faunascan' (NHWC, 0..255).

Contoh:  python ml/convert.py
"""
import json
import shutil

import numpy as np
import tensorflow as tf
from tensorflow import keras

from config import CLASS_NAMES, IMG_SIZE, LABELS_ID, MODEL_DIR, SPLIT_DIR


def representative_images(n=200):
    ds = keras.utils.image_dataset_from_directory(
        SPLIT_DIR / "train", class_names=CLASS_NAMES, image_size=(IMG_SIZE, IMG_SIZE),
        batch_size=1, shuffle=True, seed=7)
    return [x.numpy().astype(np.float32) for x, _ in ds.take(n)]


def main():
    model = keras.models.load_model(MODEL_DIR / "faunascan.keras")
    calib = representative_images()

    sm_dir = MODEL_DIR / "saved_model"
    if sm_dir.exists():
        shutil.rmtree(sm_dir)
    model.export(str(sm_dir))

    def make_converter():
        return tf.lite.TFLiteConverter.from_saved_model(str(sm_dir))

    conv = make_converter()
    (MODEL_DIR / "faunascan_fp32.tflite").write_bytes(conv.convert())

    conv = make_converter()
    conv.optimizations = [tf.lite.Optimize.DEFAULT]
    conv.target_spec.supported_types = [tf.float16]
    (MODEL_DIR / "faunascan_fp16.tflite").write_bytes(conv.convert())

    conv = make_converter()
    conv.optimizations = [tf.lite.Optimize.DEFAULT]
    conv.representative_dataset = lambda: ([x] for x in calib)
    conv.target_spec.supported_ops = [tf.lite.OpsSet.TFLITE_BUILTINS_INT8]
    (MODEL_DIR / "faunascan_int8.tflite").write_bytes(conv.convert())

    import tf2onnx
    spec = (tf.TensorSpec((None, IMG_SIZE, IMG_SIZE, 3), tf.float32, name="image"),)

    @tf.function(input_signature=spec)
    def serve(image):
        return {"probs": model(image, training=False)}

    tf2onnx.convert.from_function(serve, input_signature=spec, opset=17,
                                  output_path=str(MODEL_DIR / "faunascan_fp32.onnx"))

    from onnxruntime.quantization import (CalibrationDataReader, QuantFormat,
                                          QuantType, quantize_static)
    from onnxruntime.quantization.shape_inference import quant_pre_process

    class Reader(CalibrationDataReader):
        def __init__(self, data):
            self.it = iter({"image": x} for x in data[:100])

        def get_next(self):
            return next(self.it, None)

    pre = MODEL_DIR / "_pre.onnx"
    quant_pre_process(str(MODEL_DIR / "faunascan_fp32.onnx"), str(pre))
    quantize_static(str(pre), str(MODEL_DIR / "faunascan_int8.onnx"), Reader(calib),
                    quant_format=QuantFormat.QDQ, activation_type=QuantType.QUInt8,
                    weight_type=QuantType.QInt8, per_channel=True)
    pre.unlink()

    labels = [{"index": i, **LABELS_ID[i]} for i in range(len(CLASS_NAMES))]
    (MODEL_DIR / "labels.json").write_text(json.dumps(labels, indent=2, ensure_ascii=False), encoding="utf-8")
    meta = {
        "app": "FaunaScan",
        "mode": "custom_faunascan",
        "model_onnx": "faunascan_int8.onnx",
        "model_tflite": "faunascan_int8.tflite",
        "input_layout": "NHWC",
        "preprocess": "raw255",
        "num_total_outputs": len(labels),
        "num_animal_classes": len(labels),
        "animal_max_index": len(labels) - 1,
        "threshold": 0.45,
        "img_size": IMG_SIZE,
    }
    (MODEL_DIR / "meta.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")

    for f in sorted(MODEL_DIR.glob("faunascan*")):
        if f.is_file():
            print(f"{f.name:30s} {f.stat().st_size/1e6:7.2f} MB")


if __name__ == "__main__":
    main()
