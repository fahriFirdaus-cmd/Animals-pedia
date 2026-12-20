"""Layanan DeepSearch satwa paralel (Lokal + iNaturalist Animalia + Wikipedia ID/EN + GBIF + tautan NatGeo/Jurnal/CABI).

Dirancang untuk:
1. Menemukan hewan apa pun di dunia (termasuk yang tidak ada di 398 kelas model ONNX/TFLite).
2. Menyediakan informasi hewan hama & spesies invasif lintas negara (FAO, IUCN GISD, WHO, CABI, NatGeo).
3. Berjalan otomatis ketika hasil deteksi foto belum dikenali (unknown).
"""
from concurrent.futures import ThreadPoolExecutor
import json
import re
import time
import urllib.parse
import urllib.request

USER_AGENT = "FaunaScan/2.1 (Wildlife & Global Pest DeepSearch)"
GENERIC_FILE_TOKENS = {
    "img", "image", "images", "photo", "photos", "pic", "pics", "picture",
    "capture", "cam", "camera", "dsc", "pxl", "screenshot", "screen",
    "wa", "whatsapp", "android", "download", "downloads", "file", "test",
    "untitled", "unknown", "foto", "gambar", "hewan", "binatang", "animal",
}

ICONIC_TO_GROUP = {
    "Mammalia": "Mamalia",
    "Aves": "Unggas",
    "Reptilia": "Reptil",
    "Amphibia": "Amfibi",
    "Actinopterygii": "Ikan",
    "Chondrichthyes": "Ikan",
    "Elasmobranchii": "Ikan",
    "Insecta": "Invertebrata",
    "Arachnida": "Invertebrata",
    "Mollusca": "Invertebrata",
    "Gastropoda": "Invertebrata",
    "Bivalvia": "Invertebrata",
    "Cephalopoda": "Invertebrata",
    "Crustacea": "Invertebrata",
}

ANIMAL_HINTS = (
    "hewan", "binatang", "satwa", "mamalia", "burung", "unggas", "reptil", "ular", "kadal",
    "amfibi", "katak", "ikan", "serangga", "kumbang", "ngengat", "ulat", "nyamuk", "lalat",
    "semut", "rayap", "laba-laba", "keong", "siput", "kerang", "hama", "spesies", "genus",
    "famili", "fauna", "animal", "mammal", "bird", "reptile", "amphibian", "fish", "insect",
    "pest", "invasive", "species", "beetle", "moth", "mosquito", "ant", "snail", "mussel",
    "rodent", "rat", "toad", "frog", "snake", "spider", "crustacean", "chordata", "arthropoda",
)

# Kata umum di depan nama hewan: iNaturalist/GBIF tidak menemukan "ikan bawal", tetapi "bawal" ditemukan.
GENERIC_PREFIX = re.compile(r"^(ikan|burung|ular|hewan|binatang|satwa|fauna|serangga|the|a|an)\s+", re.I)
# Halaman Wikipedia hanya dianggap satwa bila memuat istilah taksonomi (menyaring "KRI Bawal" / "Ikan bakar").
TAXON_WORDS = re.compile(r"\b(spesies|species|subspesies|subspecies|genus|famili|family|subfamili|subfamily|ordo|order|takson|taxon|binomial|[a-z]+idae)\b", re.I)
NON_ANIMAL_WORDS = re.compile(r"\b(hidangan|masakan|makanan|kuliner|dish|cuisine|food|kapal|ship|film|album|lagu|song|desa|village|kecamatan|perusahaan|company|klub|club)\b", re.I)


def _query_variants(q: str) -> list[str]:
    out = [q]
    stripped = GENERIC_PREFIX.sub("", q).strip()
    if len(stripped) >= 3 and stripped.lower() != q.lower():
        out.append(stripped)
    return out


