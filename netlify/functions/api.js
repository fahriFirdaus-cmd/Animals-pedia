// Netlify Serverless Function untuk FaunaScan
// Menyediakan /api/health, /api/labels, /api/deepsearch, /api/taxon-photo, /api/verify, dan /api/predict (proxy/fallback)
const ENCYCLOPEDIA = require("./encyclopedia.json");

const ANIMAL_COUNT = 398;
const GROUPS = [...new Set(ENCYCLOPEDIA.map((l) => l.group || "Lainnya"))].sort();
const GROUP_COUNTS = ENCYCLOPEDIA.reduce((acc, l) => {
  const g = l.group || "Lainnya";
  acc[g] = (acc[g] || 0) + 1;
  return acc;
}, {});
const PEST_COUNT = ENCYCLOPEDIA.filter((l) => l.is_pest).length;
const VENOMOUS_COUNT = ENCYCLOPEDIA.filter((l) => l.is_venomous).length;
const DANGEROUS_COUNT = ENCYCLOPEDIA.filter((l) => l.is_dangerous).length;

const ICONIC_TO_GROUP = {
  Mammalia: "Mamalia",
  Aves: "Unggas",
  Reptilia: "Reptil",
  Amphibia: "Amfibi",
  Actinopterygii: "Ikan",
  Chondrichthyes: "Ikan",
  Elasmobranchii: "Ikan",
  Insecta: "Invertebrata",
  Arachnida: "Invertebrata",
  Mollusca: "Invertebrata",
  Gastropoda: "Invertebrata",
  Bivalvia: "Invertebrata",
  Cephalopoda: "Invertebrata",
  Crustacea: "Invertebrata",
};

const ANIMAL_HINTS = [
  "hewan", "binatang", "satwa", "mamalia", "burung", "unggas", "reptil", "ular", "kadal",
  "amfibi", "katak", "ikan", "serangga", "kumbang", "ngengat", "ulat", "nyamuk", "lalat",
  "semut", "rayap", "laba-laba", "keong", "siput", "kerang", "hama", "spesies", "genus",
  "famili", "fauna", "animal", "mammal", "bird", "reptile", "amphibian", "fish", "insect",
  "pest", "invasive", "species", "beetle", "moth", "mosquito", "ant", "snail", "mussel",
  "rodent", "rat", "toad", "frog", "snake", "spider", "crustacean", "chordata", "arthropoda",
];

const photoCache = new Map();
const searchCache = new Map();

function jsonResp(statusCode, data) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Cache-Control": "no-store",
    },
    body: JSON.stringify(data),
  };
}

function buildLinks(sci, common = "", inatId = null, wikiUrl = "", gbifKey = null) {
  const qSci = encodeURIComponent(sci || common);
  const qBoth = encodeURIComponent(`${sci} ${common}`.trim());
  return {
    natgeo: `https://www.nationalgeographic.com/search?q=${qSci}`,
    scholar: `https://scholar.google.com/scholar?q=${qSci}`,
    iucn: `https://www.iucnredlist.org/search?query=${qSci}&searchType=species`,
    gisd: `https://www.iucngisd.org/gisd/search.php?search_value=${qSci}`,
    gbif: gbifKey ? `https://www.gbif.org/species/${gbifKey}` : `https://www.gbif.org/species/search?q=${qSci}`,
    inaturalist: inatId ? `https://www.inaturalist.org/taxa/${inatId}` : `https://www.inaturalist.org/search?q=${qBoth}`,
    wikipedia: wikiUrl || `https://id.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(common || sci)}`,
  };
}

function mapGroup(classOrIconic, textHint = "") {
  if (classOrIconic && ICONIC_TO_GROUP[classOrIconic]) return ICONIC_TO_GROUP[classOrIconic];
  const text = `${classOrIconic || ""} ${textHint}`.toLowerCase();
  if (/(shark|hiu|ray|pari|fish|ikan|chondrichthyes|actinopterygii|carp|catfish)/.test(text)) return "Ikan";
  if (/(amphib|amfibi|frog|katak|kodok|toad|salamander)/.test(text)) return "Amfibi";
  if (/(reptil|snake|ular|lizard|kadal|turtle|penyu|kura-kura|python|iguana)/.test(text)) return "Reptil";
  if (/(bird|burung|unggas|aves|myna|starling|jalak|pipit)/.test(text)) return "Unggas";
  if (/(mammal|mamalia|tikus|rat|mouse|bat|kelelawar|deer|rusa|rabbit|kelinci)/.test(text)) return "Mamalia";
  return "Invertebrata";
}

