// FaunaScan Web Dashboard – Model FaunaScan INT8 (onnxruntime-web / FastAPI) + MobileNetV2 ImageNet (TF.js) + Netlify Serverless
const $ = (id) => document.getElementById(id);
let API = (localStorage.getItem("faunascan_remote_api") || "").replace(/\/$/, "");
let SERVER_MODE = "unknown";
let selected = null;
let allLabels = [];
let activeGroup = "Semua";
let pestOnly = false;
let kbTimer = null;
let currentScanId = null;
let tfMobileNetPromise = null;
let customModelPromise = null;
const photoCache = {};
const localHistory = JSON.parse(localStorage.getItem("faunascan_history") || "[]");

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const GROUP_ICONS = {
  Mamalia: "🐯",
  Unggas: "🦅",
  Reptil: "🦎",
  Amfibi: "🐸",
  Ikan: "🦈",
  Invertebrata: "🦋",
  Tumbuhan: "🌿",
};

const GROUP_FALLBACK_PHOTOS = {
  Mamalia: "/static/assets/photos/cat_orangutan.jpg",
  Unggas: "/static/assets/photos/cat_eagle.jpg",
  Reptil: "/static/assets/photos/cat_komodo.jpg",
  Amfibi: "/static/assets/photos/cat_frog.jpg",
  Ikan: "/static/assets/photos/cat_clownfish.jpg",
  Invertebrata: "/static/assets/photos/cat_monarch.jpg",
};

function iucnClass(status) {
  const s = (status || "").toLowerCase();
  if (s.includes("critically") || s.includes("endangered") || s.includes("extinct")) return "iucn-red";
  if (s.includes("vulnerable") || s.includes("near threatened")) return "iucn-amber";
  return "iucn-green";
}

