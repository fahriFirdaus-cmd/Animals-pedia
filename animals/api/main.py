"""FaunaScan Cloud API – FastAPI + model kustom FaunaScan (MobileNetV2 fine-tuned 36 spesies, INT8)
+ MobileNetV2 ImageNet 398 kelas + BioCLIP-2 opsional + DeepSearch + Verifikasi Visual.

Menjalankan:
  python -m uvicorn api.main:app --app-dir animals --host 0.0.0.0 --port 8000

POST /api/predict?model=custom   -> model hasil training kelompok (bawaan bila tersedia)
POST /api/predict?model=imagenet -> MobileNetV2 ImageNet 398 kelas hewan
"""
import io
import json
import os
import time
import uuid
from collections import deque
from pathlib import Path

import numpy as np
import onnxruntime as ort
from fastapi import FastAPI, File, HTTPException, Query, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel

try:
    from api.search_service import (
        build_auto_search,
        build_reference_links,
        deepsearch_external_animals,
        fetch_taxon_photo,
        search_journals,
        search_local_catalog,
    )
except ImportError:
    from search_service import (
        build_auto_search,
        build_reference_links,
        deepsearch_external_animals,
        fetch_taxon_photo,
        search_journals,
        search_local_catalog,
    )

ROOT = Path(__file__).resolve().parent.parent
MODEL_DIR = ROOT / "models"
META_PATH = MODEL_DIR / "meta.json"
META = json.loads(META_PATH.read_text(encoding="utf-8")) if META_PATH.exists() else {}

IMG_SIZE = int(META.get("img_size", 224))
LABELS = json.loads((MODEL_DIR / "labels.json").read_text(encoding="utf-8"))
EXT_PATH = MODEL_DIR / "extended_fauna.json"
EXTENDED = json.loads(EXT_PATH.read_text(encoding="utf-8")) if EXT_PATH.exists() else []

# Pari listrik (5) tidak berbisa: ia melumpuhkan mangsa dengan kejutan listrik -> kategori sendiri.
ELECTRIC_INDICES = {5}
VENOMOUS_INDICES = {6, 45, 48, 63, 64, 65, 66, 67, 68, 71, 75, 79, 103, 107, 396}
POISONOUS_INDICES = {25, 27, 115, 397}
PREDATOR_INDICES = {2, 3, 4, 49, 50, 288, 290, 291, 292, 294, 296, 344, 385, 386}
VECTOR_INDICES = {78}
VENOMOUS_EXT_IDS = {"pest_vespa_mandarinia", "pest_solenopsis_invicta", "fauna_hapalochlaena"}
VECTOR_EXT_IDS = {"pest_aedes_aegypti", "pest_anopheles", "pest_desmodus_rotundus", "pest_rattus_norvegicus", "pest_lissachatina_fulica"}
PREDATOR_EXT_IDS = {"fauna_casuarius_casuarius"}


def _enrich_entry(entry: dict) -> dict:
    item = {
        **entry,
        "is_pest": entry.get("is_pest", False),
        "pest_type": entry.get("pest_type", "-"),
        "countries": entry.get("countries", []),
        "is_dangerous": entry.get("is_dangerous", False),
        "is_venomous": entry.get("is_venomous", False),
        "danger_level": entry.get("danger_level", "Aman / Umum"),
        "danger_detail": entry.get("danger_detail", "-"),
    }
    if item["is_dangerous"]:
        return item
    idx = item.get("index")
    fid = item.get("id", "")
    if idx in ELECTRIC_INDICES:
        item.update({"is_dangerous": True, "is_venomous": False, "danger_level": "Kejutan Listrik (Electric)", "danger_detail": item.get("advice", "-")})
    elif idx in VENOMOUS_INDICES or fid in VENOMOUS_EXT_IDS:
        item.update({"is_dangerous": True, "is_venomous": True, "danger_level": "Berbisa (Venomous)", "danger_detail": item.get("advice", "-")})
    elif idx in POISONOUS_INDICES:
        item.update({"is_dangerous": True, "is_venomous": False, "danger_level": "Beracun (Poisonous)", "danger_detail": item.get("advice", "-")})
    elif idx in PREDATOR_INDICES or fid in PREDATOR_EXT_IDS:
        item.update({"is_dangerous": True, "is_venomous": False, "danger_level": "Predator / Agresif Berbahaya", "danger_detail": item.get("advice", "-")})
    elif idx in VECTOR_INDICES or fid in VECTOR_EXT_IDS:
        item.update({"is_dangerous": True, "is_venomous": False, "danger_level": "Vektor Penyakit Mematikan", "danger_detail": item.get("advice", "-")})
    return item


