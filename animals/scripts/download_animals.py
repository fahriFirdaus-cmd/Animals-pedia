"""Mengunduh subset foto satwa liar berlisensi terbuka (iNaturalist Research Grade) untuk training kustom FaunaScan.

Menggunakan API publik iNaturalist (Van Horn et al., CVPR 2018) untuk 36 spesies di ml/config.py
yang mencakup Mamalia, Unggas, Reptil, Amfibi, Ikan, dan Invertebrata.

Pemakaian:
  python scripts/download_animals.py --max-per-class 100
"""
import argparse
import sys
import time
import urllib.request
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "ml"))
from config import CLASSES, DATA_DIR  # noqa: E402


QUERY_OVERRIDES = {
    "Anisoptera_dragonfly": "Anisoptera",
    "Chrysaora_jellyfish": "Scyphozoa",
    "Scorpiones_scorpion": "Scorpiones",
    "Chamaeleo_calyptratus": "Chamaeleonidae",
    "Pongo_pygmaeus": "Pongo",
    "Cacatua_galerita": "Cacatua galerita",
    "Pavo_cristatus": "Pavo",
    "Phoenicopterus_roseus": "Phoenicopterus",
    "Buceros_rhinoceros": "Buceros rhinoceros",
    "Naja_naja": "Naja",
}


def fetch_taxon_photos(taxon_name: str, limit: int) -> list[str]:
    urls = []
    page = 1
    while len(urls) < limit and page <= 5:
        r = requests.get(
            "https://api.inaturalist.org/v1/observations",
            params={
                "taxon_name": taxon_name,
                "quality_grade": "research",
                "photos": "true",
                "per_page": min(200, max(limit * 2, 50)),
                "page": page,
            },
            timeout=20,
        )
        r.raise_for_status()
        results = r.json().get("results", [])
        if not results:
            break
        for obs in results:
            for ph in obs.get("photos", []):
                u = ph.get("url", "").replace("square.", "medium.")
                if u and u not in urls:
                    urls.append(u)
                if len(urls) >= limit:
                    break
            if len(urls) >= limit:
                break
        page += 1
        time.sleep(0.4)
    return urls[:limit]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-per-class", type=int, default=100)
    ap.add_argument("--out", default=str(DATA_DIR / "animals_raw"))
    args = ap.parse_args()

    out_root = Path(args.out)
    for folder_id, group, name_id, latin, *_ in CLASSES:
        query = QUERY_OVERRIDES.get(folder_id, latin)
        dest = out_root / folder_id
        dest.mkdir(parents=True, exist_ok=True)
        existing = list(dest.glob("*.jpg"))
        if len(existing) >= args.max_per_class:
            print(f"[SKIP] {folder_id} ({group} - {name_id}): sudah ada {len(existing)} gambar")
            continue
        print(f"[UNDUH] {folder_id} ({group} - {name_id}, query='{query}')...")
        try:
            urls = fetch_taxon_photos(query, args.max_per_class)
            saved = 0
            for idx, u in enumerate(urls):
                target = dest / f"inat_{idx:04d}.jpg"
                if target.exists():
                    saved += 1
                    continue
                try:
                    urllib.request.urlretrieve(u, target)
                    saved += 1
                except Exception:
                    pass
            print(f"  -> {saved} gambar tersimpan")
        except Exception as e:
            print(f"  -> Gagal mengunduh {folder_id}: {e}")

    print(f"\nSelesai. Lanjutkan: python ml/prepare_data.py --src {out_root} --max-per-class {args.max_per_class}")


if __name__ == "__main__":
    main()