function renderLinks(links) {
  if (!links) return "";
  const items = [
    ["NatGeo", links.natgeo],
    ["Jurnal (Scholar)", links.scholar],
    ["IUCN", links.iucn],
    ["GISD Invasif", links.gisd],
    ["GBIF", links.gbif],
    ["iNaturalist", links.inaturalist],
    ["Wikipedia", links.wikipedia],
  ].filter(([, u]) => Boolean(u));
  return `<div class="ext-links">${items
    .map(([label, url]) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>`)
    .join("")}</div>`;
}

function dangerBadgeHtml(item, extraClass = "") {
  if (!item.is_dangerous) return "";
  if (item.is_venomous) {
    return `<span class="venom-badge ${extraClass}">☠️ BERBISA (VENOMOUS)</span>`;
  }
  const lvl = (item.danger_level || "").toLowerCase();
  const label = lvl.includes("listrik")
    ? "⚡ KEJUTAN LISTRIK"
    : lvl.includes("beracun")
    ? "🧪 BERACUN (POISONOUS)"
    : lvl.includes("vektor")
    ? "🦟 VEKTOR PENYAKIT"
    : "⚠️ PREDATOR BERBAHAYA";
  return `<span class="danger-badge ${extraClass}">${label}</span>`;
}

function verifyButtonHtml(item) {
  if (!currentScanId) return "";
  const payload = encodeURIComponent(
    JSON.stringify({
      name: item.name,
      latin: item.latin || "",
      group: item.group || "",
      iucn: item.iucn || "Terverifikasi Pengguna",
      summary: item.summary || item.fact || "",
      is_pest: Boolean(item.is_pest),
      pest_type: item.pest_type || "-",
      countries: item.countries || [],
      is_dangerous: Boolean(item.is_dangerous),
      is_venomous: Boolean(item.is_venomous),
      danger_level: item.danger_level || "Aman / Umum",
      danger_detail: item.danger_detail || "-",
      habitat: item.habitat || "",
      diet: item.diet || "",
      advice: item.advice || "",
    })
  );
  return `<button type="button" class="verify-btn" data-verify="${payload}">✅ Verifikasi Hewan Ini</button>`;
}

function renderLocalCard(l, withVerify = false) {
  l = applyUserEdits(l);
  const fallback = GROUP_FALLBACK_PHOTOS[l.group] || "/static/assets/photos/hero_rhino.jpg";
  const initialSrc = photoCache[photoKey(l.latin, photoName(l))] || fallback;
  const statusBadge = l.is_dangerous
    ? dangerBadgeHtml(l, "kb-photo-status")
    : l.is_pest
    ? `<span class="pest-badge kb-photo-status">⚠️ HAMA</span>`
    : `<span class="iucn ${iucnClass(l.iucn)} kb-photo-status">${esc((l.iucn || "-").split(" (")[0])}</span>`;
  const pestInfo = l.is_pest
    ? `<p class="kb-meta pest-line"><b>Hama:</b> ${esc(l.pest_type)}<br/><b>Negara:</b> ${esc((l.countries || []).join(", "))}</p>`
    : l.countries && l.countries.length
    ? `<p class="kb-meta"><b>Wilayah:</b> ${esc(l.countries.join(", "))}</p>`
    : "";
  const dangerLine = l.is_dangerous
    ? `<p class="kb-meta pest-line"><b>Bahaya:</b> ${esc(l.danger_level)} — ${esc(l.danger_detail)}</p>`
    : "";
  return `
    <article class="kb-item ${l.is_pest ? "kb-pest" : l.is_dangerous ? "kb-danger" : ""}">
      <div class="kb-photo-wrap">
        <img class="kb-photo" src="${esc(initialSrc)}" data-taxon="${esc(l.latin)}" data-name="${esc(photoName(l))}" alt="${esc(l.name)}" loading="lazy" />
        <span class="badge kb-photo-badge">${GROUP_ICONS[l.group] || "🐾"} ${esc(l.group)}</span>
        ${statusBadge}
      </div>
      <div class="kb-body">
        <h3>${esc(l.name)}</h3>
        <div class="latin">${esc(l.latin)}</div>
        ${l.user_edited ? `<p class="kb-meta user-flag">✏️ Diperbarui sendiri${(l.user_notes || []).length ? ` · ${l.user_notes.length} catatan jurnal` : ""}</p>` : ""}
        ${dangerLine}
        ${pestInfo}
        <p class="kb-meta"><b>Habitat:</b> ${esc(l.habitat)}</p>
        <p class="kb-meta"><b>Diet:</b> ${esc(l.diet)}</p>
        <p class="kb-fact">${esc(l.fact)}</p>
        ${l.is_pest || l.is_dangerous ? `<p class="kb-ctrl"><b>Keselamatan / Penanganan:</b> ${esc(l.advice)}</p>` : ""}
        ${l.links ? renderLinks(l.links) : ""}
        ${withVerify ? verifyButtonHtml(l) : ""}
      </div>
    </article>`;
}

// Kunci cache foto = nama latin + nama Inggris (ras anjing/kucing berbagi satu nama latin).
const photoKey = (latin, name) => `${latin || ""}|${name || ""}`;
// Nama yang dikirim ke pencari foto: untuk ras anjing/kucing pakai nama ras lengkap (nama Indonesia tanpa
// "Anjing"/"Kucing"), karena name_en dari ImageNet sering terlalu pendek/ambigu ("Boxer", "Cairn", "Redbone").
// (Untuk ras kucing, name_en dari ImageNet sudah tepat: "Persian cat", "Siamese cat".)
const photoName = (item) =>
  /familiaris/i.test(item.latin || "") && /^anjing\s+/i.test(item.name || "")
    ? item.name.replace(/^anjing\s+/i, "")
    : item.name_en || "";
async function fetchSpeciesPhoto(latin, name) {
  const key = photoKey(latin, name);
  if (key in photoCache) return photoCache[key];
  try {
    const qs = new URLSearchParams({ q: latin });
    if (name) qs.set("name", name);
    const res = await (await fetch(`${API}/api/taxon-photo?${qs}`)).json();
    photoCache[key] = res.url || "";
  } catch {
    photoCache[key] = "";
  }
  return photoCache[key];
}

function hydrateCardPhotos(container) {
  const imgs = [...container.querySelectorAll("img.kb-photo[data-taxon]")];
  const queue = imgs.filter((img) => img.dataset.taxon);
  let idx = 0;
  async function worker() {
    while (idx < queue.length) {
      const img = queue[idx++];
      const url = await fetchSpeciesPhoto(img.dataset.taxon, img.dataset.name || "");
      if (url && img.isConnected) img.src = url;
    }
  }
  const concurrency = Math.min(4, queue.length);
  for (let i = 0; i < concurrency; i++) worker();
}

function renderExternalCard(item, withVerify = false) {
  const thumb = item.photo_url
    ? `<img class="ext-thumb" src="${esc(item.photo_url)}" alt="${esc(item.name)}" loading="lazy" />`
    : "";
  return `
    <article class="ext-card">
      ${thumb}
      <div class="ext-body">
        <div class="kb-top">
          <span class="badge">${GROUP_ICONS[item.group] || "🐾"} ${esc(item.group)}</span>
          <span class="iucn ${iucnClass(item.iucn)}">${esc(item.iucn || "Global Taxa")}</span>
        </div>
        <h4>${esc(item.name)}</h4>
        <div class="latin">${esc(item.latin)} · <small>${esc(item.source)}</small></div>
        <p class="kb-fact">${esc(item.summary)}</p>
        ${renderLinks(item.links)}
        ${withVerify ? verifyButtonHtml(item) : ""}
      </div>
    </article>`;
}

// --- Browser TensorFlow.js MobileNetV2 fallback untuk hosting Netlify Serverless ---
function loadExternalScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`Gagal memuat ${src}`));
    document.head.appendChild(s);
  });
}

async function getBrowserMobileNet() {
  if (!tfMobileNetPromise) {
    tfMobileNetPromise = (async () => {
      await loadExternalScript("https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.20.0/dist/tf.min.js");
      await loadExternalScript("https://cdn.jsdelivr.net/npm/@tensorflow-models/mobilenet@2.1.1/dist/mobilenet.min.js");
      return await window.mobilenet.load({ version: 2, alpha: 1.0 });
    })();
  }
  return tfMobileNetPromise;
}

// --- Model FaunaScan (hasil training kelompok): ONNX INT8 yang sama dengan Cloud API, CLI, dan Android ---
const ORT_VERSION = "1.22.0";
const CUSTOM_MODEL_URL = "/static/models/custom";

function selectedModel() {
  const el = document.querySelector('input[name="model"]:checked');
  return el ? el.value : "custom";
}

async function getCustomModel() {
  if (!customModelPromise) {
    customModelPromise = (async () => {
      await loadExternalScript(`https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/ort.min.js`);
      window.ort.env.wasm.wasmPaths = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
      window.ort.env.wasm.numThreads = 1;
      return window.FaunaScanModel.load(window.ort, CUSTOM_MODEL_URL);
    })().catch((err) => {
      customModelPromise = null; // izinkan mencoba lagi
      throw err;
    });
  }
  return customModelPromise;
}

// --- DaunScan: model penyakit daun PlantVillage 38 kelas (ONNX INT8), dimuat bila file modelnya tersedia ---
const DAUN_MODEL_URL = "/static/models/daun";
let daunModelPromise = null;

async function getDaunModel() {
  if (!daunModelPromise) {
    daunModelPromise = (async () => {
      await getCustomModel().catch(() => {}); // memastikan onnxruntime-web sudah dimuat
      if (!window.ort) {
        await loadExternalScript(`https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/ort.min.js`);
        window.ort.env.wasm.wasmPaths = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
        window.ort.env.wasm.numThreads = 1;
      }
      return window.FaunaScanModel.load(window.ort, DAUN_MODEL_URL);
    })().catch((err) => { daunModelPromise = null; throw err; });
  }
  return daunModelPromise;
}

async function checkDaunAvailable() {
  const opt = document.querySelector('input[name="model"][value="daun"]');
  if (!opt) return;
  const note = document.getElementById("daun-note");
  try {
    const res = await fetch(`${DAUN_MODEL_URL}/meta.json`, { cache: "no-store" });
    if (!res.ok) throw new Error(String(res.status));
    const meta = await res.json();
    opt.disabled = false;
    if (note) note.textContent = `${(meta.not_leaf_index ?? meta.num_total_outputs) || 38} kelas · 14 tanaman · INT8`;
  } catch {
    opt.disabled = true;
    if (opt.checked) document.querySelector('input[name="model"][value="custom"]').checked = true;
    if (note) note.textContent = "model belum dipasang";
  }
}

async function classifyDaunInBrowser(imgEl, t0) {
  const model = await getDaunModel();
  if (imgEl.decode) await imgEl.decode().catch(() => {});
  const r = await model.predictImage(imgEl, 3);
  const L = r.label;
  const top3 = r.top.map((t) => ({ label: t.label.name, group: t.label.not_leaf ? "-" : "Tumbuhan", latin: t.label.latin, iucn: "-", confidence: t.confidence }));
  const base = {
    scan_id: `daun_${Date.now()}`,
    verified_match: false,
    model: "daun",
    model_label: `DaunScan INT8 (${(model.modelBytes / 1e6).toFixed(2)} MB) di browser`,
    preprocess_ms: Math.round(r.preprocess_ms),
    inference_ms: Math.round(r.inference_ms),
    total_ms: Math.round(performance.now() - t0),
    threshold: r.threshold,
    confidence: r.confidence,
    top3,
    animal_mass: 1,
    is_dangerous: false,
    is_venomous: false,
    links: [],
  };
  if (L.not_leaf || !r.recognized) {
    const notLeaf = Boolean(L.not_leaf);
    return {
      ...base,
      class_id: "unknown",
      label: notLeaf ? "Bukan Foto Daun" : "Belum Yakin",
      name_en: "Not confident",
      group: "-",
      class_latin: "-",
      latin: "-",
      iucn: "-",
      is_pest: false,
      recognized: false,
      fact: notLeaf
        ? "DaunScan menilai foto ini bukan daun tanaman (misalnya satwa, benda, atau pemandangan)."
        : `Keyakinan ${(r.confidence * 100).toFixed(1)}% di bawah ambang ${(r.threshold * 100).toFixed(0)}%. Dugaan terdekat: ${L.name}.`,
      advice: "Foto satu helai daun dari dekat, dengan latar polos dan cahaya terang, lalu coba lagi. Model ini hanya mengenal 14 tanaman PlantVillage.",
      auto_search: { triggered: false, filename_query: "", local_results: [], external_results: [] },
    };
  }
  return {
    ...base,
    class_id: L.id,
    label: L.name,
    name_en: L.id.replace(/_+/g, " "),
    group: "Tumbuhan",
    crop: L.crop,
    class_latin: L.crop,
    latin: L.latin,
    iucn: L.healthy ? "Sehat" : "Penyakit",
    is_pest: false,
    is_disease: Boolean(L.is_disease),
    disease_crop: L.crop,
    pest_type: "-",
    countries: [],
    habitat: `Tanaman ${L.crop}`,
    diet: "-",
    fact: L.healthy ? `Daun ${L.crop.toLowerCase()} tampak sehat.` : `Gejala ${L.condition.toLowerCase()} pada ${L.crop.toLowerCase()}, disebabkan ${L.latin}.`,
    advice: L.advice,
    sources: L.sources,
    recognized: true,
  };
}

async function classifyCustomInBrowser(imgEl, filename, t0) {
  const model = await getCustomModel();
  if (imgEl.decode) await imgEl.decode().catch(() => {});
  const r = await model.predictImage(imgEl, 3);
  const scanId = `custom_${Date.now()}`;
  const toTop = (t) => ({
    label: t.label.name, group: t.label.group, latin: t.label.latin, iucn: t.label.iucn, confidence: t.confidence,
  });
  const top3 = r.top.map(toTop);
  const timing = {
    preprocess_ms: Math.round(r.preprocess_ms),
    inference_ms: Math.round(r.inference_ms),
    total_ms: Math.round(performance.now() - t0),
    threshold: r.threshold,
    model: "custom",
    model_label: `Model FaunaScan INT8 (${(model.modelBytes / 1e6).toFixed(2)} MB) di browser`,
  };
  if (r.recognized) {
    // Atribut bahaya/hama diambil dari ensiklopedia bila spesies yang sama ada di sana.
    const cat = allLabels.find((l) => normName(l.latin) === normName(r.label.latin)) || {};
    return browserResultFromItem({ ...cat, ...r.label, name_en: cat.name_en || r.label.name }, {
      scan_id: scanId,
      sources: `${r.label.sources || "National Geographic"} (Model FaunaScan, browser)`,
      animal_mass: 1,
      confidence: r.confidence,
      top3,
      ...timing,
    });
  }
  const hint = queryFromFilename(filename);
  const auto = { triggered: true, filename_query: hint, local_results: [], external_results: [] };
  try {
    if (hint.length >= 3) {
      const ds = await (await fetch(`${API}/api/deepsearch?q=${encodeURIComponent(hint)}&limit=4`)).json();
      auto.local_results = ds.local || [];
      auto.external_results = ds.external || [];
    }
  } catch { /* abaikan */ }
  return {
    scan_id: scanId,
    verified_match: false,
    class_id: "unknown",
    label: "Belum Dikenali",
    name_en: "Not recognized",
    group: "-",
    suspected_group: r.label.group,
    suspected_group_conf: r.confidence,
    class_latin: "-",
    latin: "-",
    iucn: "-",
    is_pest: false,
    is_dangerous: false,
    is_venomous: false,
    fact: `Keyakinan model ${(r.confidence * 100).toFixed(1)}% di bawah ambang ${(r.threshold * 100).toFixed(0)}%. Dugaan terdekat: ${r.label.name} (${r.label.latin}). Model ini hanya mengenal 36 spesies; coba model MobileNetV2 ImageNet atau DeepSearch.`,
    advice: "Ketik nama hewan yang benar lalu klik Verifikasi, atau pilih model MobileNetV2 ImageNet (398 kelas) dan analisis ulang.",
    recognized: false,
    animal_mass: 1,
    confidence: r.confidence,
    top3,
    auto_search: auto,
    ...timing,
  };
}

// Hanya pencocokan persis (nama dinormalisasi). Pencocokan substring sebelumnya membuat benda
// non-hewan ikut dikenali sebagai satwa, mis. "beer bottle" -> Lebah ("bee"), "hammer" -> Hiu Martil.
const normName = (s) => String(s || "").toLowerCase().replace(/[\s_-]+/g, "");

function matchClassNameToCatalog(className) {
  const parts = String(className || "").split(",").map(normName).filter(Boolean);
  // Kelas ImageNet hanya dipetakan ke 398 entri bawaan model (yang memiliki "index"), bukan entri tambahan.
  const modelLabels = allLabels.filter((l) => Number.isInteger(l.index));
  for (const p of parts) {
    const exact = modelLabels.find(
      (l) => normName(l.name_en) === p || normName(l.latin) === p || normName(l.name) === p
    );
    if (exact) return exact;
  }
  return null;
}

// --- Mode Browser AI (Netlify) ---
// Ambang dinaikkan dari 0.22 ke 0.50: MobileNetV2 hanya mengenal 1000 kelas ImageNet, jadi spesies yang
// tidak ada di daftarnya (mis. ikan bawal) dulu dipaksa menjadi kelas termirip (mis. "Ikan Mas Koki" 29%).
// Tebakan lemah kini diarahkan ke panel "Belum Dikenali" -> DeepSearch -> Verifikasi.
const BROWSER_THRESHOLD = 0.5;
// Memori verifikasi di browser: embedding MobileNetV2 dari foto yang diverifikasi pengguna disimpan di
// localStorage, lalu dicocokkan (cosine similarity) pada pemindaian berikutnya.
const VERIFIED_KEY = "faunascan_verified_browser";
const VERIFIED_MIN_COS = 0.8;
const VERIFIED_MAX = 60;
const browserScanEmb = new Map(); // scan_id -> embedding foto terakhir (untuk disimpan saat diverifikasi)
const GENERIC_FILE_WORDS = new Set(["img", "image", "photo", "foto", "gambar", "pic", "dsc", "pxl", "screenshot",
  "whatsapp", "wa", "download", "unduhan", "sample", "file", "untitled", "hewan", "animal", "jpeg", "jpg", "png", "webp"]);

function loadVerifiedBrowser() {
  try {
    return JSON.parse(localStorage.getItem(VERIFIED_KEY) || "[]");
  } catch {
    return [];
  }
}

function saveVerifiedBrowser(list) {
  try {
    localStorage.setItem(VERIFIED_KEY, JSON.stringify(list.slice(-VERIFIED_MAX)));
    return true;
  } catch {
    return false; // kuota penuh / mode privat
  }
}

async function browserEmbedding(model, imgEl) {
  const t = model.infer(imgEl, true);
  const v = Array.from(await t.data());
  t.dispose();
  const n = Math.hypot(...v) || 1;
  return v.map((x) => Math.round((x / n) * 1e4) / 1e4);
}

function cosine(a, b) {
  let s = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) s += a[i] * b[i];
  return s;
}

function queryFromFilename(filename) {
  const words = String(filename || "")
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w.length >= 3 && !GENERIC_FILE_WORDS.has(w));
  return words.slice(0, 4).join(" ");
}

function browserResultFromItem(it, extra) {
  return {
    verified_match: false,
    class_id: it.id,
    label: it.name,
    name_en: it.name_en || it.name,
    group: it.group,
    crop: it.group,
    class_latin: it.class_latin || it.group,
    latin: it.latin,
    iucn: it.iucn,
    is_pest: Boolean(it.is_pest),
    pest_type: it.pest_type || "-",
    countries: it.countries || [],
    is_dangerous: Boolean(it.is_dangerous),
    is_venomous: Boolean(it.is_venomous),
    danger_level: it.danger_level || "Aman / Umum",
    danger_detail: it.danger_detail || "-",
    habitat: it.habitat,
    diet: it.diet,
    fact: it.fact,
    advice: it.advice,
    links: it.links,
    recognized: true,
    threshold: BROWSER_THRESHOLD,
    preprocess_ms: 5,
    ...extra,
  };
}

async function classifyInBrowser(imgEl, filename, t0) {
  const model = await getBrowserMobileNet();
  // Pastikan foto pratinjau sudah selesai dimuat sebelum diklasifikasi (mencegah race pada tombol foto uji).
  if (imgEl.decode) await imgEl.decode().catch(() => {});
  const preds = await model.classify(imgEl, 5);
  const scanId = `netlify_${Date.now()}`;
  let emb = null;
  try {
    emb = await browserEmbedding(model, imgEl);
    browserScanEmb.clear();
    browserScanEmb.set(scanId, emb);
  } catch { /* embedding opsional */ }

  const matched = [];
  for (const pr of preds) {
    const entry = matchClassNameToCatalog(pr.className);
    if (entry) matched.push({ entry, prob: pr.probability, raw: pr.className });
  }
  const inferMs = Math.round(performance.now() - t0);
  const animalMass = matched.reduce((s, m) => s + m.prob, 0);
  const top = matched[0];
  const top3 = matched.slice(0, 3).map((m) => ({
    label: m.entry.name,
    group: m.entry.group,
    latin: m.entry.latin,
    iucn: m.entry.iucn,
    confidence: m.prob,
  }));

  // 1) Memori verifikasi pengguna di browser ini (prioritas utama bila sangat mirip secara visual)
  if (emb) {
    let best = null;
    for (const v of loadVerifiedBrowser()) {
      const c = cosine(emb, v.emb || []);
      if (!best || c > best.c) best = { c, v };
    }
    if (best && best.c >= VERIFIED_MIN_COS) {
      const it = best.v.item;
      return browserResultFromItem(it, {
        scan_id: scanId,
        verified_match: true,
        sources: `${it.sources || "Verifikasi Pengguna"} (memori verifikasi browser)`,
        animal_mass: 1.0,
        confidence: best.c,
        top3: [{ label: it.name, group: it.group, latin: it.latin, iucn: it.iucn, confidence: best.c }, ...top3.slice(0, 2)],
        inference_ms: inferMs,
        total_ms: inferMs,
      });
    }
  }

  // 2) Kelas ImageNet dengan keyakinan cukup tinggi
  if (top && top.prob >= BROWSER_THRESHOLD) {
    const it = top.entry;
    return browserResultFromItem(it, {
      scan_id: scanId,
      sources: `${it.sources || "National Geographic"} (Netlify Browser AI)`,
      animal_mass: animalMass,
      confidence: top.prob,
      top3,
      inference_ms: inferMs,
      total_ms: inferMs,
    });
  }

  // 3) Belum dikenali -> dugaan kelompok + DeepSearch otomatis dari nama file (bila bermakna)
  const groupTotals = {};
  for (const m of matched) groupTotals[m.entry.group] = (groupTotals[m.entry.group] || 0) + m.prob;
  const [suspGroup, suspProb] = Object.entries(groupTotals).sort((a, b) => b[1] - a[1])[0] || ["-", 0];
  // MobileNet sering ragu pada foto satwa liar (pose/sudut tak biasa), jadi ambang "hewan" dibuat longgar.
  // Label "Bukan Hewan" dihindari: lebih aman menyebut "Belum Dikenali" daripada menyangkal foto hewan.
  const isAnimal = animalMass >= 0.12;

  const hint = queryFromFilename(filename);
  const auto = { triggered: true, filename_query: hint, local_results: [], external_results: [] };
  try {
    if (hint.length >= 3) {
      const ds = await (await fetch(`${API}/api/deepsearch?q=${encodeURIComponent(hint)}&limit=4`)).json();
      auto.local_results = ds.local || [];
      auto.external_results = ds.external || [];
    }
  } catch { /* abaikan */ }

  return {
    scan_id: scanId,
    verified_match: false,
    class_id: "unknown",
    label: isAnimal ? "Hewan Belum Dikenali" : "Belum Dikenali",
    name_en: isAnimal ? "Unidentified Animal" : "Unidentified (mungkin bukan hewan)",
    group: isAnimal ? suspGroup : "-",
    suspected_group: isAnimal ? suspGroup : "-",
    suspected_group_conf: animalMass > 0 ? suspProb / animalMass : 0,
    class_latin: "-",
    latin: "-",
    iucn: "-",
    is_pest: false,
    is_dangerous: false,
    is_venomous: false,
    advice: "Ketik nama hewan yang benar (mis. ikan bawal) lalu klik Verifikasi — browser ini akan mengingatnya untuk foto serupa berikutnya.",
    recognized: false,
    animal_mass: animalMass,
    threshold: BROWSER_THRESHOLD,
    confidence: top ? top.prob : preds[0]?.probability || 0,
    top3,
    auto_search: auto,
    preprocess_ms: 5,
    inference_ms: inferMs,
    total_ms: inferMs,
  };
}

function recordLocalStat(res, fname) {
  localHistory.unshift({
    time: new Date().toISOString().replace("T", " ").slice(0, 19),
    file: fname || "foto.jpg",
    label: res.label,
    group: res.group,
    confidence: res.confidence,
    total_ms: res.total_ms || 0,
  });
  if (localHistory.length > 50) localHistory.length = 50;
  localStorage.setItem("faunascan_history", JSON.stringify(localHistory));
}

async function submitVerify(payloadObj) {
  if (!currentScanId) return;
  const body = { scan_id: currentScanId, ...payloadObj };
  const t0 = performance.now();
  try {
    const res = await fetch(`${API}/api/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error((await res.json()).detail || res.statusText);
    const verifiedRes = await res.json();
    // Mode Netlify: simpan embedding foto + profil hewan ke memori verifikasi browser
    const emb = browserScanEmb.get(body.scan_id);
    if (emb) {
      const keep = ["id", "name", "name_en", "latin", "group", "class_latin", "iucn", "is_pest", "pest_type", "countries",
        "is_dangerous", "is_venomous", "danger_level", "danger_detail", "habitat", "diet", "fact", "advice", "sources", "links"];
      const item = Object.fromEntries(keep.map((k) => [k, verifiedRes[k]]));
      item.label = item.name = verifiedRes.label || verifiedRes.name;
      const list = loadVerifiedBrowser();
      list.push({ emb, item, ts: Date.now() });
      if (saveVerifiedBrowser(list)) {
        verifiedRes.advice = `Tersimpan di memori verifikasi browser ini (${Math.min(list.length, VERIFIED_MAX)} foto). Foto ${item.name} yang mirip akan langsung dikenali.`;
        verifiedRes.verified_count = Math.min(list.length, VERIFIED_MAX);
      }
      browserScanEmb.delete(body.scan_id);
    }
    recordLocalStat(verifiedRes, "verifikasi");
    renderResult(verifiedRes, performance.now() - t0);
    loadInfo();
    loadStats();
  } catch (err) {
    alert("Gagal memverifikasi: " + err.message);
  }
}