ENCYCLOPEDIA = [_enrich_entry(l) for l in (LABELS + EXTENDED)]

ANIMAL_COUNT = len(LABELS)
GROUPS = sorted({l.get("group", l.get("crop", "Lainnya")) for l in ENCYCLOPEDIA})
GROUP_COUNTS = {}
for l in ENCYCLOPEDIA:
    g = l.get("group", "Lainnya")
    GROUP_COUNTS[g] = GROUP_COUNTS.get(g, 0) + 1
PEST_COUNT = sum(1 for l in ENCYCLOPEDIA if l.get("is_pest"))
VENOMOUS_COUNT = sum(1 for l in ENCYCLOPEDIA if l.get("is_venomous"))
DANGEROUS_COUNT = sum(1 for l in ENCYCLOPEDIA if l.get("is_dangerous"))

so = ort.SessionOptions()
so.intra_op_num_threads = int(os.getenv("ORT_THREADS", "4"))

# --- Mesin 1 (Utama): BioCLIP-2 ViT-L/14 INT8 (TreeOfLife-200M) ---
BIOCLIP_PATH = MODEL_DIR / "bioclip2_model_int8.onnx"
BIOCLIP_EMB_PATH = MODEL_DIR / "bioclip2_fauna.npz"
USE_BIOCLIP = BIOCLIP_PATH.exists() and BIOCLIP_EMB_PATH.exists()

bioclip_sess = None
BIO_EMB = None
BIO_ENC_IDX = None
BIO_IS_ANIMAL = None
if USE_BIOCLIP:
    bioclip_sess = ort.InferenceSession(str(BIOCLIP_PATH), so, providers=["CPUExecutionProvider"])
    npz = np.load(BIOCLIP_EMB_PATH)
    raw_emb = npz["emb"]
    raw_enc = npz["enc_idx"]
    raw_animal = npz["is_animal"]
    # Deduplikasi vektor identik (mis. 118 ras anjing / 5 ras kucing berbagi 1 spesies)
    # agar probabilitas softmax tidak terpecah 1/118 atau 1/5.
    keep_rows = []
    seen_sigs = set()
    for idx_r in range(len(raw_emb)):
        sig = tuple(np.round(raw_emb[idx_r][:16], 4).tolist()) + (bool(raw_animal[idx_r]),)
        if sig in seen_sigs:
            continue
        seen_sigs.add(sig)
        keep_rows.append(idx_r)
    BIO_EMB = raw_emb[keep_rows]
    BIO_ENC_IDX = raw_enc[keep_rows]
    BIO_IS_ANIMAL = raw_animal[keep_rows]
    bioclip_sess.run(None, {bioclip_sess.get_inputs()[0].name: np.zeros((1, 3, 224, 224), np.float32)})

# --- Mesin 2 (Pendamping / Fallback): MobileNetV2 ImageNet ---
mn_path = Path(os.getenv("MODEL_PATH", MODEL_DIR / META.get("model_onnx", "faunascan_imagenet_fp32.onnx")))
if not mn_path.exists():
    for fb in ("faunascan_imagenet_int8.onnx", "faunascan_int8.onnx", "faunascan_fp32.onnx"):
        if (MODEL_DIR / fb).exists():
            mn_path = MODEL_DIR / fb
            break
mn_sess = ort.InferenceSession(str(mn_path), so, providers=["CPUExecutionProvider"])
MN_INPUT = mn_sess.get_inputs()[0].name
mn_sess.run(None, {MN_INPUT: np.zeros((1, 3, 224, 224), np.float32)})

# --- Model kustom kelompok: MobileNetV2 fine-tuned 36 spesies, kuantisasi INT8 (ONNX) ---
# Model yang sama dipakai aplikasi Android (TFLite INT8), web (onnxruntime-web), dan CLI terminal.
try:
    try:
        from api.custom_model import CustomClassifier
    except ImportError:
        from custom_model import CustomClassifier
    CUSTOM = CustomClassifier(threads=int(os.getenv("ORT_THREADS", "4")))