function filterLocal({ query = "", group = "", pestOnly = false, danger = "", country = "", includeExtended = true, limit = 500 }) {
  let items = includeExtended ? ENCYCLOPEDIA : ENCYCLOPEDIA.slice(0, ANIMAL_COUNT);
  const g = (group || "").trim().toLowerCase();
  const c = (country || "").trim().toLowerCase();
  const d = (danger || "").trim().toLowerCase();
  const q = (query || "").trim().toLowerCase();

  if (g && g !== "semua") items = items.filter((l) => (l.group || "").toLowerCase() === g);
  if (pestOnly) items = items.filter((l) => Boolean(l.is_pest));
  if (d && d !== "semua") {
    if (d === "dangerous" || d === "berbahaya" || d === "all") items = items.filter((l) => l.is_dangerous);
    else if (d === "venomous" || d === "berbisa") items = items.filter((l) => l.is_venomous);
    else if (d === "poisonous" || d === "beracun") items = items.filter((l) => (l.danger_level || "").toLowerCase().includes("beracun"));
    else if (d === "predator" || d === "agresif") items = items.filter((l) => (l.danger_level || "").toLowerCase().includes("predator"));
    else if (d === "vector" || d === "vektor") items = items.filter((l) => (l.danger_level || "").toLowerCase().includes("vektor"));
  }
  if (c && c !== "semua") {
    items = items.filter(
      (l) =>
        (l.countries || []).some((x) => x.toLowerCase().includes(c)) ||
        (l.habitat || "").toLowerCase().includes(c) ||
        (l.fact || "").toLowerCase().includes(c)
    );
  }
  if (!q) return items.slice(0, limit);

  const tokens = q.split(/\s+/).filter(Boolean);
  const scored = [];
  for (const l of items) {
    const name = l.name.toLowerCase();
    const nameEn = (l.name_en || "").toLowerCase();
    const latin = l.latin.toLowerCase();
    const countries = (l.countries || []).join(" ").toLowerCase();
    const hay = `${name} ${nameEn} ${latin} ${l.pest_type || ""} ${l.danger_level || ""} ${l.danger_detail || ""} ${countries} ${l.habitat || ""} ${l.fact || ""}`.toLowerCase();
    if (!tokens.every((tok) => hay.includes(tok))) continue;
    let score = name.startsWith(q) || latin.startsWith(q)
      ? 4
      : q && (name.includes(q) || nameEn.includes(q) || latin.includes(q) || tokens.every((tok) => `${name} ${nameEn} ${latin}`.includes(tok)))
      ? 3
      : countries.includes(q)
      ? 2
      : 1;
    if (l.is_venomous || l.is_dangerous) score += 0.3;
    if (l.is_pest) score += 0.2;
    scored.push([score, l]);
  }
  scored.sort((a, b) => b[0] - a[0]);
  return scored.slice(0, limit).map((x) => x[1]);
}

async function fetchJson(url, timeoutMs = 4000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "FaunaScan/2.4 (Netlify Serverless)" },
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Kata umum di depan nama hewan. iNaturalist & GBIF mencari berdasarkan nama takson, jadi
// "ikan bawal" tidak ditemukan, sedangkan "bawal" menemukan Bawal Air Tawar (Piaractus brachypomus).
const GENERIC_PREFIX = /^(ikan|burung|ular|hewan|binatang|satwa|fauna|serangga|the|a|an)\s+/i;
// Halaman Wikipedia hanya dianggap satwa bila memuat istilah taksonomi (menyaring "KRI Bawal" / "Ikan bakar").
const TAXON_WORDS = /\b(spesies|species|subspesies|subspecies|genus|famili|family|subfamili|subfamily|ordo|order|takson|taxon|binomial|[a-z]+idae)\b/i;
const NON_ANIMAL_WORDS = /\b(hidangan|masakan|makanan|kuliner|dish|cuisine|food|kapal|ship|film|album|lagu|song|desa|village|kecamatan|perusahaan|company|klub|club)\b/i;