function bindVerifyButtons(container) {
  if (!container) return;
  container.querySelectorAll(".verify-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const obj = JSON.parse(decodeURIComponent(btn.dataset.verify));
      btn.disabled = true;
      btn.textContent = "Menyimpan verifikasi…";
      submitVerify(obj);
    });
  });
}

async function loadInfo() {
  try {
    const h = await (await fetch(`${API}/api/health`)).json();
    SERVER_MODE = h.mode || "unknown";
    const verCount = h.verified_count || (SERVER_MODE === "netlify_serverless" ? loadVerifiedBrowser().length : 0);
    const ver = verCount ? ` · ${verCount} terverifikasi` : "";
    const tag = h.custom_model ? "Model FaunaScan INT8 (server)" : SERVER_MODE === "netlify_serverless" ? "Model FaunaScan INT8 (browser)" : "MobileNetV2";
    $("model-info").textContent = `${tag} · ${h.encyclopedia_total || h.classes} satwa (${h.venomous_count || 0} berbisa · ${h.pest_count || 0} hama${ver})`;
    if ($("spot-danger-count") && h.dangerous_count) {
      $("spot-danger-count").textContent = `${h.venomous_count || 0} berbisa · ${h.dangerous_count} berbahaya`;
    }
    const counts = h.group_counts || {};
    $("group-pills").innerHTML = (h.groups || [])
      .map((g) => `<span class="gpill">${GROUP_ICONS[g] || "🐾"} ${esc(g)} (${counts[g] || 0})</span>`)
      .join("");
    buildTabs(["Semua", ...(h.groups || [])]);
  } catch {
    SERVER_MODE = "static_only";
    $("model-info").textContent = "Mode Statis · Browser AI";
  }
}