def _validate_latin(text: str) -> dict | None:
    """Cocokkan kandidat nama ilmiah dari teks ke GBIF agar tidak menghasilkan 'latin' palsu."""
    found = re.findall(r"\b[A-Z][a-z]{2,}(?:\s[a-z]{3,})?\b", text or "")
    cands = list(dict.fromkeys([c for c in found if " " in c] + [c for c in found if " " not in c and re.search(r"(idae|inae)$", c)]))[:4]
    if not cands:
        return None
    with ThreadPoolExecutor(max_workers=4) as ex:
        results = list(ex.map(lambda c: _fetch_json(
            f"https://api.gbif.org/v1/species/match?name={urllib.parse.quote(c)}&kingdom=Animalia&strict=true", timeout=2.0), cands))
    for m in results:
        if m and m.get("matchType") == "EXACT" and m.get("kingdom") == "Animalia" and m.get("canonicalName") \
                and m.get("rank") in ("SPECIES", "GENUS", "FAMILY", "SUBSPECIES"):
            return {"latin": m["canonicalName"], "cls": m.get("class") or "", "gbif_key": m.get("usageKey")}
    return None


_SEARCH_CACHE: dict[str, tuple[float, list[dict]]] = {}
_PHOTO_CACHE: dict[str, str] = {}
_CACHE_TTL_S = 1800.0


BREED_HINT = re.compile(r"\b(dog|cat|breed|hound|terrier|spaniel|retriever|mastiff|sheepdog|pointer|setter|poodle|bulldog|collie|schnauzer|shepherd|husky|chihuahua)\b", re.I)
TAXON_HINT = re.compile(r"\b(species|genus|family|order|subfamily|subspecies|bird|fish|ray|shark|snake|lizard|turtle|tortoise|frog|toad|salamander|newt|insect|beetle|butterfly|moth|spider|scorpion|crab|mollusc|snail|squid|octopus|jellyfish|mammal|primate|rodent|bat|whale|dolphin|deer|antelope|monkey|ape|cat|dog|bear|marsupial|amphibian|reptile|crocodil\w*|worm|ant|bee|wasp|mosquito|tick|mite|coral|eel)\b", re.I)


def _first_taxon(q: str) -> str:
    t = re.split(r"\s*[/,;(]\s*", q or "")[0]
    return re.sub(r"\bspp?\.?$", "", t, flags=re.I).strip()


def _wiki_thumb(title: str, lang: str = "en") -> tuple[str, str] | None:
    if not title:
        return None
    d = _fetch_json(f"https://{lang}.wikipedia.org/api/rest_v1/page/summary/{urllib.parse.quote(title.replace(' ', '_'))}", timeout=3.0)
    if not d or d.get("type") == "disambiguation":
        return None
    url = (d.get("thumbnail") or {}).get("source", "")
    return (url, f"{d.get('title', '')} {d.get('description', '')}") if url else None


def _inat_exact_photo(taxon: str) -> str:
    data = _fetch_json(f"https://api.inaturalist.org/v1/taxa?q={urllib.parse.quote(taxon)}&is_active=true&per_page=10", timeout=3.5) or {}
    want = taxon.lower()
    results = data.get("results", [])
    t = next((x for x in results if (x.get("name") or "").lower() == want and x.get("default_photo")), None) \
        or next((x for x in results if (x.get("matched_term") or "").lower() == want and x.get("default_photo")), None)
    if not t:
        return ""
    dp = t["default_photo"]
    return dp.get("medium_url") or dp.get("square_url") or ""