except Exception as exc:  # model kustom opsional; API tetap jalan dengan model bawaan
    print(f"[FaunaScan] Model kustom tidak dimuat: {exc}")
    CUSTOM = None
DEFAULT_MODEL = os.getenv("FAUNASCAN_MODEL", "custom" if CUSTOM else "imagenet").lower()


def _catalog_extra(latin: str) -> dict:
    """Ambil atribut bahaya/hama dari ensiklopedia bila spesies yang sama ada di sana."""
    lat = latin.lower()
    for e in ENCYCLOPEDIA:
        if e.get("latin", "").lower() == lat:
            return e
    return {}


def predict_custom(img: Image.Image) -> dict:
    r = CUSTOM.predict(img, top_k=3)
    scan_id = uuid.uuid4().hex[:12]
    top3 = [{
        "label": t["label"]["name"],
        "group": t["label"].get("group", "-"),
        "latin": t["label"].get("latin", "-"),
        "iucn": t["label"].get("iucn", "-"),
        "confidence": t["confidence"],
    } for t in r["top"]]
    best = r["label"]
    if r["recognized"]:
        extra = _catalog_extra(best.get("latin", ""))
        item = {**extra, **best}
        out = _format_recognized(item, r["confidence"], 1.0, top3, r["inference_ms"], scan_id)
    else:
        out = _format_unknown(r["confidence"], 1.0, top3, r["inference_ms"], scan_id,
                              best.get("group", "-"), r["confidence"])
        out["label"] = "Belum Dikenali"
        out["name_en"] = "Not recognized"
        out["fact"] = (f"Keyakinan model {r['confidence']*100:.1f}% di bawah ambang {r['threshold']*100:.0f}%. "
                       f"Dugaan terdekat: {best['name']} ({best.get('latin', '-')}).")
    out["threshold"] = r["threshold"]
    out["model"] = "custom"
    out["model_name"] = CUSTOM.model_path.name
    return out


# --- Memori Verifikasi Visual Pengguna (persisten di disk) ---
VERIFIED_EMB_PATH = MODEL_DIR / "verified_fauna.npz"
VERIFIED_META_PATH = MODEL_DIR / "verified_fauna.json"
VERIFIED_EMB: np.ndarray | None = None
VERIFIED_META: list[dict] = []


def _load_verified_memory():
    global VERIFIED_EMB, VERIFIED_META
    if VERIFIED_META_PATH.exists():
        VERIFIED_META = json.loads(VERIFIED_META_PATH.read_text(encoding="utf-8"))
    else:
        VERIFIED_META = []
    if VERIFIED_EMB_PATH.exists() and VERIFIED_META:
        VERIFIED_EMB = np.load(VERIFIED_EMB_PATH)["emb"]
    else:
        VERIFIED_EMB = None


_load_verified_memory()

ACTIVE_MODEL_NAME = BIOCLIP_PATH.name if USE_BIOCLIP else mn_path.name
ACTIVE_MODEL_SIZE_MB = round((BIOCLIP_PATH if USE_BIOCLIP else mn_path).stat().st_size / 1e6, 2)
THRESHOLD = float(os.getenv("THRESHOLD", 0.45 if USE_BIOCLIP else META.get("threshold", 0.25)))
MIN_COS = 0.675

CLIP_MEAN = np.array([0.48145466, 0.4578275, 0.40821073], dtype=np.float32)
CLIP_STD = np.array([0.26862954, 0.26130258, 0.27577711], dtype=np.float32)
IMAGENET_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
IMAGENET_STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)
SHARK_RAY_INDICES = {2, 3, 4, 5, 6}
DOG_INDICES = list(range(151, 269))
CAT_INDICES = list(range(281, 286))

app = FastAPI(
    title="FaunaScan API",
    version="2.3.0",
    description="Klasifikasi, DeepSearch & Verifikasi Visual satwa + hama global.",
)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
history = deque(maxlen=200)
recent_scans: dict[str, dict] = {}