function buildTabs(groups) {
  $("kb-tabs").innerHTML = groups
    .map(
      (g) =>
        `<button type="button" class="tab ${g === activeGroup ? "active" : ""}" data-group="${esc(g)}">${
          g === "Semua" ? "🌍 Semua" : `${GROUP_ICONS[g] || "🐾"} ${esc(g)}`
        }</button>`
    )
    .join("");
  $("kb-tabs").querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeGroup = btn.dataset.group;
      buildTabs(groups);
      renderKB();
    });
  });
}

async function loadLabels() {
  try {
    const r = await fetch(`${API}/api/labels?include_extended=true`);
    if (r.ok) {
      allLabels = await r.json();
      renderKB();
      return;
    }
  } catch { /* fallback statis di bawah */ }
  try {
    allLabels = await (await fetch("/static/data/encyclopedia.json")).json();
    renderKB();
  } catch {
    $("kb-grid").innerHTML = `<p class="muted">Gagal memuat katalog satwa.</p>`;
  }
}

async function runDeepSearch(query, targetEl, withVerify = false) {
  const q = (query || "").trim();
  if (q.length < 2) {
    targetEl.innerHTML = `<p class="muted">Ketik minimal 2 huruf untuk melakukan DeepSearch.</p>`;
    return;
  }
  targetEl.innerHTML = `<p class="muted">🔬 Menjalankan DeepSearch paralel untuk "${esc(q)}" (Basis Lokal + iNaturalist + Wikipedia ID/EN + GBIF)…</p>`;
  try {
    const country = $("kb-country") ? $("kb-country").value : "Semua";
    const params = new URLSearchParams({ q, limit: "8" });
    if (pestOnly && !withVerify) params.set("pest_only", "true");
    if (country && country !== "Semua" && !withVerify) params.set("country", country);
    const res = await (await fetch(`${API}/api/deepsearch?${params.toString()}`)).json();
    const local = res.local || [];
    const ext = res.external || [];
    if (!local.length && !ext.length) {
      targetEl.innerHTML = `
        <div class="auto-box">
          <p class="muted">Tidak ditemukan di basis lokal maupun API global untuk "<b>${esc(q)}</b>".</p>
          ${withVerify && currentScanId ? `<button type="button" class="verify-btn" data-verify="${encodeURIComponent(JSON.stringify({ name: q }))}">✅ Tetap Verifikasi sebagai "${esc(q)}"</button>` : ""}
          ${renderLinks({
            natgeo: `https://www.nationalgeographic.com/search?q=${encodeURIComponent(q)}`,
            scholar: `https://scholar.google.com/scholar?q=${encodeURIComponent(q)}`,
            gisd: `https://www.iucngisd.org/gisd/search.php?search_value=${encodeURIComponent(q)}`,
            gbif: `https://www.gbif.org/species/search?q=${encodeURIComponent(q)}`,
            wikipedia: `https://id.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(q)}`,
          })}
        </div>`;
      bindVerifyButtons(targetEl);
      return;
    }
    const localHtml = local.length
      ? `<div class="sub-head">Hasil Basis Lokal &amp; Hama Global (${local.length})</div><div class="kb-grid">${local
          .slice(0, 6)
          .map((l) => renderLocalCard(l, withVerify))
          .join("")}</div>`
      : "";
    const extHtml = ext.length
      ? `<div class="sub-head">Hasil DeepSearch Global (iNaturalist + Wikipedia ID/EN + GBIF)</div><div class="ext-grid">${ext
          .map((it) => renderExternalCard(it, withVerify))
          .join("")}</div>`
      : "";
    targetEl.innerHTML = `<div class="live-wrap">${localHtml}${extHtml}</div>`;
    hydrateCardPhotos(targetEl);
    bindVerifyButtons(targetEl);
  } catch (err) {
    targetEl.innerHTML = `<p class="muted">DeepSearch gagal: ${esc(err.message)}</p>`;
  }
}

function renderKB() {
  const q = ($("kb-search").value || "").trim().toLowerCase();
  const country = ($("kb-country") ? $("kb-country").value : "Semua").toLowerCase();
  const danger = ($("kb-danger") ? $("kb-danger").value : "Semua").toLowerCase();
  const filtered = allLabels.filter((l) => {
    const okGroup = activeGroup === "Semua" || l.group === activeGroup;
    if (!okGroup) return false;
    if (pestOnly && !l.is_pest) return false;
    if (danger !== "semua") {
      if (danger === "dangerous" && !l.is_dangerous) return false;
      else if (danger === "venomous" && !l.is_venomous) return false;
      else if (danger === "poisonous" && !(l.danger_level || "").toLowerCase().includes("beracun")) return false;
      else if (danger === "predator" && !(l.danger_level || "").toLowerCase().includes("predator")) return false;
      else if (danger === "vector" && !(l.danger_level || "").toLowerCase().includes("vektor")) return false;
    }
    if (country !== "semua") {
      const cMatch =
        (l.countries || []).some((c) => c.toLowerCase().includes(country)) ||
        (l.habitat || "").toLowerCase().includes(country) ||
        (l.fact || "").toLowerCase().includes(country);
      if (!cMatch) return false;
    }
    if (!q) return true;
    const countriesStr = (l.countries || []).join(" ").toLowerCase();
    const hay = `${l.name} ${l.name_en || ""} ${l.latin} ${l.pest_type || ""} ${l.danger_level || ""} ${l.danger_detail || ""} ${countriesStr} ${l.habitat || ""} ${l.fact || ""}`.toLowerCase();
    const tokens = q.split(/\s+/).filter(Boolean);
    return tokens.every((t) => hay.includes(t));
  });

  const sorted = [...filtered].sort(
    (a, b) =>
      Number(Boolean(b.is_venomous)) - Number(Boolean(a.is_venomous)) ||
      Number(Boolean(b.is_dangerous)) - Number(Boolean(a.is_dangerous)) ||
      Number(Boolean(b.is_pest)) - Number(Boolean(a.is_pest))
  );
  const shown = sorted.slice(0, 12);
  if (!shown.length) {
    $("kb-grid").innerHTML = `<p class="muted">Tidak ada di katalog lokal — menjalankan DeepSearch otomatis ke iNaturalist, Wikipedia ID/EN &amp; GBIF…</p>`;
    clearTimeout(kbTimer);
    if (q.length >= 2) {
      kbTimer = setTimeout(() => runDeepSearch(q, $("kb-live"), false), 300);
    }
    return;
  }
  $("kb-live").innerHTML = "";
  $("kb-grid").innerHTML =
    shown.map((l) => renderLocalCard(l, false)).join("") +
    (filtered.length > 12
      ? `<p class="muted wide-note">Menampilkan 12 dari ${filtered.length} entri lokal. Ketik kata kunci atau klik "🔬 DeepSearch" untuk menelusuri seluruh spesies dunia.</p>`
      : "");
  hydrateCardPhotos($("kb-grid"));
}

$("kb-search").addEventListener("input", renderKB);
$("kb-search").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    runDeepSearch($("kb-search").value, $("kb-live"), false);
  }
});
$("kb-country").addEventListener("change", renderKB);
$("kb-danger").addEventListener("change", renderKB);
$("kb-pest-btn").addEventListener("click", () => {
  pestOnly = !pestOnly;
  $("kb-pest-btn").classList.toggle("active", pestOnly);
  renderKB();
});
$("kb-live-btn").addEventListener("click", () => runDeepSearch($("kb-search").value, $("kb-live"), false));

document.querySelectorAll(".quick-danger").forEach((el) => {
  el.addEventListener("click", () => {
    activeGroup = "Semua";
    pestOnly = false;
    $("kb-pest-btn").classList.remove("active");
    if ($("kb-danger")) $("kb-danger").value = el.dataset.danger || "venomous";
    $("kb-search").value = "";
    buildTabs(["Semua", ...Object.keys(GROUP_ICONS)]);
    renderKB();
  });
});

document.querySelectorAll(".quick-filter").forEach((el) => {
  el.addEventListener("click", () => {
    const grp = el.dataset.group || "Semua";
    activeGroup = grp;
    pestOnly = false;
    $("kb-pest-btn").classList.remove("active");
    if ($("kb-danger")) $("kb-danger").value = "Semua";
    $("kb-search").value = "";
    buildTabs(["Semua", ...Object.keys(GROUP_ICONS)]);
    renderKB();
  });
});

document.querySelectorAll(".quick-pest").forEach((el) => {
  el.addEventListener("click", () => {
    activeGroup = "Semua";
    pestOnly = true;
    $("kb-pest-btn").classList.add("active");
    $("kb-search").value = "";
    buildTabs(["Semua", ...Object.keys(GROUP_ICONS)]);
    renderKB();
  });
});

document.querySelectorAll(".quick-search").forEach((el) => {
  el.addEventListener("click", () => {
    const q = el.dataset.q || "";
    activeGroup = "Semua";
    pestOnly = false;
    $("kb-pest-btn").classList.remove("active");
    $("kb-search").value = q;
    renderKB();
    runDeepSearch(q, $("kb-live"), false);
  });
});

function choose(file) {
  if (!file || !file.type.startsWith("image/")) return;
  selected = file;
  $("preview").src = URL.createObjectURL(file);
  $("preview").hidden = false;
  $("drop-text").hidden = true;
  $("btn").disabled = false;
}

$("file").addEventListener("change", (e) => choose(e.target.files[0]));
// Kamera dipisah dari galeri: atribut capture memaksa HP langsung membuka kamera.
$("file-camera").addEventListener("change", (e) => choose(e.target.files[0]));
const drop = $("drop");
["dragenter", "dragover"].forEach((ev) =>
  drop.addEventListener(ev, (e) => {
    e.preventDefault();
    drop.classList.add("over");
  })
);
["dragleave", "drop"].forEach((ev) =>
  drop.addEventListener(ev, (e) => {
    e.preventDefault();
    drop.classList.remove("over");
  })
);
drop.addEventListener("drop", (e) => choose(e.dataTransfer.files[0]));

async function analyzeSelected() {
  if (!selected) return;
  $("btn").disabled = true;
  $("btn").textContent = "Menganalisis & DeepSearch…";
  const fd = new FormData();
  fd.append("file", selected);
  const t0 = performance.now();
  try {
    let r = null;
    if (SERVER_MODE !== "static_only" && selectedModel() !== "daun") {
      try {
        const res = await fetch(`${API}/api/predict?model=${selectedModel()}`, { method: "POST", body: fd });
        if (res.ok) {
          const data = await res.json();
          if (data.mode !== "browser_tfjs") r = data;
        }
      } catch { /* fallback browser */ }
    }
    if (!r) {
      $("btn").textContent = "Memuat model Browser AI…";
      r = selectedModel() === "daun"
        ? await classifyDaunInBrowser($("preview"), t0)
        : selectedModel() === "custom"
        ? await classifyCustomInBrowser($("preview"), selected.name, t0)
        : await classifyInBrowser($("preview"), selected.name, t0);
      recordLocalStat(r, selected.name);
    }
    if (window.FaunaMonitor) {
      r = window.FaunaMonitor.enrich(r);
      window.FaunaMonitor.record(r, selected.name);
    }
    currentScanId = r.scan_id || null;
    renderResult(r, performance.now() - t0);
    loadStats();
  } catch (err) {
    $("result").innerHTML = `<p style="color:var(--red)">Gagal: ${esc(err.message)}</p>`;
  } finally {
    $("btn").disabled = false;
    $("btn").textContent = "Analisis Foto Satwa →";
  }
}

$("btn").addEventListener("click", analyzeSelected);

document.querySelectorAll(".sample-btn").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const src = btn.dataset.src;
    const fname = btn.dataset.name || "sample.jpg";
    const resp = await fetch(src);
    const blob = await resp.blob();
    const file = new File([blob], fname, { type: blob.type || "image/jpeg" });
    choose(file);
    await analyzeSelected();
  });
});

function renderAutoSearchSection(r) {
  const auto = r.auto_search || {};
  const ext = auto.external_results || [];
  const loc = auto.local_results || [];
  const fnHint = auto.filename_query
    ? `<p class="muted">🔎 Kata kunci otomatis dari nama file: <b>${esc(auto.filename_query)}</b></p>`
    : "";

  const localHtml = loc.length
    ? `<div class="sub-head">Kecocokan Basis Lokal &amp; Hama Global</div>${loc
        .map(
          (l) => `<div class="auto-local"><b>${esc(l.name)}</b> (<i>${esc(l.latin)}</i> · ${esc(l.group)}${l.is_pest ? ` · ⚠️ ${esc(l.pest_type)}` : ""})<br/><small>${esc(l.fact)}</small>${renderLinks(l.links)}${verifyButtonHtml(l)}</div>`
        )
        .join("")}`
    : "";

  const extHtml = ext.length
    ? `<div class="sub-head">Hasil DeepSearch Otomatis (Klik Verifikasi jika cocok!)</div><div class="ext-grid">${ext
        .map((it) => renderExternalCard(it, true))
        .join("")}</div>`
    : `<p class="muted">Belum ada kecocokan otomatis langsung; ketik nama hewan di bawah untuk mencari &amp; memverifikasi.</p>`;

  const chips = (r.top3 || [])
    .map(
      (t) =>
        `<button type="button" class="chip-btn" data-q="${esc(t.latin)}">🔬 Cari ${esc(t.label)}</button>`
    )
    .join("");

  const vis = auto.visual_search_links || {};
  return `
    <div class="auto-box">
      <div class="auto-title">✅ Verifikasi &amp; DeepSearch Otomatis Hewan Ini</div>
      ${fnHint}
      <div class="inline-search">
        <input type="search" id="unknown-q" placeholder="Verifikasi/cari hewan apa ini (mis. kucing, kuskus, ikan sapu-sapu)…" value="${esc(auto.filename_query || "")}" />
        <button type="button" id="unknown-btn" class="btn-inline">Cari</button>
        <button type="button" id="unknown-verify-btn" class="btn-verify-inline">✅ Verifikasi</button>
      </div>
      <div class="chips-row">${chips}</div>
      ${localHtml}
      ${extHtml}
      <div id="unknown-live"></div>
      <div class="vis-links">Pencarian visual / basis invasif luar:
        <a href="${esc(vis.google_lens || "https://lens.google.com/")}" target="_blank" rel="noopener noreferrer">Google Lens ↗</a> ·
        <a href="${esc(vis.inaturalist_explore || "https://www.inaturalist.org/observations")}" target="_blank" rel="noopener noreferrer">iNaturalist ↗</a> ·
        <a href="${esc(vis.natgeo_animals || "https://www.nationalgeographic.com/animals")}" target="_blank" rel="noopener noreferrer">NatGeo ↗</a> ·
        <a href="${esc(vis.iucn_gisd || "https://www.iucngisd.org/gisd/")}" target="_blank" rel="noopener noreferrer">IUCN GISD ↗</a>
      </div>
    </div>`;
}

function modelLabel(r) {
  if (r.model_label) return r.model_label;
  if (r.model === "custom") return `Model FaunaScan INT8 (${r.model_name || "server"})`;
  if (r.model === "imagenet") return "MobileNetV2 ImageNet (server)";
  return "MobileNetV2 ImageNet di browser";
}

function renderResult(r, roundTrip) {
  if (r.recognized) r = applyUserEdits(r);
  const pct = (v) => (v * 100).toFixed(1) + "%";
  const groupHint =
    !r.recognized && r.suspected_group && r.suspected_group !== "-"
      ? ` Kemungkinan kelompok: <b>${GROUP_ICONS[r.suspected_group] || "🐾"} ${esc(r.suspected_group)} (${pct(r.suspected_group_conf || 0)})</b>.`
      : "";
  const lowConf = !r.recognized && r.model === "daun"
    ? `<p class="muted">⚠️ ${esc(r.fact)} ${esc(r.advice)}</p>`
    : !r.recognized
    ? `<p class="muted">⚠️ Belum terkonfirmasi otomatis (keyakinan spesies ${pct(r.confidence)}${r.model === "custom" || r.model === "daun" ? ` di bawah ambang ${pct(r.threshold || 0)}` : `, skor domain fauna <b>${pct(r.animal_mass || 0)}</b>`}).${r.model === "daun" ? " DaunScan hanya mengenal 38 kondisi daun dari 14 tanaman." : r.model === "custom" ? " Model FaunaScan hanya mengenal 36 spesies; coba juga model MobileNetV2 ImageNet." : groupHint} Klik <b>✅ Verifikasi Hewan Ini</b> pada kandidat di bawah atau ketik namanya agar sistem langsung mempelajarinya.</p>`
    : r.verified_match
    ? `<p class="verified-note">✅ Teridentifikasi melalui <b>Verifikasi Pengguna &amp; Memori Visual</b>.</p>`
    : r.confidence < 0.55
    ? `<p class="muted">⚠️ Keyakinan moderat – bila kurang tepat, buka opsi DeepSearch &amp; Verifikasi di bawah.</p>`
    : "";
  $("result").className = !r.recognized ? "unknown" : "recognized";
  const icon = GROUP_ICONS[r.group] || "🐾";
  $("result").innerHTML = `
    <div class="res-badges">
      <span class="badge">${icon} ${esc(r.group)} (${esc(r.class_latin)})</span>
      ${r.recognized ? (r.is_dangerous ? dangerBadgeHtml(r) : "") : ""}
      ${r.recognized ? (r.is_pest ? `<span class="pest-badge">${r.is_disease ? "🍂 PENYAKIT TANAMAN" : "⚠️ HAMA / INVASIF"}</span>` : `<span class="iucn ${iucnClass(r.iucn)}">${esc(r.iucn)}</span>`) : ""}
      ${r.verified_match ? `<span class="ver-badge">✅ Terverifikasi</span>` : ""}
    </div>
    <div class="label">${esc(r.label)}</div>
    <div class="latin">${esc(r.latin)} ${r.name_en && r.name_en !== r.label ? `· ${esc(r.name_en)}` : ""} · ${esc(r.iucn)}</div>
    <div class="conf"><div style="width:${Math.min(100, r.confidence * 100).toFixed(1)}%"></div></div>
    <div class="muted">Keyakinan ${r.model === "daun" ? "diagnosis" : "spesies"}: <b>${pct(r.confidence)}</b>${r.model === "custom" || r.model === "daun" ? ` · Ambang: <b>${pct(r.threshold || 0)}</b>` : ` · Skor domain fauna: <b>${pct(r.animal_mass || 0)}</b>`}</div>
    ${lowConf}
    ${
      r.recognized && r.is_dangerous
        ? `<div class="danger-box"><b>⚠️ Peringatan Bahaya (${esc(r.danger_level)}):</b> ${esc(r.danger_detail)}</div>`
        : ""
    }
    ${
      r.recognized
        ? `<div class="facts-box">
             ${r.is_pest ? `<div><b>${r.is_disease ? "🍂 Penyakit" : "⚠️ Kategori Hama"}:</b> ${esc(r.pest_type)}${(r.countries || []).length ? ` (${esc(r.countries.join(", "))})` : ""}</div>` : ""}
             <div><b>🌍 Habitat:</b> ${esc(r.habitat)}</div>
             ${r.diet && r.diet !== "-" ? `<div><b>🍃 Diet:</b> ${esc(r.diet)}</div>` : ""}
             <div><b>📚 Fakta Jurnal &amp; NatGeo:</b> ${esc(r.fact)}</div>
           </div>`
        : ""
    }
    ${r.recognized && r.is_pest && window.FaunaMonitor ? window.FaunaMonitor.handlingHtml(r) : `<div class="advice">🛡️ ${esc(r.advice)}</div>`}
    ${
      r.recognized
        ? `<div class="sources">Rujukan: ${esc(r.sources)}</div>${renderLinks(r.links)}
           <details class="rec-search"><summary>🔎 Bukan spesies ini? Cari &amp; Verifikasi manual</summary>
             <div class="inline-search" style="margin-top:8px">
               <input type="search" id="rec-q" placeholder="Ketik nama hewan / hama yang benar…" value="${esc(r.label)}" />
               <button type="button" id="rec-btn" class="btn-inline">Cari</button>
               <button type="button" id="rec-verify-btn" class="btn-verify-inline">✅ Verifikasi</button>
             </div>
             <div id="rec-live"></div>
           </details>`
        : renderAutoSearchSection(r)
    }
    <div class="top3"><b style="font-size:13px">Top-3 kandidat ${r.model === "daun" ? "diagnosis" : "satwa"}</b>
      ${r.top3.map((t) => `<div><span>${GROUP_ICONS[t.group] || "🐾"} ${esc(t.label)} <small class="muted">(${esc(t.latin)})</small></span><span>${pct(t.confidence)}</span></div>`).join("")}
    </div>
    <div class="meta">${esc(modelLabel(r))} · Pra-proses ${r.preprocess_ms} ms · Inferensi ${r.inference_ms} ms ·
      Total ${r.total_ms} ms · Round-trip ${roundTrip.toFixed(0)} ms</div>`;

  bindVerifyButtons($("result"));
  attachResearchTools(r);

  if (r.recognized) {
    const rBtn = $("rec-btn");
    const rVer = $("rec-verify-btn");
    const rInp = $("rec-q");
    const rOut = $("rec-live");
    if (rBtn && rInp && rOut) {
      rBtn.addEventListener("click", () => runDeepSearch(rInp.value, rOut, true));
      rInp.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          runDeepSearch(rInp.value, rOut, true);
        }
      });
    }
    if (rVer && rInp) {
      rVer.addEventListener("click", () => {
        if (rInp.value.trim().length >= 2) submitVerify({ name: rInp.value.trim() });
      });
    }
  } else {
    const uBtn = $("unknown-btn");
    const uVer = $("unknown-verify-btn");
    const uInp = $("unknown-q");
    const uOut = $("unknown-live");
    if (uBtn && uInp && uOut) {
      uBtn.addEventListener("click", () => runDeepSearch(uInp.value, uOut, true));
      uInp.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          runDeepSearch(uInp.value, uOut, true);
        }
      });
    }
    if (uVer && uInp) {
      uVer.addEventListener("click", () => {
        if (uInp.value.trim().length >= 2) submitVerify({ name: uInp.value.trim() });
      });
    }
    $("result")
      .querySelectorAll(".chip-btn")
      .forEach((btn) =>
        btn.addEventListener("click", () => {
          if (uInp) uInp.value = btn.dataset.q;
          if (uOut) runDeepSearch(btn.dataset.q, uOut, true);
        })
      );
  }
}

async function loadStats() {
  try {
    let s = await (await fetch(`${API}/api/stats`)).json();
    if (!s.total && localHistory.length) {
      const counts = {};
      for (const h of localHistory) counts[h.label] = (counts[h.label] || 0) + 1;
      const avg = localHistory.reduce((acc, h) => acc + (h.total_ms || 0), 0) / localHistory.length;
      s = { total: localHistory.length, per_class: counts, avg_latency_ms: Math.round(avg), recent: localHistory };
    }
    $("k-total").textContent = s.total;
    $("k-lat").textContent = s.total ? s.avg_latency_ms : "–";
    const entries = Object.entries(s.per_class).sort((a, b) => b[1] - a[1]);
    $("k-top").textContent = entries.length ? entries[0][0] : "–";
    const max = entries.length ? entries[0][1] : 1;
    $("bars").innerHTML = entries
      .slice(0, 8)
      .map(
        ([k, v]) =>
          `<div class="bar"><span class="n">${esc(k)}</span><span class="t"><div style="width:${(v / max) * 100}%"></div></span><b>${v}</b></div>`
      )
      .join("");
    $("hist").innerHTML = s.recent.length
      ? s.recent
          .slice(0, 10)
          .map(
            (h) =>
              `<tr><td>${esc(h.time.slice(11))}</td><td>${esc((h.file || "").slice(0, 18))}</td><td>${esc(h.label)}</td><td>${esc(h.group || "-")}</td><td>${(h.confidence * 100).toFixed(1)}%</td><td>${h.total_ms} ms</td></tr>`
          )
          .join("")
      : `<tr><td colspan="6" class="muted">Kosong</td></tr>`;
  } catch { /* abaikan */ }
}

loadInfo();
loadLabels();
loadStats();

// --- Peta dunia satwa endemik ---
(function initEndemicMap() {
  const svg = $("world-map");
  const card = $("map-card");
  if (!svg || !card) return;
  const NS = "http://www.w3.org/2000/svg";
  const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let data = null;
  let view = null;
  let activeId = null;

  const el = (tag, attrs) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, v);
    return n;
  };

  function setView(v) {
    view = v;
    svg.setAttribute("viewBox", v.join(" "));
    // Ukuran titik mengikuti zoom agar tetap terlihat sama besar di layar
    // Di layar sempit titik diperbesar agar tetap mudah diketuk jari (target sentuh ~24px)
    const boost = Math.max(1, 720 / (svg.clientWidth || 720));
    const k = (v[2] / data.width) * boost;
    svg.style.setProperty("--mk", k.toFixed(4));
    svg.querySelectorAll(".mk-dot").forEach((c) => c.setAttribute("r", (7 * k).toFixed(2)));
    svg.querySelectorAll(".mk-ring").forEach((c) => c.setAttribute("r", (12 * k).toFixed(2)));
    svg.querySelectorAll(".mk-dot, .mk-ring").forEach((c) => c.setAttribute("stroke-width", (2 * k).toFixed(2)));
  }

  function zoomTo(target) {
    if (reduceMotion || !view) return setView(target);
    const from = view.slice();
    const t0 = performance.now();
    const dur = 550;
    const step = (now) => {
      const t = Math.min(1, (now - t0) / dur);
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      setView(from.map((f, i) => f + (target[i] - f) * e));
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  async function showCard(m) {
    activeId = m.id;
    svg.querySelectorAll(".mk").forEach((g) => g.classList.toggle("active", g.dataset.id === m.id));
    const e = applyUserEdits(allLabels.find((l) => l.id === m.id) || { latin: m.latin });
    card.innerHTML = `
      <div class="map-photo-wrap"><img class="map-photo" alt="${esc(m.name)}" src="${esc(GROUP_FALLBACK_PHOTOS[m.group] || "/static/assets/photos/hero_rhino.jpg")}" /></div>
      <div class="res-badges">
        <span class="badge">${GROUP_ICONS[m.group] || "🐾"} ${esc(m.group)}</span>
        <span class="iucn ${iucnClass(m.iucn)}">${esc((m.iucn || "-").split(" (")[0])}</span>
      </div>
      <h3 class="map-name">${esc(m.name)}</h3>
      <div class="latin">${esc(m.latin)}</div>
      <p class="map-region">📍 ${esc(m.region)}</p>
      ${e.habitat ? `<p class="kb-meta"><b>Habitat:</b> ${esc(e.habitat)}</p>` : ""}
      ${e.fact ? `<p class="kb-fact">${esc(e.fact)}</p>` : ""}
      <button type="button" class="gold-pill map-open">Buka di ensiklopedia</button>`;
    card.querySelector(".map-open").addEventListener("click", () => {
      activeGroup = "Semua";
      pestOnly = false;
      $("kb-search").value = m.latin.split(" /")[0];
      renderKB();
      document.getElementById("encyclopedia").scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth" });
    });
    // Foto asli dari iNaturalist (cache bersama ensiklopedia)
    try {
      const url = await fetchSpeciesPhoto(m.latin, photoName({ ...e, latin: m.latin }));
      const img = card.querySelector(".map-photo");
      if (url && img && activeId === m.id) img.src = url;
    } catch { /* tetap pakai foto cadangan */ }
  }

  function draw() {
    svg.innerHTML = "";
    svg.appendChild(el("path", { d: data.sphere, class: "map-sea" }));
    svg.appendChild(el("path", { d: data.land, class: "map-land" }));
    const layer = el("g", { class: "map-markers" });
    for (const m of data.markers) {
      const g = el("g", { class: "mk", "data-id": m.id, "data-area": m.area, tabindex: "0", role: "button", "aria-label": `${m.name}, endemik ${m.region}` });
      g.appendChild(el("circle", { class: "mk-ring", cx: m.x, cy: m.y, r: 12 }));
      g.appendChild(el("circle", { class: "mk-dot", cx: m.x, cy: m.y, r: 7 }));
      const title = el("title");
      title.textContent = `${m.name} — ${m.region}`;
      g.appendChild(title);
      g.addEventListener("click", () => showCard(m));
      g.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); showCard(m); }
      });
      layer.appendChild(g);
    }
    svg.appendChild(layer);
    setView(data.views.dunia);
    window.addEventListener("resize", () => view && setView(view));
  }

  document.querySelectorAll(".map-area").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!data) return;
      document.querySelectorAll(".map-area").forEach((b) => b.classList.toggle("active", b === btn));
      zoomTo(data.views[btn.dataset.area]);
      const first = data.markers.find((m) => m.area === btn.dataset.area);
      if (first) showCard(first);
    });
  });

  fetch("/static/assets/world-map.json")
    .then((r) => r.json())
    .then((d) => { data = d; draw(); })
    .catch(() => { card.innerHTML = `<p class="muted">Peta belum bisa dimuat. Muat ulang halaman untuk mencoba lagi.</p>`; });
})();


// --- Koreksi mandiri & catatan dari jurnal penelitian ---
// Perbaikan data dan catatan jurnal disimpan di browser ini (localStorage), dikunci per nama latin.
const EDITS_KEY = "faunascan_user_edits";
const EDIT_FIELDS = ["name", "latin", "group", "habitat", "diet", "fact"];
const latinKey = (s) => String(s || "").toLowerCase().replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim();

function loadEdits() {
  try { return JSON.parse(localStorage.getItem(EDITS_KEY) || "{}"); } catch { return {}; }
}
function saveEdits(all) {
  try { localStorage.setItem(EDITS_KEY, JSON.stringify(all)); return true; } catch { return false; }
}
function applyUserEdits(item) {
  if (!item || !item.latin || item.latin === "-") return item;
  const e = loadEdits()[latinKey(item.latin)];
  if (!e) return item;
  const merged = { ...item, user_notes: e.notes || [], user_edited: true };
  for (const f of EDIT_FIELDS) if (e[f]) merged[f] = e[f];
  if (e.name) merged.label = e.name;
  return merged;
}
function updateEdit(latin, patch) {
  const all = loadEdits();
  const k = latinKey(latin);
  all[k] = { ...(all[k] || {}), ...patch, updated: new Date().toISOString() };
  return saveEdits(all);
}

function firstSentences(text, n = 2) {
  const parts = String(text || "").match(/[^.!?]+[.!?]+/g) || [String(text || "")];
  return parts.slice(0, n).join(" ").trim();
}

function paperHtml(p, i) {
  const meta = [p.authors, p.year, p.venue].filter(Boolean).map(esc).join(" · ");
  return `
    <article class="paper">
      <a class="paper-title" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(p.title)}</a>
      <div class="paper-meta">${meta}${p.cited_by ? ` · dikutip ${p.cited_by}×` : ""}${p.is_oa ? ` · <span class="oa">Akses terbuka</span>` : ""}</div>
      ${p.abstract ? `<details class="paper-abs"><summary>Baca abstrak</summary><p>${esc(p.abstract)}</p></details>` : ""}
      <button type="button" class="paper-add" data-i="${i}">📌 Tambahkan ke catatan satwa</button>
      <div class="paper-editor" hidden></div>
    </article>`;
}

async function renderJournalsInto(box, latin, onAdd) {
  box.innerHTML = `<p class="muted">Mencari jurnal penelitian tentang <i>${esc(latin)}</i> di OpenAlex…</p>`;
  try {
    const res = await (await fetch(`${API}/api/journals?q=${encodeURIComponent(latin)}&limit=5`)).json();
    const items = res.items || [];
    if (!items.length) {
      box.innerHTML = `<p class="muted">Belum ada jurnal ber-abstrak untuk <i>${esc(latin)}</i>. Coba cari manual di <a href="https://scholar.google.com/scholar?q=${encodeURIComponent(latin)}" target="_blank" rel="noopener noreferrer">Google Scholar ↗</a>.</p>`;
      return;
    }
    box.innerHTML = `<p class="muted journal-count">${res.count.toLocaleString("id-ID")} karya ilmiah ditemukan · 5 paling relevan:</p>${items.map(paperHtml).join("")}`;
    box.querySelectorAll(".paper-add").forEach((btn) => {
      btn.addEventListener("click", () => {
        const p = items[+btn.dataset.i];
        const ed = btn.nextElementSibling;
        ed.hidden = false;
        btn.hidden = true;
        ed.innerHTML = `
          <label class="fix-label">Catatan (boleh diringkas ke bahasa Indonesia)
            <textarea rows="3">${esc(firstSentences(p.abstract))}</textarea></label>
          <div class="fix-actions">
            <button type="button" class="gold-pill note-save">Simpan catatan</button>
            <button type="button" class="btn-inline note-cancel">Batal</button>
          </div>`;
        ed.querySelector(".note-cancel").addEventListener("click", () => { ed.hidden = true; btn.hidden = false; });
        ed.querySelector(".note-save").addEventListener("click", () => {
          const text = ed.querySelector("textarea").value.trim();
          if (!text) return;
          onAdd({ text, title: p.title, year: p.year, authors: p.authors, url: p.url, added: new Date().toISOString() });
          ed.innerHTML = `<p class="note-ok">✅ Tersimpan di catatan satwa.</p>`;
        });
      });
    });
  } catch {
    box.innerHTML = `<p class="muted">Jurnal belum bisa dimuat. Periksa koneksi lalu coba lagi.</p>`;
  }
}

function notesHtml(notes) {
  if (!notes || !notes.length) return "";
  return `<div class="user-notes"><b>📝 Catatan riset Anda</b>${notes
    .map((n, i) => `
      <div class="user-note">
        <p>${esc(n.text)}</p>
        <div class="paper-meta">Sumber: <a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a>${n.year ? ` (${esc(n.year)})` : ""}
          · <button type="button" class="note-del" data-i="${i}">Hapus</button></div>
      </div>`)
    .join("")}</div>`;
}

function attachResearchTools(r) {
  const host = $("result");
  if (!host || !r.recognized || !r.latin || r.latin === "-") return;
  const groups = Object.keys(GROUP_ICONS);
  const box = document.createElement("div");
  box.className = "research-box";
  box.innerHTML = `
    <div class="research-head"><h4>📚 Jurnal penelitian</h4><span class="muted">Sumber: OpenAlex (katalog karya ilmiah terbuka)</span></div>
    <div class="notes-slot">${notesHtml(r.user_notes)}</div>
    <div class="journal-list"></div>
    <details class="fix-panel">
      <summary>✏️ Data kurang tepat? Perbaiki sendiri</summary>
      <form class="fix-form">
        <label class="fix-label">Nama hewan<input name="name" value="${esc(r.label || r.name || "")}" required minlength="2" /></label>
        <label class="fix-label">Nama latin<input name="latin" value="${esc(r.latin)}" /></label>
        <label class="fix-label">Kelompok<select name="group">${groups.map((g) => `<option ${g === r.group ? "selected" : ""}>${g}</option>`).join("")}</select></label>
        <label class="fix-label">Habitat<input name="habitat" value="${esc(r.habitat || "")}" /></label>
        <label class="fix-label">Diet<input name="diet" value="${esc(r.diet || "")}" /></label>
        <label class="fix-label">Fakta<textarea name="fact" rows="3">${esc(r.fact || "")}</textarea></label>
        <p class="muted">Kalau nama atau nama latin diganti, foto ini juga ikut diverifikasi ulang sebagai hewan tersebut.</p>
        <div class="fix-actions"><button type="submit" class="gold-pill">Simpan perbaikan</button></div>
      </form>
    </details>`;
  const top3 = host.querySelector(".top3");
  host.insertBefore(box, top3 || null);

  let latin = r.latin;
  const refreshNotes = () => {
    const e = loadEdits()[latinKey(latin)] || {};
    box.querySelector(".notes-slot").innerHTML = notesHtml(e.notes);
    box.querySelectorAll(".note-del").forEach((b) =>
      b.addEventListener("click", () => {
        const notes = (loadEdits()[latinKey(latin)] || {}).notes || [];
        notes.splice(+b.dataset.i, 1);
        updateEdit(latin, { notes });
        refreshNotes();
        renderKB();
      })
    );
  };
  refreshNotes();

  renderJournalsInto(box.querySelector(".journal-list"), latin, (note) => {
    const notes = (loadEdits()[latinKey(latin)] || {}).notes || [];
    notes.unshift(note);
    updateEdit(latin, { notes });
    refreshNotes();
    renderKB();
  });

  box.querySelector(".fix-form").addEventListener("submit", (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.target);
    const patch = Object.fromEntries(EDIT_FIELDS.map((f) => [f, String(fd.get(f) || "").trim()]));
    const newLatin = patch.latin || latin;
    const changedSpecies = latinKey(newLatin) !== latinKey(r.latin) || patch.name.toLowerCase() !== String(r.label || "").toLowerCase();
    if (!updateEdit(newLatin, patch)) {
      alert("Perbaikan tidak bisa disimpan: penyimpanan browser penuh atau diblokir.");
      return;
    }
    if (changedSpecies && currentScanId) {
      // Hewan salah dikenali -> verifikasi ulang foto ini sebagai hewan yang benar
      submitVerify({ name: patch.name, latin: newLatin, group: patch.group, habitat: patch.habitat, diet: patch.diet, summary: patch.fact });
    } else {
      renderResult({ ...r, ...patch, label: patch.name }, 0);
    }
    renderKB();
  });
}


// Foto statis yang subjeknya kurang jelas (mis. rubah fennec yang tak terlihat) diganti foto spesies yang benar.
document.querySelectorAll("img[data-species-photo]").forEach(async (img) => {
  const [latin, name] = img.dataset.speciesPhoto.split("|");
  const url = await fetchSpeciesPhoto(latin, name || "");
  if (url) img.src = url;
});

checkDaunAvailable();