def fetch_taxon_photo(query: str, name: str = "") -> str:
    """Foto yang benar-benar cocok: iNaturalist bila nama latin cocok persis, selain itu foto artikel Wikipedia.

    Pencarian teks iNaturalist bersifat fuzzy (mis. 'Tinca tinca' -> ikan wrasse), jadi hasil teratas tidak dipakai mentah.
    """
    q = (query or "").strip()
    if len(q) < 2:
        return ""
    key = f"{q.lower()}|{(name or '').lower()}"
    if key in _PHOTO_CACHE:
        return _PHOTO_CACHE[key]
    taxon = _first_taxon(q)
    common = re.sub(r"\s*\(.*?\)\s*", " ", name or "").split("/")[0].strip()
    photo = ""
    if re.search(r"familiaris|\bcatus\b", q, re.I) and common:
        kind = "cat" if re.search(r"catus", q, re.I) else "dog"
        for title in (f"{common} ({kind})", common, f"{common} {kind}"):
            w = _wiki_thumb(title)
            if w and BREED_HINT.search(w[1]):
                photo = w[0]
                break
    if not photo and taxon:
        photo = _inat_exact_photo(taxon)
        if not photo:
            w = _wiki_thumb(taxon)
            if w and (" " in taxon or TAXON_HINT.search(w[1])):
                photo = w[0]
    if not photo and common:
        w = _wiki_thumb(common)
        if w and TAXON_HINT.search(w[1]):
            photo = w[0]
    _PHOTO_CACHE[key] = photo
    return photo


def build_reference_links(
    scientific_name: str,
    common_name: str = "",
    inat_id: int | None = None,
    wiki_url: str = "",
    gbif_key: int | None = None,
) -> dict:
    q_sci = urllib.parse.quote(scientific_name or common_name)
    q_both = urllib.parse.quote(f"{scientific_name} {common_name}".strip())
    return {
        "natgeo": f"https://www.nationalgeographic.com/search?q={q_sci}",
        "scholar": f"https://scholar.google.com/scholar?q={q_sci}",
        "iucn": f"https://www.iucnredlist.org/search?query={q_sci}&searchType=species",
        "gisd": f"https://www.iucngisd.org/gisd/search.php?search_value={q_sci}",
        "gbif": f"https://www.gbif.org/species/{gbif_key}" if gbif_key else f"https://www.gbif.org/species/search?q={q_sci}",
        "inaturalist": f"https://www.inaturalist.org/taxa/{inat_id}" if inat_id else f"https://www.inaturalist.org/search?q={q_both}",
        "wikipedia": wiki_url or f"https://id.wikipedia.org/wiki/Special:Search?search={urllib.parse.quote(common_name or scientific_name)}",
    }


def extract_query_from_filename(filename: str | None) -> str | None:
    if not filename:
        return None
    stem = filename.rsplit(".", 1)[0]
    tokens = [t for t in re.split(r"[^a-zA-Z]+", stem.lower()) if len(t) >= 3]
    meaningful = [t for t in tokens if t not in GENERIC_FILE_TOKENS]
    return " ".join(meaningful[:4]) if meaningful else None


def _fetch_json(url: str, timeout: float = 4.5) -> dict | None:
    try:
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception:
        return None


def _map_group(class_or_iconic: str | None, text_hint: str = "") -> str:
    if class_or_iconic in ICONIC_TO_GROUP:
        return ICONIC_TO_GROUP[class_or_iconic]
    text = f"{class_or_iconic or ''} {text_hint}".lower()
    if any(k in text for k in ("shark", "hiu", "ray", "pari", "fish", "ikan", "chondrichthyes", "actinopterygii", "carp", "catfish")):
        return "Ikan"
    if any(k in text for k in ("amphib", "amfibi", "frog", "katak", "kodok", "toad", "salamander")):
        return "Amfibi"
    if any(k in text for k in ("reptil", "snake", "ular", "lizard", "kadal", "turtle", "penyu", "kura-kura", "python", "iguana")):
        return "Reptil"
    if any(k in text for k in ("bird", "burung", "unggas", "aves", "myna", "starling", "jalak", "pipit")):
        return "Unggas"
    if any(k in text for k in ("mammal", "mamalia", "tikus", "rat", "mouse", "bat", "kelelawar", "deer", "rusa", "rabbit", "kelinci")):
        return "Mamalia"
    return "Invertebrata"