class VerifyRequest(BaseModel):
    scan_id: str
    name: str
    latin: str = ""
    group: str = ""
    iucn: str = "Terverifikasi Pengguna"
    summary: str = ""
    is_pest: bool = False
    pest_type: str = "-"
    countries: list[str] = []
    habitat: str = ""
    diet: str = ""
    advice: str = ""
    sources: str = "Verifikasi Pengguna + DeepSearch (iNaturalist/Wikipedia/GBIF/NatGeo)"


def softmax(logits: np.ndarray) -> np.ndarray:
    shifted = logits - np.max(logits)
    exps = np.exp(shifted)
    return exps / np.sum(exps)


def _format_recognized(
    item: dict,
    conf: float,
    animal_mass: float,
    top3: list[dict],
    infer_ms: float,
    scan_id: str,
    verified_match: bool = False,
) -> dict:
    return {
        "scan_id": scan_id,
        "verified_match": verified_match,
        "class_id": item.get("id", "verified"),
        "label": item["name"],
        "name_en": item.get("name_en", item["name"]),
        "group": item.get("group", item.get("crop", "-")),
        "crop": item.get("group", item.get("crop", "-")),
        "class_latin": item.get("class_latin", item.get("group", "-")),
        "condition": item["latin"],
        "latin": item["latin"],
        "iucn": item.get("iucn", "-"),
        "is_pest": item.get("is_pest", False),
        "pest_type": item.get("pest_type", "-"),
        "countries": item.get("countries", []),
        "is_dangerous": item.get("is_dangerous", False),
        "is_venomous": item.get("is_venomous", False),
        "danger_level": item.get("danger_level", "Aman / Umum"),
        "danger_detail": item.get("danger_detail", "-"),
        "habitat": item.get("habitat", "-"),
        "diet": item.get("diet", "-"),
        "fact": item.get("fact", item.get("summary", "-")),
        "advice": item.get("advice", "-"),
        "sources": item.get("sources", "National Geographic & Jurnal Zoologi"),
        "links": build_reference_links(item["latin"], item["name"]),
        "recognized": True,
        "animal_mass": round(animal_mass, 4),
        "threshold": THRESHOLD,
        "confidence": float(conf),
        "top3": top3,
        "probs": [],
        "inference_ms": round(infer_ms, 2),
    }


def _format_unknown(
    conf: float,
    animal_mass: float,
    top3: list[dict],
    infer_ms: float,
    scan_id: str,
    suspected_group: str = "-",
    suspected_group_conf: float = 0.0,
) -> dict:
    return {
        "scan_id": scan_id,
        "verified_match": False,
        "class_id": "unknown",
        "label": "Hewan Belum Dikenali" if animal_mass >= 0.7 else "Bukan Hewan / Tidak Dikenali",
        "name_en": "Unidentified Animal" if animal_mass >= 0.7 else "Unknown / Non-Animal",
        "group": suspected_group if animal_mass >= 0.7 else "-",
        "crop": "-",
        "class_latin": "-",
        "condition": "-",
        "latin": "-",
        "iucn": "-",
        "is_pest": False,
        "pest_type": "-",
        "countries": [],
        "is_dangerous": False,
        "is_venomous": False,
        "danger_level": "-",
        "danger_detail": "-",
        "habitat": "-",
        "diet": "-",
        "fact": (
            f"Terdeteksi sebagai hewan (skor fauna {animal_mass*100:.1f}%, dugaan kelompok: {suspected_group} {suspected_group_conf*100:.1f}%), "
            "namun spesies pastinya belum terkonfirmasi di basis lokal."
            if animal_mass >= 0.7
            else "Citra tidak teridentifikasi pasti sebagai spesies pada basis lokal."
        ),
        "advice": "Silakan verifikasi spesies hewan melalui panel di bawah agar sistem mempelajarinya untuk pemindaian berikutnya.",
        "sources": "-",
        "recognized": False,
        "suspected_group": suspected_group,
        "suspected_group_conf": round(suspected_group_conf, 4),
        "animal_mass": round(animal_mass, 4),
        "threshold": THRESHOLD,
        "confidence": float(conf),
        "top3": top3,
        "probs": [],
        "inference_ms": round(infer_ms, 2),
    }