function queryVariants(q) {
  const out = [q];
  const stripped = q.replace(GENERIC_PREFIX, "").trim();
  if (stripped.length >= 3 && stripped.toLowerCase() !== q.toLowerCase()) out.push(stripped);
  return out;
}

async function wikiSummaryFromUrl(url, timeoutMs = 2500) {
  const m = String(url || "").match(/https?:\/\/(\w+)\.wikipedia\.org\/wiki\/([^#?]+)/);
  if (!m) return "";
  const sum = await fetchJson(`https://${m[1]}.wikipedia.org/api/rest_v1/page/summary/${m[2]}`, timeoutMs);
  return (sum?.extract || "").slice(0, 420).trim();
}

async function queryInat(q, limit = 5) {
  const lists = await Promise.all(
    queryVariants(q).map((v) => fetchJson(`https://api.inaturalist.org/v1/taxa?q=${encodeURIComponent(v)}&taxon_id=1&locale=id&per_page=${limit}`, 4000))
  );
  const seen = new Set();
  const taxa = [];
  for (const data of lists) {
    for (const t of data?.results || []) {
      if (!t.name || seen.has(t.id)) continue;
      seen.add(t.id);
      taxa.push(t);
    }
  }
  return Promise.all(
    taxa.slice(0, limit).map(async (t, i) => {
      const sci = t.name;
      const common = t.preferred_common_name || t.english_common_name || sci;
      const cs = t.conservation_status || {};
      const iucn = String(cs.status_name || cs.status || "Lihat IUCN Red List").replace(/_/g, " ");
      const dp = t.default_photo || {};
      return {
        source: "iNaturalist",
        taxon_id: t.id,
        name: common,
        latin: sci,
        rank: t.rank || "species",
        group: mapGroup(t.iconic_taxon_name, `${common} ${sci}`),
        iucn: iucn.charAt(0).toUpperCase() + iucn.slice(1),
        observations_count: t.observations_count || 0,
        photo_url: dp.medium_url || dp.square_url || "",
        // Ringkasan dari artikel Wikipedia yang ditautkan iNaturalist (3 teratas saja agar cepat)
        summary: i < 3 && t.wikipedia_url ? await wikiSummaryFromUrl(t.wikipedia_url) : "",
        wiki_url: t.wikipedia_url || "",
        gbif_key: null,
      };
    })
  );
}

// Validasi kandidat nama ilmiah dari teks Wikipedia ke GBIF (menghindari "latin" palsu seperti "Mulai pertama").
async function validateLatin(text) {
  // Utamakan binomial (Genus spesies), cek paralel ke GBIF agar tetap cepat (batas waktu Netlify Function 10 detik).
  const all = String(text).match(/\b[A-Z][a-z]{2,}(?:\s[a-z]{3,})?\b/g) || [];
  const cands = [...new Set([...all.filter((c) => c.includes(" ")), ...all.filter((c) => !c.includes(" ") && /(idae|inae)$/.test(c))])].slice(0, 4);
  const results = await Promise.all(
    cands.map((c) => fetchJson(`https://api.gbif.org/v1/species/match?name=${encodeURIComponent(c)}&kingdom=Animalia&strict=true`, 2000))
  );
  for (const m of results) {
    if (m && m.matchType === "EXACT" && m.kingdom === "Animalia" && m.canonicalName && /^(SPECIES|GENUS|FAMILY|SUBSPECIES)$/.test(m.rank || "")) {
      return { latin: m.canonicalName, cls: m.class || "", gbifKey: m.usageKey || null };
    }
  }
  return null;
}

async function queryWiki(q, lang = "id", limit = 3) {
  const sData = await fetchJson(`https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=${limit}&format=json`, 3000);
  const hits = sData?.query?.search || [];
  const items = await Promise.all(
    hits.map(async (hit) => {
      const title = hit.title || "";
      if (!title) return null;
      const sum = await fetchJson(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`, 2500);
      if (!sum) return null;
      const extract = sum.extract || "";
      const desc = sum.description || "";
      const head = `${title} ${desc} ${extract.slice(0, 200)}`;
      if (!TAXON_WORDS.test(`${desc} ${extract}`) || NON_ANIMAL_WORDS.test(`${desc} ${extract.slice(0, 160)}`)) return null;
      const v = await validateLatin(`${title} ${extract}`);
      if (!v) return null; // tidak terkonfirmasi sebagai takson hewan di GBIF
      return {
        source: `Wikipedia (${lang.toUpperCase()})`,
        taxon_id: null,
        name: title,
        latin: v.latin,
        rank: "species",
        group: mapGroup(v.cls || null, head.toLowerCase()),
        iucn: "Lihat IUCN Red List",
        observations_count: 0,
        photo_url: sum.thumbnail?.source || "",
        summary: extract.slice(0, 420).trim(),
        wiki_url: sum.content_urls?.desktop?.page || "",
        gbif_key: v.gbifKey,
      };
    })
  );
  return items.filter(Boolean);
}

async function queryGbif(q, limit = 4) {
  const lists = await Promise.all(
    queryVariants(q).map((v) => fetchJson(`https://api.gbif.org/v1/species/search?q=${encodeURIComponent(v)}&highertaxon_key=1&limit=${limit}`, 4000))
  );
  const out = [];
  const seen = new Set();
  for (const r of lists.flatMap((d) => d?.results || [])) {
    const sci = r.canonicalName || r.scientificName || "";
    if (!sci || seen.has(sci.toLowerCase()) || r.kingdom !== "Animalia") continue;
    seen.add(sci.toLowerCase());
    const cls = r.class || r.phylum || "Animalia";
    const vern = (r.vernacularNames || []).find((v) => v.language === "ind")?.vernacularName
      || (r.vernacularNames || []).find((v) => v.language === "eng")?.vernacularName
      || "";
    out.push({
      source: "GBIF Backbone",
      taxon_id: null,
      name: vern || sci,
      latin: sci,
      rank: (r.rank || "species").toLowerCase(),
      group: mapGroup(cls, `${r.order || ""} ${r.family || ""}`),
      iucn: "Lihat IUCN Red List",
      observations_count: 0,
      photo_url: "",
      summary: `Klasifikasi GBIF: Kelas ${cls}, Ordo ${r.order || "-"}, Famili ${r.family || "-"}.`,
      wiki_url: "",
      gbif_key: r.key,
    });
  }
  return out.slice(0, limit);
}

async function deepsearchExternal(q, limit = 8) {
  const clean = (q || "").trim();
  if (clean.length < 2) return [];
  const ckey = `${clean.toLowerCase()}:${limit}`;
  const cached = searchCache.get(ckey);
  if (cached && Date.now() - cached.ts < 1800000) return cached.data;

  const [inat, wid, wen, gbif] = await Promise.all([
    queryInat(clean, 5),
    queryWiki(clean, "id", 3),
    queryWiki(clean, "en", 3),
    queryGbif(clean, 4),
  ]);

  const merged = new Map();
  for (const list of [inat, wid, wen, gbif]) {
    for (const item of list) {
      const k = item.latin.toLowerCase().trim();
      if (!merged.has(k)) {
        merged.set(k, { ...item, sources_list: [item.source] });
      } else {
        const cur = merged.get(k);
        if (!cur.sources_list.includes(item.source)) cur.sources_list.push(item.source);
        if (!cur.photo_url && item.photo_url) cur.photo_url = item.photo_url;
        if ((item.summary || "").length > (cur.summary || "").length) cur.summary = item.summary;
        if (!cur.wiki_url && item.wiki_url) cur.wiki_url = item.wiki_url;
        if (!cur.taxon_id && item.taxon_id) cur.taxon_id = item.taxon_id;
        if (!cur.gbif_key && item.gbif_key) cur.gbif_key = item.gbif_key;
        if ((item.observations_count || 0) > (cur.observations_count || 0)) cur.observations_count = item.observations_count;
      }
    }
  }

  const final = [...merged.values()].slice(0, limit).map((it) => ({
    source: it.sources_list.join(" + "),
    taxon_id: it.taxon_id,
    gbif_key: it.gbif_key,
    name: it.name,
    latin: it.latin,
    rank: it.rank,
    group: it.group,
    iucn: it.iucn,
    observations_count: it.observations_count,
    photo_url: it.photo_url,
    summary: it.summary || `Takson ${it.latin} (${it.group}) terverifikasi pada katalog fauna global.`,
    links: buildLinks(it.latin, it.name, it.taxon_id, it.wiki_url, it.gbif_key),
  }));

  searchCache.set(ckey, { ts: Date.now(), data: final });
  return final;
}

// --- Jurnal penelitian (OpenAlex: katalog terbuka >250 juta karya ilmiah, tanpa API key) ---
const journalCache = new Map();
function rebuildAbstract(inv) {
  if (!inv) return "";
  const words = [];
  for (const [w, pos] of Object.entries(inv)) for (const i of pos) words[i] = w;
  return words.filter(Boolean).join(" ");
}
async function searchJournals(q, limit = 5) {
  const clean = q.replace(/[/,;()].*/, "").replace(/spp\.?/g, "").trim() || q;
  const key = `${clean.toLowerCase()}:${limit}`;
  if (journalCache.has(key)) return journalCache.get(key);
  const fields = "id,title,publication_year,doi,cited_by_count,primary_location,authorships,open_access,abstract_inverted_index";
  const url = `https://api.openalex.org/works?filter=title_and_abstract.search:${encodeURIComponent(`"${clean}"`)},has_abstract:true&sort=relevance_score:desc&per_page=${limit}&select=${fields}&mailto=faunascan@example.org`;
  const data = await fetchJson(url, 6000);
  const items = (data?.results || []).map((w) => {
    const authors = (w.authorships || []).map((a) => a.author?.display_name).filter(Boolean);
    const abs = rebuildAbstract(w.abstract_inverted_index);
    return {
      title: w.title || "(tanpa judul)",
      year: w.publication_year || null,
      venue: w.primary_location?.source?.display_name || "",
      authors: authors.slice(0, 3).join(", ") + (authors.length > 3 ? " dkk." : ""),
      doi: w.doi || "",
      url: w.open_access?.oa_url || w.doi || w.primary_location?.landing_page_url || w.id,
      is_oa: Boolean(w.open_access?.is_oa),
      cited_by: w.cited_by_count || 0,
      abstract: abs.length > 700 ? abs.slice(0, 700).replace(/\s\S*$/, "") + "…" : abs,
    };
  });
  const out = { query: clean, source: "OpenAlex", count: data?.meta?.count || 0, items };
  journalCache.set(key, out);
  return out;
}

// --- Foto satwa yang benar-benar cocok dengan spesiesnya ---
// Pencarian teks iNaturalist bersifat "mirip-mirip" (mis. Tinca tinca -> ikan wrasse, Pica pica -> burung pelatuk),
// jadi foto iNaturalist hanya dipakai bila nama latinnya cocok PERSIS; selain itu pakai foto artikel Wikipedia.
const BREED_HINT = /\b(dog|cat|breed|hound|terrier|spaniel|retriever|mastiff|sheepdog|pointer|setter|poodle|bulldog|collie|schnauzer|shepherd|husky|chihuahua)\b/i;
const TAXON_HINT = /\b(species|genus|family|order|subfamily|subspecies|bird|fish|ray|shark|snake|lizard|turtle|tortoise|frog|toad|salamander|newt|insect|beetle|butterfly|moth|spider|scorpion|crab|mollusc|snail|squid|octopus|jellyfish|mammal|primate|rodent|bat|whale|dolphin|deer|antelope|monkey|ape|cat|dog|bear|marsupial|amphibian|reptile|crocodil|worm|ant|bee|wasp|mosquito|tick|mite|coral|eel)\b/i;
const firstTaxon = (q) => String(q || "").split(/\s*[/,;(]\s*/)[0].replace(/\bspp?\.?$/i, "").trim();
const cleanCommon = (n) => String(n || "").replace(/\s*\(.*?\)\s*/g, " ").split("/")[0].trim();

async function wikiThumb(title, lang = "en") {
  if (!title) return null;
  const d = await fetchJson(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`, 3000);
  if (!d || d.type === "disambiguation") return null;
  const url = d.thumbnail?.source || "";
  return url ? { url, text: `${d.title || ""} ${d.description || ""}` } : null;
}

async function inatExactPhoto(taxon) {
  const d = await fetchJson(`https://api.inaturalist.org/v1/taxa?q=${encodeURIComponent(taxon)}&is_active=true&per_page=10`, 3500);
  const want = taxon.toLowerCase();
  const t = (d?.results || []).find((x) => (x.name || "").toLowerCase() === want && x.default_photo)
    || (d?.results || []).find((x) => (x.matched_term || "").toLowerCase() === want && x.default_photo);
  return t ? t.default_photo.medium_url || t.default_photo.square_url || "" : "";
}

async function resolveTaxonPhoto(latin, name) {
  const taxon = firstTaxon(latin);
  const common = cleanCommon(name);
  // Ras hewan peliharaan berbagi satu nama latin -> pakai artikel ras masing-masing
  if (/familiaris|\bcatus\b/i.test(latin) && common) {
    const kind = /catus/i.test(latin) ? "cat" : "dog";
    for (const title of [`${common} (${kind})`, common, `${common} ${kind}`]) {
      const w = await wikiThumb(title);
      if (w && BREED_HINT.test(w.text)) return { url: w.url, source: "wikipedia-breed" };
    }
  }
  if (taxon) {
    const url = await inatExactPhoto(taxon);
    if (url) return { url, source: "inaturalist" };
    const w = await wikiThumb(taxon);
    if (w && (taxon.includes(" ") || TAXON_HINT.test(w.text))) return { url: w.url, source: "wikipedia" };
  }
  if (common) {
    const w = await wikiThumb(common);
    if (w && TAXON_HINT.test(w.text)) return { url: w.url, source: "wikipedia" };
  }
  return { url: "", source: "none" };
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return jsonResp(204, {});

  const rawPath = event.path || "/";
  const path = rawPath.replace(/^\/\.netlify\/functions\/api/, "") || "/";
  const qs = event.queryStringParameters || {};
  const backendUrl = (process.env.FAUNASCAN_BACKEND_URL || "").replace(/\/$/, "");

  if (path.endsWith("/health")) {
    return jsonResp(200, {
      status: "ok",
      app: "FaunaScan",
      mode: backendUrl ? "netlify_proxy_bioclip2" : "netlify_serverless",
      model: backendUrl ? "bioclip2_remote" : "tfjs_mobilenetv2_browser",
      model_size_mb: 14.0,
      classes: ENCYCLOPEDIA.length,
      model_classes: ANIMAL_COUNT,
      encyclopedia_total: ENCYCLOPEDIA.length,
      pest_count: PEST_COUNT,
      venomous_count: VENOMOUS_COUNT,
      dangerous_count: DANGEROUS_COUNT,
      verified_count: 0,
      groups: GROUPS,
      group_counts: GROUP_COUNTS,
      crops: GROUPS,
      threshold: 0.5, // sama dengan BROWSER_THRESHOLD di app.js
    });
  }

  if (path.endsWith("/labels")) {
    const res = filterLocal({
      query: qs.q || "",
      group: qs.group || "",
      pestOnly: qs.pest_only === "true",
      danger: qs.danger || "",
      country: qs.country || "",
      includeExtended: qs.include_extended !== "false",
    });
    return jsonResp(200, res);
  }

  if (path.endsWith("/search") || path.endsWith("/deepsearch")) {
    const q = (qs.q || "").trim();
    if (q.length < 2) return jsonResp(400, { detail: "Parameter q minimal 2 karakter" });
    const limit = Math.min(20, Math.max(1, parseInt(qs.limit || "8", 10) || 8));
    const local = filterLocal({
      query: q,
      group: qs.group || "",
      pestOnly: qs.pest_only === "true",
      danger: qs.danger || "",
      country: qs.country || "",
      limit,
    });
    const external = await deepsearchExternal(q, limit);
    return jsonResp(200, {
      query: q,
      local,
      external,
      sources: ["local_kb", "inaturalist", "wikipedia_id", "wikipedia_en", "gbif"],
    });
  }

  if (path.endsWith("/journals")) {
    const q = (qs.q || "").trim();
    if (q.length < 3) return jsonResp(400, { detail: "Kata kunci minimal 3 huruf (nama latin lebih tepat)" });
    const limit = Math.min(8, Math.max(1, parseInt(qs.limit || "5", 10) || 5));
    return jsonResp(200, await searchJournals(q, limit));
  }

  if (path.endsWith("/taxon-photo")) {
    const q = (qs.q || "").trim();
    const name = (qs.name || "").trim();
    if (q.length < 2) return jsonResp(200, { query: q, url: "" });
    const key = `${q.toLowerCase()}|${name.toLowerCase()}`;
    if (photoCache.has(key)) return jsonResp(200, { query: q, ...photoCache.get(key) });
    const found = await resolveTaxonPhoto(q, name);
    photoCache.set(key, found);
    return jsonResp(200, { query: q, ...found });
  }

  if (path.endsWith("/verify") && event.httpMethod === "POST") {
    let body;
    try {
      body = JSON.parse(event.body || "{}");
    } catch {
      return jsonResp(400, { detail: "Body JSON tidak valid" });
    }
    const name = (body.name || "").trim();
    if (name.length < 2) return jsonResp(400, { detail: "Nama hewan minimal 2 karakter" });
    // Hanya terima kecocokan pada nama/latin, bukan sekadar kata di teks fakta/habitat hewan lain.
    const qNorm = (body.latin || name).toLowerCase();
    const localMatch = filterLocal({ query: body.latin || name, limit: 10 }).find(
      (l) => l.name.toLowerCase().includes(qNorm) || (l.name_en || "").toLowerCase().includes(qNorm) || l.latin.toLowerCase().includes(qNorm)
    );
    let ext = null;
    if (!localMatch) {
      const extHits = await deepsearchExternal(body.latin || name, 1);
      ext = extHits[0] || null;
    }
    const item = localMatch || {
      id: `verified_${Date.now()}`,
      name,
      name_en: name,
      latin: body.latin || ext?.latin || name,
      group: body.group || ext?.group || "Mamalia",
      class_latin: body.group || ext?.group || "Animalia",
      iucn: body.iucn || ext?.iucn || "Terverifikasi Pengguna",
      is_pest: Boolean(body.is_pest),
      pest_type: body.pest_type || "-",
      countries: body.countries || [],
      is_dangerous: Boolean(body.is_dangerous),
      is_venomous: Boolean(body.is_venomous),
      danger_level: body.danger_level || "Aman / Umum",
      danger_detail: body.danger_detail || "-",
      habitat: body.habitat || "Lihat referensi iNaturalist / National Geographic",
      diet: body.diet || "Lihat referensi zoologi",
      fact: body.summary || ext?.summary || `Diverifikasi sebagai ${name}.`,
      advice: body.advice || "Diverifikasi pengguna. Di mode Netlify, ciri visual foto disimpan di memori verifikasi browser ini.",
      sources: "Verifikasi Pengguna + DeepSearch (Netlify Serverless)",
    };
    return jsonResp(200, {
      ...item,
      label: item.name,
      scan_id: body.scan_id || `ver_${Date.now()}`,
      verified_match: true,
      recognized: true,
      confidence: 1.0,
      animal_mass: 1.0,
      links: buildLinks(item.latin, item.name),
      top3: [{ label: item.name, group: item.group, latin: item.latin, iucn: item.iucn, confidence: 1.0 }],
      preprocess_ms: 0,
      inference_ms: 0,
      total_ms: 0,
    });
  }

  if (path.endsWith("/stats")) {
    return jsonResp(200, { total: 0, per_class: {}, per_group: {}, avg_latency_ms: 0, recent: [] });
  }

  if (path.endsWith("/predict") && event.httpMethod === "POST") {
    if (backendUrl) {
      try {
        const rawBuf = event.isBase64Encoded ? Buffer.from(event.body || "", "base64") : Buffer.from(event.body || "", "utf8");
        const ct = event.headers["content-type"] || event.headers["Content-Type"] || "application/octet-stream";
        const m = (event.queryStringParameters || {}).model;
        const upstream = await fetch(`${backendUrl}/api/predict${m ? `?model=${encodeURIComponent(m)}` : ""}`, {
          method: "POST",
          headers: { "Content-Type": ct },
          body: rawBuf,
        });
        const text = await upstream.text();
        return {
          statusCode: upstream.status,
          headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" },
          body: text,
        };
      } catch (err) {
        return jsonResp(502, { detail: `Gagal menghubungi backend FastAPI: ${err.message}` });
      }
    }
    return jsonResp(200, { mode: "browser_tfjs", status: "use_client_model" });
  }

  return jsonResp(404, { detail: `Endpoint tidak ditemukan: ${path}` });
};