def search_local_catalog(
    catalog: list[dict],
    query: str = "",
    group: str | None = None,
    pest_only: bool = False,
    danger: str | None = None,
    country: str | None = None,
    limit: int = 30,
) -> list[dict]:
    ql = (query or "").strip().lower()
    cl = (country or "").strip().lower()
    dl = (danger or "").strip().lower()
    items = catalog
    if group and group.lower() != "semua":
        items = [l for l in items if l.get("group", "").lower() == group.lower()]
    if pest_only:
        items = [l for l in items if l.get("is_pest")]
    if dl and dl != "semua":
        if dl in ("dangerous", "berbahaya", "all"):
            items = [l for l in items if l.get("is_dangerous")]
        elif dl in ("venomous", "berbisa"):
            items = [l for l in items if l.get("is_venomous")]
        elif dl in ("poisonous", "beracun"):
            items = [l for l in items if "beracun" in l.get("danger_level", "").lower()]
        elif dl in ("predator", "agresif"):
            items = [l for l in items if "predator" in l.get("danger_level", "").lower()]
        elif dl in ("vector", "vektor"):
            items = [l for l in items if "vektor" in l.get("danger_level", "").lower()]
    if cl and cl != "semua":
        items = [
            l for l in items
            if any(cl in c.lower() for c in l.get("countries", []))
            or cl in l.get("habitat", "").lower()
            or cl in l.get("fact", "").lower()
        ]
    if not ql:
        return items[:limit]

    tokens = [t for t in re.split(r"\s+", ql) if t]
    scored = []
    for l in items:
        name = l["name"].lower()
        name_en = l.get("name_en", "").lower()
        latin = l["latin"].lower()
        countries = " ".join(l.get("countries", [])).lower()
        hay = (
            f"{name} {name_en} {latin} {l.get('pest_type', '').lower()} "
            f"{l.get('danger_level', '').lower()} {l.get('danger_detail', '').lower()} "
            f"{countries} {l.get('habitat', '').lower()} {l.get('fact', '').lower()}"
        )
        if not all(tok in hay for tok in tokens):
            continue
        score = 4 if (name.startswith(ql) or latin.startswith(ql)) else (
            3 if (ql in name or ql in name_en or ql in latin or all(tok in f"{name} {name_en} {latin}" for tok in tokens))
            else (2 if ql in countries else 1)
        )
        if l.get("is_venomous") or l.get("is_dangerous"):
            score += 0.3
        if l.get("is_pest"):
            score += 0.2
        scored.append((score, l))
    scored.sort(key=lambda x: -x[0])
    return [x[1] for x in scored[:limit]]


def _query_inat(q: str, limit: int = 5) -> list[dict]:
    taxa, seen_ids = [], set()
    for variant in _query_variants(q):
        url = f"https://api.inaturalist.org/v1/taxa?q={urllib.parse.quote(variant)}&taxon_id=1&locale=id&per_page={limit}"
        for t in (_fetch_json(url, timeout=4.0) or {}).get("results", []):
            if t.get("id") not in seen_ids:
                seen_ids.add(t.get("id"))
                taxa.append(t)
    out = []
    for t in taxa[:limit]:
        sci = t.get("name") or ""
        if not sci:
            continue
        common = t.get("preferred_common_name") or t.get("english_common_name") or sci
        iconic = t.get("iconic_taxon_name") or "Animalia"
        cs = t.get("conservation_status") or {}
        iucn_raw = cs.get("status_name") or cs.get("status") or "Lihat IUCN Red List"
        iucn = str(iucn_raw).replace("_", " ").title()
        wiki_url = t.get("wikipedia_url") or ""
        photo = (t.get("default_photo") or {}).get("medium_url") or (t.get("default_photo") or {}).get("square_url") or ""
        out.append({
            "source": "iNaturalist",
            "taxon_id": t.get("id"),
            "name": common,
            "latin": sci,
            "rank": t.get("rank", "species"),
            "group": _map_group(iconic, f"{common} {sci}"),
            "iucn": iucn,
            "observations_count": t.get("observations_count", 0),
            "photo_url": photo,
            "summary": "",
            "wiki_url": wiki_url,
            "gbif_key": None,
        })
    return out


