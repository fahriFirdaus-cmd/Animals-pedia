"""Mengunduh model AI FaunaScan (BioCLIP-2 INT8 ONNX & MobileNetV2 ONNX/TFLite) secara langsung
tanpa perlu menyimpannya di Git/GitHub (menghindari batas file 100 MB GitHub).

Pemakaian:
  python animals/scripts/download_models.py
"""
from pathlib import Path
import urllib.request

ROOT = Path(__file__).resolve().parent.parent
MODEL_DIR = ROOT / "models"
ANDROID_ASSETS = ROOT / "android" / "app" / "src" / "main" / "assets"

FILES = [
    (
        MODEL_DIR / "bioclip2_model_int8.onnx",
        "https://huggingface.co/mahan-ym/bioclip-2-quantized/resolve/main/onnx/bioclip2_model_int8.onnx",
    ),
    (
        MODEL_DIR / "faunascan_imagenet_fp32.onnx",
        "https://huggingface.co/onnxmodelzoo/mobilenetv2-12/resolve/main/mobilenetv2-12.onnx",
    ),
    (
        MODEL_DIR / "faunascan_imagenet_int8.onnx",
        "https://github.com/onnx/models/raw/main/validated/vision/classification/mobilenet/model/mobilenetv2-12-int8.onnx",
    ),
    (
        MODEL_DIR / "faunascan_imagenet.tflite",
        "https://storage.googleapis.com/tfweb/litertjs_demo_models/mobilenetv2/torchvision_mobilenet_v2.tflite",
    ),
]


def main():
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    for dest, url in FILES:
        if dest.exists() and dest.stat().st_size > 100_000:
            print(f"[OK] {dest.name} sudah ada ({dest.stat().st_size / 1e6:.2f} MB)")
            continue
        print(f"[UNDUH] {dest.name} dari {url} ...")
        urllib.request.urlretrieve(url, dest)
        print(f"  -> tersimpan ({dest.stat().st_size / 1e6:.2f} MB)")

    tflite_src = MODEL_DIR / "faunascan_imagenet.tflite"
    if tflite_src.exists() and ANDROID_ASSETS.exists():
        (ANDROID_ASSETS / "faunascan_imagenet.tflite").write_bytes(tflite_src.read_bytes())
        print("[OK] Disalin ke android/app/src/main/assets/faunascan_imagenet.tflite")


if __name__ == "__main__":
    main()
