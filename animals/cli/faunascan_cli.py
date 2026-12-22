"""FaunaScan CLI - identifikasi satwa dari terminal (platform Desktop Terminal).

Memakai model kustom kelompok (MobileNetV2 fine-tuned 36 spesies, kuantisasi INT8) yang sama
dengan Cloud API, aplikasi Android, dan web.

Contoh:
  python cli/faunascan_cli.py foto.jpg                  # offline, model di laptop
  python cli/faunascan_cli.py folder_foto/ --top 5      # semua foto dalam folder
  python cli/faunascan_cli.py foto.jpg --api http://localhost:8000   # lewat Cloud API
  python cli/faunascan_cli.py foto.jpg --json           # keluaran JSON
"""
from __future__ import annotations

import argparse
import json
import statistics
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "api"))

IMG_EXT = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}


def collect_images(paths: list[str]) -> list[Path]:
    files: list[Path] = []
    for p in map(Path, paths):
        if p.is_dir():
            files += sorted(f for f in p.rglob("*") if f.suffix.lower() in IMG_EXT)
        elif p.exists():
            files.append(p)
        else:
            print(f"[!] File tidak ditemukan: {p}", file=sys.stderr)
    return files


def bar(conf: float, width: int = 20) -> str:
    n = round(conf * width)
    return "#" * n + "." * (width - n)


def predict_local(clf, path: Path, top: int) -> dict:
    from PIL import Image
    t0 = time.perf_counter()
    with Image.open(path) as img:
        img.load()
        r = clf.predict(img, top_k=top)
    return {
        "file": str(path),
        "recognized": r["recognized"],
        "label": r["label"]["name"],
        "latin": r["label"].get("latin", "-"),
        "group": r["label"].get("group", "-"),
        "iucn": r["label"].get("iucn", "-"),
        "confidence": r["confidence"],
        "threshold": r["threshold"],
        "top": [{"label": t["label"]["name"], "latin": t["label"].get("latin", "-"), "confidence": t["confidence"]} for t in r["top"]],
        "inference_ms": r["inference_ms"],
        "total_ms": (time.perf_counter() - t0) * 1000,
    }


def predict_api(base: str, path: Path, top: int) -> dict:
    import requests
    t0 = time.perf_counter()
    with open(path, "rb") as f:
        resp = requests.post(f"{base.rstrip('/')}/api/predict", params={"model": "custom"},
                             files={"file": (path.name, f, "image/jpeg")}, timeout=60)
    resp.raise_for_status()
    d = resp.json()
    best = d["top3"][0] if d.get("top3") else {}
    return {
        "file": str(path),
        "recognized": d["recognized"],
        "label": d["label"] if d["recognized"] else best.get("label", "-"),
        "latin": d.get("latin", "-") if d["recognized"] else best.get("latin", "-"),
        "group": d.get("group", "-"),
        "iucn": d.get("iucn", "-"),
        "confidence": d["confidence"],
        "threshold": d.get("threshold"),
        "top": [{"label": t["label"], "latin": t.get("latin", "-"), "confidence": t["confidence"]} for t in d.get("top3", [])[:top]],
        "inference_ms": d.get("inference_ms"),
        "total_ms": (time.perf_counter() - t0) * 1000,
    }


def print_result(r: dict) -> None:
    status = "DIKENALI" if r["recognized"] else "BELUM DIKENALI"
    print(f"\n{r['file']}")
    if r["recognized"]:
        print(f"  [{status}] {r['label']} ({r['latin']}) - {r['group']}, IUCN: {r['iucn']}")
    else:
        print(f"  [{status}] keyakinan {r['confidence']*100:.1f}% < ambang {r['threshold']*100:.0f}%; dugaan terdekat: {r['label']}")
    for i, t in enumerate(r["top"], 1):
        print(f"   {i}. {t['label'][:30]:30s} {bar(t['confidence'])} {t['confidence']*100:5.1f}%")
    print(f"  Waktu: inferensi {r['inference_ms']:.1f} ms, total {r['total_ms']:.1f} ms")


def main() -> int:
    ap = argparse.ArgumentParser(description="FaunaScan CLI - identifikasi satwa dari foto (model kustom 36 spesies, INT8).")
    ap.add_argument("paths", nargs="+", help="file foto atau folder berisi foto")
    ap.add_argument("--api", help="URL Cloud API FaunaScan, mis. http://localhost:8000 (default: offline di laptop)")
    ap.add_argument("--top", type=int, default=3, help="jumlah prediksi teratas yang ditampilkan (default 3)")
    ap.add_argument("--json", action="store_true", help="tampilkan hasil dalam format JSON")
    args = ap.parse_args()

    files = collect_images(args.paths)
    if not files:
        print("Tidak ada foto yang bisa diproses.", file=sys.stderr)
        return 1

    clf = None
    if not args.api:
        from custom_model import CustomClassifier
        t0 = time.perf_counter()
        clf = CustomClassifier()
        load_ms = (time.perf_counter() - t0) * 1000
        if not args.json:
            print(f"FaunaScan CLI | model {clf.model_path.name} ({clf.size_mb} MB, {len(clf.labels)} spesies, "
                  f"ambang {clf.threshold}) | dimuat {load_ms:.0f} ms | mode offline")
    elif not args.json:
        print(f"FaunaScan CLI | mode Cloud API: {args.api}")

    results = []
    for f in files:
        try:
            r = predict_api(args.api, f, args.top) if args.api else predict_local(clf, f, args.top)
        except Exception as exc:  # satu foto rusak tidak menghentikan foto lain
            print(f"[!] Gagal memproses {f}: {exc}", file=sys.stderr)
            continue
        results.append(r)
        if not args.json:
            print_result(r)

    if args.json:
        print(json.dumps(results, ensure_ascii=False, indent=2))
    elif len(results) > 1:
        inf = [r["inference_ms"] for r in results if r["inference_ms"] is not None]
        print(f"\nRingkasan: {len(results)} foto, {sum(r['recognized'] for r in results)} dikenali, "
              f"inferensi rata-rata {statistics.mean(inf):.1f} ms")
    return 0


if __name__ == "__main__":
    sys.exit(main())