def _query_wikipedia(q: str, lang: str = "id", limit: int = 3) -> list[dict]:
    s_url = f"https://{lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch={urllib.parse.quote(q)}&srlimit={limit}&format=json"
    s_data = _fetch_json(s_url, timeout=4.0)
    if not s_data:
        return []
    out = []
    for hit in s_data.get("query", {}).get("search", []):
        title = hit.get("title") or ""
        if not title:
            continue
        sum_url = f"https://{lang}.wikipedia.org/api/rest_v1/page/summary/{urllib.parse.quote(title.replace(' ', '_'))}"
        summary_data = _fetch_json(sum_url, timeout=3.5)
        if not summary_data:
            continue
        extract = summary_data.get("extract") or ""
        desc = summary_data.get("description") or ""
        combined = f"{title} {desc} {extract}".lower()
        if not TAXON_WORDS.search(f"{desc} {extract}") or NON_ANIMAL_WORDS.search(f"{desc} {extract[:160]}"):
            continue
        valid = _validate_latin(f"{title} {extract}")
        if not valid:
            continue  # tidak terkonfirmasi sebagai takson hewan di GBIF
        sci_guess = valid["latin"]
        thumb = (summary_data.get("thumbnail") or {}).get("source") or ""
        page_url = ((summary_data.get("content_urls") or {}).get("desktop") or {}).get("page") or ""
        out.append({
            "source": f"Wikipedia ({lang.upper()})",
            "taxon_id": None,
            "name": title,
            "latin": sci_guess,
            "rank": "species",
            "group": _map_group(valid["cls"] or None, combined),
            "iucn": "Lihat IUCN Red List",
            "observations_count": 0,
            "photo_url": thumb,
            "summary": extract[:420].rstrip(),
            "wiki_url": page_url,
            "gbif_key": valid["gbif_key"],
        })
    return out


def _query_gbif(q: str, limit: int = 4) -> list[dict]:
    rows = []
    for variant in _query_variants(q):
        url = f"https://api.gbif.org/v1/species/search?q={urllib.parse.quote(variant)}&highertaxon_key=1&limit={limit}"
        rows += (_fetch_json(url, timeout=4.0) or {}).get("results", [])
    out = []
    seen = set()
    for r in rows:
        sci = r.get("canonicalName") or r.get("scientificName") or ""
        if not sci or sci.lower() in seen or r.get("kingdom") != "Animalia":
            continue
        seen.add(sci.lower())
        cls = r.get("class") or r.get("phylum") or "Animalia"
        order = r.get("order") or "-"
        family = r.get("family") or "-"
        vern = ""
        vnames = r.get("vernacularNames") or []
        for v in vnames:
            if v.get("language") in ("ind", "eng"):
                vern = v.get("vernacularName") or ""
                if v.get("language") == "ind":
                    break
        out.append({
            "source": "GBIF Backbone",
            "taxon_id": None,
            "name": vern or sci,
            "latin": sci,
            "rank": (r.get("rank") or "SPECIES").lower(),
            "group": _map_group(cls, f"{order} {family}"),
            "iucn": "Lihat IUCN Red List",
            "observations_count": 0,
            "photo_url": "",
            "summary": f"Klasifikasi GBIF: Kelas {cls}, Ordo {order}, Famili {family}.",
            "wiki_url": "",
            "gbif_key": r.get("key"),
        })
    return out[:limit]