def _refine_domesticated_breed(item: dict, mn_probs: np.ndarray) -> dict:
    """Jika BioCLIP-2 mendeteksi Canis lupus familiaris atau Felis catus, perhalus ras dari MobileNetV2."""
    lat = item["latin"].lower()
    if lat == "canis lupus familiaris":
        best_dog = max(DOG_INDICES, key=lambda idx: float(mn_probs[idx]))
        if mn_probs[best_dog] >= 0.25:
            return LABELS[best_dog]
    elif lat == "felis catus":
        best_cat = max(CAT_INDICES, key=lambda idx: float(mn_probs[idx]))
        if mn_probs[best_cat] >= 0.25:
            return LABELS[best_cat]
    return item


def predict_image(img: Image.Image, filename: str | None = None) -> dict:
    im_rgb = img.convert("RGB")
    scan_id = uuid.uuid4().hex[:12]
    t0 = time.perf_counter()

    # 1. MobileNetV2 (~5 ms) untuk filter objek non-biologis, ras anjing/kucing & hiu/pari
    arr_mn = np.asarray(im_rgb.resize((IMG_SIZE, IMG_SIZE), Image.BILINEAR), dtype=np.float32)
    x_mn = np.transpose((arr_mn / 255.0 - IMAGENET_MEAN) / IMAGENET_STD, (2, 0, 1))[None, ...]
    mn_probs = softmax(mn_sess.run(None, {MN_INPUT: x_mn})[0][0])
    mn_top1 = int(np.argmax(mn_probs))
    mn_conf = float(mn_probs[mn_top1])

    if not USE_BIOCLIP:
        infer_ms = (time.perf_counter() - t0) * 1000
        animal_probs = mn_probs[:ANIMAL_COUNT]
        animal_mass = float(np.sum(animal_probs))
        top_idx = np.argsort(animal_probs)[::-1][:3]
        best_i = int(top_idx[0])
        conf = float(animal_probs[best_i])
        top3 = [
            {
                "label": LABELS[int(i)]["name"],
                "group": LABELS[int(i)].get("group", "-"),
                "latin": LABELS[int(i)]["latin"],
                "iucn": LABELS[int(i)].get("iucn", "-"),
                "confidence": float(animal_probs[i]),
            }
            for i in top_idx
        ]
        recent_scans[scan_id] = {"feat": None, "filename": filename, "ts": time.time()}
        recognized = (mn_top1 < ANIMAL_COUNT) and (conf >= THRESHOLD) and (animal_mass >= 0.40)
        if recognized:
            return _format_recognized(LABELS[best_i], conf, animal_mass, top3, infer_ms, scan_id)
        return _format_unknown(conf, animal_mass, top3, infer_ms, scan_id)

    # 2. BioCLIP-2 (ViT-L/14)
    arr_clip = np.asarray(im_rgb.resize((IMG_SIZE, IMG_SIZE), Image.BICUBIC), dtype=np.float32)
    x_clip = np.transpose((arr_clip / 255.0 - CLIP_MEAN) / CLIP_STD, (2, 0, 1))[None, ...]
    feat = bioclip_sess.run(None, {bioclip_sess.get_inputs()[0].name: x_clip})[0][0]
    norm = np.linalg.norm(feat)
    if norm > 0:
        feat = feat / norm

    # Simpan embedding sementara untuk fitur Verifikasi Pengguna (/api/verify)
    if len(recent_scans) >= 50:
        oldest = min(recent_scans, key=lambda k: recent_scans[k]["ts"])
        recent_scans.pop(oldest, None)
    recent_scans[scan_id] = {"feat": feat.astype(np.float32), "filename": filename, "ts": time.time()}

    sims = BIO_EMB @ feat
    probs = softmax(100.0 * sims)
    infer_ms = (time.perf_counter() - t0) * 1000

    # Cek Memori Verifikasi Pengguna terlebih dahulu bila sangat mirip secara visual (cosine >= 0.80)
    if VERIFIED_EMB is not None and len(VERIFIED_META) > 0:
        v_sims = VERIFIED_EMB @ feat
        v_best = int(np.argmax(v_sims))
        if float(v_sims[v_best]) >= 0.80:
            v_item = VERIFIED_META[v_best]
            top3_v = [{
                "label": v_item["name"],
                "group": v_item.get("group", "-"),
                "latin": v_item.get("latin", "-"),
                "iucn": v_item.get("iucn", "-"),
                "confidence": float(v_sims[v_best]),
            }]
            return _format_recognized(v_item, float(v_sims[v_best]), 1.0, top3_v, infer_ms, scan_id, verified_match=True)

    animal_mask = BIO_IS_ANIMAL
    animal_mass = float(probs[animal_mask].sum())

    # Hitung probabilitas agregat per kelompok taksonomi (Mamalia, Unggas, Reptil, dll.)
    group_totals: dict[str, float] = {}
    animal_indices = np.where(animal_mask)[0]
    for r_i in animal_indices:
        g = ENCYCLOPEDIA[int(BIO_ENC_IDX[r_i])].get("group", "-")
        group_totals[g] = group_totals.get(g, 0.0) + float(probs[r_i])
    suspected_group, suspected_group_conf = max(group_totals.items(), key=lambda kv: kv[1]) if group_totals else ("-", 0.0)

    order_local = animal_indices[np.argsort(probs[animal_indices])[::-1]]
    seen_enc = set()
    top3 = []
    best_row = None
    for r_i in order_local:
        e_i = int(BIO_ENC_IDX[r_i])
        if e_i in seen_enc:
            continue
        seen_enc.add(e_i)
        if best_row is None:
            best_row = (r_i, e_i)
        it = ENCYCLOPEDIA[e_i]
        top3.append({
            "label": it["name"],
            "group": it.get("group", "-"),
            "latin": it["latin"],
            "iucn": it.get("iucn", "-"),
            "confidence": float(probs[r_i]),
        })
        if len(top3) == 3:
            break

    best_r, best_e = best_row
    best_prob = float(probs[best_r])
    best_cos = float(sims[best_r])
    overall_top = int(np.argmax(probs))
    is_non_animal_top = (not bool(BIO_IS_ANIMAL[overall_top])) or (mn_top1 >= ANIMAL_COUNT and mn_conf > 0.55 and best_cos < 0.70)

    if (mn_top1 in SHARK_RAY_INDICES) and (mn_conf >= 0.45) and (best_prob < 0.75):
        shark_item = LABELS[mn_top1]
        top3_rescue = [{
            "label": shark_item["name"],
            "group": shark_item.get("group", "Ikan"),
            "latin": shark_item["latin"],
            "iucn": shark_item.get("iucn", "-"),
            "confidence": mn_conf,
        }] + [t for t in top3 if t["label"] != shark_item["name"]][:2]
        return _format_recognized(shark_item, mn_conf, max(animal_mass, float(mn_probs[:ANIMAL_COUNT].sum())), top3_rescue, infer_ms, scan_id)

    recognized = (not is_non_animal_top) and (best_prob >= THRESHOLD) and (best_cos >= MIN_COS) and (animal_mass >= 0.50)
    if recognized:
        chosen = _refine_domesticated_breed(ENCYCLOPEDIA[best_e], mn_probs)
        return _format_recognized(chosen, best_prob, animal_mass, top3, infer_ms, scan_id)
    return _format_unknown(best_prob, animal_mass, top3, infer_ms, scan_id, suspected_group, suspected_group_conf)


