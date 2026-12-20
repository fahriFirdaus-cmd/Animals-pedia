"""Mengekspor katalog satwa gabungan (484 spesies) ke:
- animals/web/data/encyclopedia.json (untuk browser & mode statis Netlify)
- netlify/functions/encyclopedia.json (untuk Netlify Serverless Function)
"""
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent.parent
REPO_ROOT = ROOT.parent
sys.path.insert(0, str(ROOT / "api"))
from search_service import build_reference_links  # noqa: E402

MODEL_DIR = ROOT / "models"
LABELS = json.loads((MODEL_DIR / "labels.json").read_text(encoding="utf-8"))
EXTENDED = json.loads((MODEL_DIR / "extended_fauna.json").read_text(encoding="utf-8"))

# Pari listrik (5) tidak berbisa: ia melumpuhkan mangsa dengan kejutan listrik -> kategori sendiri.
ELECTRIC_INDICES = {5}
VENOMOUS_INDICES = {6, 45, 48, 63, 64, 65, 66, 67, 68, 71, 75, 79, 103, 107, 396}
POISONOUS_INDICES = {25, 27, 115, 397}
PREDATOR_INDICES = {2, 3, 4, 49, 50, 288, 290, 291, 292, 294, 296, 344, 385, 386}
VECTOR_INDICES = {78}
VENOMOUS_EXT_IDS = {"pest_vespa_mandarinia", "pest_solenopsis_invicta", "fauna_hapalochlaena"}
VECTOR_EXT_IDS = {"pest_aedes_aegypti", "pest_anopheles", "pest_desmodus_rotundus", "pest_rattus_norvegicus", "pest_lissachatina_fulica"}
PREDATOR_EXT_IDS = {"fauna_casuarius_casuarius"}


def enrich(entry: dict) -> dict:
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
    if not item["is_dangerous"]:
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

    item["links"] = build_reference_links(item["latin"], item["name"])
    return item


def main():
    records = [enrich(e) for e in (LABELS + EXTENDED)]
    payload = json.dumps(records, ensure_ascii=False)
    for out in (
        ROOT / "web" / "data" / "encyclopedia.json",
        REPO_ROOT / "netlify" / "functions" / "encyclopedia.json",
    ):
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(payload, encoding="utf-8")
        print(f"Wrote {out} ({len(records)} entries, {len(payload)/1024:.1f} KB)")


if __name__ == "__main__":
    main()