def deepsearch_external_animals(query: str, limit: int = 8) -> list[dict]:
    """DeepSearch paralel lintas 4 sumber: iNaturalist, Wikipedia ID, Wikipedia EN, dan GBIF."""
    q = (query or "").strip()
    if len(q) < 2:
        return []
    cache_key = f"deep:{q.lower()}:{limit}"
    now = time.time()
    cached = _SEARCH_CACHE.get(cache_key)
    if cached and (now - cached[0]) < _CACHE_TTL_S:
        return cached[1]

    with ThreadPoolExecutor(max_workers=4) as ex:
        f_inat = ex.submit(_query_inat, q, 5)
        f_wid = ex.submit(_query_wikipedia, q, "id", 3)
        f_wen = ex.submit(_query_wikipedia, q, "en", 3)
        f_gbif = ex.submit(_query_gbif, q, 4)
        inat_hits = f_inat.result()
        wid_hits = f_wid.result()
        wen_hits = f_wen.result()
        gbif_hits = f_gbif.result()

    # Gabungkan & perkaya berdasarkan nama ilmiah / judul
    merged: dict[str, dict] = {}

    def add_or_merge(item: dict):
        key = item["latin"].lower().strip()
        if key not in merged:
            merged[key] = {
                **item,
                "sources_list": [item["source"]],
            }
        else:
            cur = merged[key]
            if item["source"] not in cur["sources_list"]:
                cur["sources_list"].append(item["source"])
            if not cur["photo_url"] and item["photo_url"]:
                cur["photo_url"] = item["photo_url"]
            if len(item.get("summary", "")) > len(cur.get("summary", "")):
                cur["summary"] = item["summary"]
            if not cur.get("wiki_url") and item.get("wiki_url"):
                cur["wiki_url"] = item["wiki_url"]
            if not cur.get("taxon_id") and item.get("taxon_id"):
                cur["taxon_id"] = item["taxon_id"]
            if not cur.get("gbif_key") and item.get("gbif_key"):
                cur["gbif_key"] = item["gbif_key"]
            if item.get("observations_count", 0) > cur.get("observations_count", 0):
                cur["observations_count"] = item["observations_count"]

    for group_hits in (inat_hits, wid_hits, wen_hits, gbif_hits):
        for h in group_hits:
            add_or_merge(h)

    # Jika iNaturalist memberi wiki_url tapi summary kosong, ambil summary dari Wikipedia hasil iNat tsb
    items = list(merged.values())
    for item in items[:4]:
        if not item["summary"] and item.get("wiki_url") and "wikipedia.org/wiki/" in item["wiki_url"]:
            lang = "id" if "id.wikipedia.org" in item["wiki_url"] else "en"
            slug = item["wiki_url"].split("/wiki/")[-1].split("#")[0]
            w = _fetch_json(f"https://{lang}.wikipedia.org/api/rest_v1/page/summary/{slug}", timeout=3.0)
            if w and w.get("extract"):
                item["summary"] = w["extract"][:420].rstrip()

    final = []
    for item in items[:limit]:
        sci = item["latin"]
        common = item["name"]
        final.append({
            "source": " + ".join(item["sources_list"]),
            "taxon_id": item["taxon_id"],
            "gbif_key": item["gbif_key"],
            "name": common,
            "latin": sci,
            "rank": item["rank"],
            "group": item["group"],
            "iucn": item["iucn"],
            "observations_count": item["observations_count"],
            "photo_url": item["photo_url"],
            "summary": item["summary"] or f"Takson {sci} ({item['group']}) terverifikasi pada katalog fauna global.",
            "links": build_reference_links(sci, common, item["taxon_id"], item.get("wiki_url", ""), item["gbif_key"]),
        })

    _SEARCH_CACHE[cache_key] = (now, final)
    return final