@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "app": "FaunaScan",
        "mode": "bioclip2_hybrid" if USE_BIOCLIP else "imagenet_animal_398",
        "model": ACTIVE_MODEL_NAME,
        "model_size_mb": ACTIVE_MODEL_SIZE_MB,
        "classes": len(ENCYCLOPEDIA),
        "model_classes": len(LABELS),
        "encyclopedia_total": len(ENCYCLOPEDIA),
        "pest_count": PEST_COUNT,
        "venomous_count": VENOMOUS_COUNT,
        "dangerous_count": DANGEROUS_COUNT,
        "verified_count": len(VERIFIED_META),
        "groups": GROUPS,
        "group_counts": GROUP_COUNTS,
        "crops": GROUPS,
        "threshold": THRESHOLD,
        "default_model": DEFAULT_MODEL,
        "custom_model": None if CUSTOM is None else {
            "file": CUSTOM.model_path.name,
            "size_mb": CUSTOM.size_mb,
            "classes": len(CUSTOM.labels),
            "threshold": CUSTOM.threshold,
            "mode": CUSTOM.meta.get("mode"),
        },
        "references": META.get("references", []),
    }


@app.get("/api/labels")
def labels(
    group: str | None = Query(default=None),
    q: str | None = Query(default=None),
    pest_only: bool = Query(default=False),
    danger: str | None = Query(default=None),
    country: str | None = Query(default=None),
    include_extended: bool = Query(default=True),
):
    src = ENCYCLOPEDIA if include_extended else ENCYCLOPEDIA[:ANIMAL_COUNT]
    return search_local_catalog(
        src,
        query=q or "",
        group=group,
        pest_only=pest_only,
        danger=danger,
        country=country,
        limit=len(src),
    )


@app.get("/api/search")
@app.get("/api/deepsearch")
def search_animals(
    q: str = Query(..., min_length=2),
    group: str | None = Query(default=None),
    pest_only: bool = Query(default=False),
    danger: str | None = Query(default=None),
    country: str | None = Query(default=None),
    limit: int = Query(default=8, ge=1, le=20),
):
    local = search_local_catalog(
        ENCYCLOPEDIA,
        query=q,
        group=group,
        pest_only=pest_only,
        danger=danger,
        country=country,
        limit=limit,
    )
    local_enriched = [
        {**l, "links": build_reference_links(l["latin"], l["name"])}
        for l in local
    ]
    external = deepsearch_external_animals(q, limit=limit)
    return {
        "query": q,
        "local": local_enriched,
        "external": external,
        "sources": ["local_kb", "inaturalist", "wikipedia_id", "wikipedia_en", "gbif"],
    }


@app.post("/api/verify")
def verify_scan(req: VerifyRequest):
    """Memverifikasi identitas satwa dari scan_id dan menyimpannya ke memori visual BioCLIP-2."""
    global VERIFIED_EMB, VERIFIED_META
    scan = recent_scans.get(req.scan_id)
    name = req.name.strip()
    if len(name) < 2:
        raise HTTPException(400, "Nama hewan minimal 2 karakter")

    # Lengkapi profil otomatis dari basis lokal atau DeepSearch bila latin/summary kosong
    latin = req.latin.strip()
    group = req.group.strip()
    iucn = req.iucn.strip() or "Terverifikasi Pengguna"
    summary = req.summary.strip()
    is_pest = req.is_pest
    pest_type = req.pest_type
    countries = req.countries
    habitat = req.habitat.strip()
    diet = req.diet.strip()
    advice = req.advice.strip()

    # Hanya pakai entri lokal bila kueri cocok dengan NAMA/LATIN-nya, bukan sekadar muncul di teks
    # habitat/fakta (mis. "kucing" bisa muncul di fakta hewan lain dan menimpa data yang salah).
    q_norm = (latin or name).lower()
    local_match = [
        l for l in search_local_catalog(ENCYCLOPEDIA, query=latin or name, limit=10)
        if q_norm in l["name"].lower() or q_norm in l.get("name_en", "").lower() or q_norm in l["latin"].lower()
    ]
    if local_match:
        lm = local_match[0]
        latin = latin or lm["latin"]
        group = group or lm["group"]
        iucn = lm.get("iucn", iucn)
        summary = summary or lm.get("fact", "")
        is_pest = is_pest or lm.get("is_pest", False)
        pest_type = lm.get("pest_type", pest_type)
        countries = countries or lm.get("countries", [])
        habitat = habitat or lm.get("habitat", "-")
        diet = diet or lm.get("diet", "-")
        advice = advice or lm.get("advice", "-")
    elif not latin or not summary:
        ext = deepsearch_external_animals(latin or name, limit=1)
        if ext:
            e0 = ext[0]
            latin = latin or e0["latin"]
            group = group or e0["group"]
            iucn = e0.get("iucn", iucn)
            summary = summary or e0.get("summary", "")

    record = {
        "id": f"verified_{uuid.uuid4().hex[:8]}",
        "name": name,
        "name_en": name,
        "latin": latin or name,
        "group": group or "Mamalia",
        "class_latin": group or "Animalia",
        "iucn": iucn,
        "is_pest": is_pest,
        "pest_type": pest_type,
        "countries": countries,
        "habitat": habitat or "Lihat referensi iNaturalist / National Geographic",
        "diet": diet or "Lihat referensi zoologi",
        "fact": summary or f"Diverifikasi sebagai {name} ({latin or name}).",
        "advice": advice or "Hasil telah diverifikasi pengguna dan disimpan ke memori visual FaunaScan.",
        "sources": req.sources,
        "verified_at": time.strftime("%Y-%m-%d %H:%M:%S"),
    }

    saved_visual = False
    if scan is not None and scan.get("feat") is not None:
        feat = scan["feat"][None, :]
        VERIFIED_EMB = feat if VERIFIED_EMB is None else np.vstack([VERIFIED_EMB, feat])
        VERIFIED_META.append(record)
        VERIFIED_META_PATH.write_text(json.dumps(VERIFIED_META, indent=2, ensure_ascii=False), encoding="utf-8")
        np.savez_compressed(VERIFIED_EMB_PATH, emb=VERIFIED_EMB)
        saved_visual = True

    history.appendleft({
        "time": time.strftime("%Y-%m-%d %H:%M:%S"),
        "file": (scan or {}).get("filename") or "verifikasi",
        "label": f"✅ {record['name']}",
        "group": record["group"],
        "confidence": 1.0,
        "total_ms": 0.0,
    })

    resp = _format_recognized(record, 1.0, 1.0, [{
        "label": record["name"],
        "group": record["group"],
        "latin": record["latin"],
        "iucn": record["iucn"],
        "confidence": 1.0,
    }], 0.0, req.scan_id, verified_match=True)
    resp["saved_visual_memory"] = saved_visual
    resp["verified_count"] = len(VERIFIED_META)
    return resp