def build_auto_search(catalog: list[dict], filename: str | None, top3: list[dict]) -> dict:
    """Pencarian otomatis multi-sumber ketika hewan belum dikenali model lokal."""
    fn_query = extract_query_from_filename(filename)
    local_hits = search_local_catalog(catalog, fn_query, limit=4) if fn_query else []
    external_hits = deepsearch_external_animals(fn_query, limit=4) if fn_query else []

    if not external_hits and top3:
        cand = top3[0]
        external_hits = deepsearch_external_animals(cand["latin"], limit=2)

    candidate_links = [
        {
            "label": c["label"],
            "latin": c["latin"],
            "group": c["group"],
            "confidence": c["confidence"],
            "links": build_reference_links(c["latin"], c["label"]),
        }
        for c in top3
    ]

    return {
        "triggered": True,
        "filename_query": fn_query,
        "local_results": [
            {
                "name": l["name"],
                "latin": l["latin"],
                "group": l["group"],
                "iucn": l["iucn"],
                "is_pest": l.get("is_pest", False),
                "pest_type": l.get("pest_type", "-"),
                "countries": l.get("countries", []),
                "habitat": l["habitat"],
                "fact": l["fact"],
                "links": build_reference_links(l["latin"], l["name"]),
            }
            for l in local_hits
        ],
        "external_results": external_hits,
        "candidate_links": candidate_links,
        "visual_search_links": {
            "google_lens": "https://lens.google.com/",
            "inaturalist_explore": "https://www.inaturalist.org/observations",
            "natgeo_animals": "https://www.nationalgeographic.com/animals",
            "iucn_gisd": "https://www.iucngisd.org/gisd/",
        },
    }


# --- Jurnal penelitian (OpenAlex, tanpa API key) ---
def _rebuild_abstract(inv: dict | None) -> str:
    if not inv:
        return ""
    words: dict[int, str] = {}
    for w, pos in inv.items():
        for i in pos:
            words[i] = w
    return " ".join(words[i] for i in sorted(words))


def search_journals(query: str, limit: int = 5) -> dict:
    clean = re.sub(r"[/,;()].*", "", query or "").replace("spp.", "").strip() or (query or "")
    cache_key = f"journals:{clean.lower()}:{limit}"
    now = time.time()
    cached = _SEARCH_CACHE.get(cache_key)
    if cached and (now - cached[0]) < _CACHE_TTL_S:
        return cached[1]
    fields = "id,title,publication_year,doi,cited_by_count,primary_location,authorships,open_access,abstract_inverted_index"
    flt = urllib.parse.quote(f'title_and_abstract.search:"{clean}",has_abstract:true')
    url = (f"https://api.openalex.org/works?filter={flt}&sort=relevance_score:desc&per_page={limit}"
           f"&select={fields}&mailto=faunascan@example.org")
    data = _fetch_json(url, timeout=6.0) or {}
    items = []
    for w in data.get("results", []):
        authors = [a.get("author", {}).get("display_name") for a in w.get("authorships", []) if a.get("author")]
        authors = [a for a in authors if a]
        abs_text = _rebuild_abstract(w.get("abstract_inverted_index"))
        if len(abs_text) > 700:
            abs_text = abs_text[:700].rsplit(" ", 1)[0] + "…"
        loc = w.get("primary_location") or {}
        oa = w.get("open_access") or {}
        items.append({
            "title": w.get("title") or "(tanpa judul)",
            "year": w.get("publication_year"),
            "venue": (loc.get("source") or {}).get("display_name", ""),
            "authors": ", ".join(authors[:3]) + (" dkk." if len(authors) > 3 else ""),
            "doi": w.get("doi") or "",
            "url": oa.get("oa_url") or w.get("doi") or loc.get("landing_page_url") or w.get("id"),
            "is_oa": bool(oa.get("is_oa")),
            "cited_by": w.get("cited_by_count", 0),
            "abstract": abs_text,
        })
    out = {"query": clean, "source": "OpenAlex", "count": (data.get("meta") or {}).get("count", 0), "items": items}
    _SEARCH_CACHE[cache_key] = (now, out)
    return out