@app.get("/api/verified")
def list_verified():
    return {"count": len(VERIFIED_META), "items": VERIFIED_META}


@app.get("/api/journals")
def journals(q: str = Query(..., min_length=3), limit: int = Query(5, ge=1, le=8)):
    """Jurnal penelitian tentang satwa (OpenAlex) untuk melengkapi & mengoreksi data."""
    return search_journals(q, limit)


@app.get("/api/taxon-photo")
def taxon_photo(q: str = Query(..., min_length=2), name: str = ""):
    return {"query": q, "url": fetch_taxon_photo(q, name)}


@app.post("/api/predict")
async def predict(file: UploadFile = File(...), model: str = Query("", description="custom (36 spesies, hasil training) atau imagenet (398 kelas)")):
    raw = await file.read()
    if len(raw) > 10 * 1024 * 1024:
        raise HTTPException(413, "Ukuran file maksimal 10 MB")
    t0 = time.perf_counter()
    try:
        img = Image.open(io.BytesIO(raw))
        img.load()
    except UnidentifiedImageError:
        raise HTTPException(400, "File bukan gambar yang valid")
    pre_ms = (time.perf_counter() - t0) * 1000
    use = (model or DEFAULT_MODEL).lower()
    if use == "custom":
        if CUSTOM is None:
            raise HTTPException(503, "Model kustom tidak tersedia di server")
        result = predict_custom(img)
    else:
        result = predict_image(img, filename=file.filename)
        result["model"] = "imagenet"
    if not result["recognized"]:
        result["auto_search"] = build_auto_search(ENCYCLOPEDIA, file.filename, result["top3"])
    result["preprocess_ms"] = round(pre_ms, 2)
    result["total_ms"] = round((time.perf_counter() - t0) * 1000, 2)
    history.appendleft({
        "time": time.strftime("%Y-%m-%d %H:%M:%S"),
        "file": file.filename,
        "label": result["label"],
        "group": result["group"],
        "confidence": result["confidence"],
        "total_ms": result["total_ms"],
    })
    return result


@app.get("/api/stats")
def stats():
    items = list(history)
    counts = {}
    group_counts = {}
    for h in items:
        counts[h["label"]] = counts.get(h["label"], 0) + 1
        g = h.get("group", "-")
        if g != "-":
            group_counts[g] = group_counts.get(g, 0) + 1
    lat = [h["total_ms"] for h in items]
    return {
        "total": len(items),
        "per_class": counts,
        "per_group": group_counts,
        "avg_latency_ms": round(float(np.mean(lat)), 2) if lat else 0,
        "recent": items[:20],
    }


WEB_DIR = ROOT / "web"


@app.middleware("http")
async def no_cache_web(request, call_next):
    response: Response = await call_next(request)
    if request.url.path == "/" or request.url.path.startswith("/static/"):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    return response


app.mount("/static", StaticFiles(directory=WEB_DIR), name="static")


@app.get("/")
def index():
    return FileResponse(WEB_DIR / "index.html")
