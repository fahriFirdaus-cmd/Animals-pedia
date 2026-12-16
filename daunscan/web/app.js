// FaunaScan Web Dashboard – Wild Animals UI + BioCLIP-2 + DeepSearch + Verifikasi Visual + Foto Satwa
const API = "";
const $ = (id) => document.getElementById(id);
let selected = null;
let allLabels = [];
let activeGroup = "Semua";
let pestOnly = false;
let kbTimer = null;
let currentScanId = null;
const photoCache = {};

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const GROUP_ICONS = {
  Mamalia: "🐯",
  Unggas: "🦅",
  Reptil: "🦎",
  Amfibi: "🐸",
  Ikan: "🦈",
  Invertebrata: "🦋",
};

const GROUP_FALLBACK_PHOTOS = {
  Mamalia: "/static/assets/photos/card_fox.jpg",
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
      habitat: item.habitat || "",
      diet: item.diet || "",
      advice: item.advice || "",
    })
  );
  return `<button type="button" class="verify-btn" data-verify="${payload}">✅ Verifikasi Hewan Ini</button>`;
}

function dangerBadgeHtml(item, extraClass = "") {
  if (!item.is_dangerous) return "";
  if (item.is_venomous) {
    return `<span class="venom-badge ${extraClass}">☠️ BERBISA (VENOMOUS)</span>`;
  }
  const lvl = (item.danger_level || "").toLowerCase();
  const label = lvl.includes("beracun")
    ? "🧪 BERACUN (POISONOUS)"
    : lvl.includes("vektor")
    ? "🦟 VEKTOR PENYAKIT"
    : "⚠️ PREDATOR BERBAHAYA";
  return `<span class="danger-badge ${extraClass}">${label}</span>`;
}

function renderLocalCard(l, withVerify = false) {
  const fallback = GROUP_FALLBACK_PHOTOS[l.group] || "/static/assets/photos/hero_rhino.jpg";
  const initialSrc = photoCache[l.latin] || fallback;
  const statusBadge = l.is_dangerous
    ? dangerBadgeHtml(l, "kb-photo-status")
    : l.is_pest
    ? `<span class="pest-badge kb-photo-status">⚠️ HAMA</span>`
    : `<span class="iucn ${iucnClass(l.iucn)} kb-photo-status">${esc(l.iucn.split(" (")[0])}</span>`;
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
        <img class="kb-photo" src="${esc(initialSrc)}" data-taxon="${esc(l.latin)}" alt="${esc(l.name)}" loading="lazy" />
        <span class="badge kb-photo-badge">${GROUP_ICONS[l.group] || "🐾"} ${esc(l.group)}</span>
        ${statusBadge}
      </div>
      <div class="kb-body">
        <h3>${esc(l.name)}</h3>
        <div class="latin">${esc(l.latin)}</div>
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

function hydrateCardPhotos(container) {
  const imgs = [...container.querySelectorAll("img.kb-photo[data-taxon]")];
  const queue = imgs.filter((img) => {
    const t = img.dataset.taxon;
    return t && !(t in photoCache);
  });
  let idx = 0;
  async function worker() {
    while (idx < queue.length) {
      const img = queue[idx++];
      const taxon = img.dataset.taxon;
      if (!taxon || taxon in photoCache) {
        if (photoCache[taxon]) img.src = photoCache[taxon];
        continue;
      }
      try {
        const res = await (await fetch(`${API}/api/taxon-photo?q=${encodeURIComponent(taxon)}`)).json();
        photoCache[taxon] = res.url || "";
        if (res.url && img.isConnected) img.src = res.url;
      } catch {
        photoCache[taxon] = "";
      }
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
    const ver = h.verified_count ? ` · ${h.verified_count} terverifikasi` : "";
    $("model-info").textContent = `BioCLIP-2 · ${h.encyclopedia_total || h.classes} satwa (${h.venomous_count || 0} berbisa · ${h.pest_count || 0} hama${ver})`;
    if ($("spot-danger-count") && h.dangerous_count) {
      $("spot-danger-count").textContent = `${h.venomous_count || 0} berbisa · ${h.dangerous_count} berbahaya`;
    }
    const counts = h.group_counts || {};
    $("group-pills").innerHTML = (h.groups || [])
      .map((g) => `<span class="gpill">${GROUP_ICONS[g] || "🐾"} ${esc(g)} (${counts[g] || 0})</span>`)
      .join("");
    buildTabs(["Semua", ...(h.groups || [])]);
  } catch {
    $("model-info").textContent = "API tidak terhubung";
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
    allLabels = await (await fetch(`${API}/api/labels?include_extended=true`)).json();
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

// Tautan cepat dari kartu Spotlight, Banner, & Sorotan Jurnal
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
    const res = await fetch(`${API}/api/predict`, { method: "POST", body: fd });
    if (!res.ok) throw new Error((await res.json()).detail || res.statusText);
    const r = await res.json();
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

// Uji cepat dengan foto satwa asli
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

function renderResult(r, roundTrip) {
  const pct = (v) => (v * 100).toFixed(1) + "%";
  const groupHint =
    !r.recognized && r.suspected_group && r.suspected_group !== "-"
      ? ` Kemungkinan kelompok: <b>${GROUP_ICONS[r.suspected_group] || "🐾"} ${esc(r.suspected_group)} (${pct(r.suspected_group_conf || 0)})</b>.`
      : "";
  const lowConf = !r.recognized
    ? `<p class="muted">⚠️ Belum terkonfirmasi otomatis (keyakinan spesies ${pct(r.confidence)}, skor domain fauna <b>${pct(r.animal_mass || 0)}</b>).${groupHint} Klik <b>✅ Verifikasi Hewan Ini</b> pada kandidat di bawah atau ketik namanya agar sistem langsung mempelajarinya.</p>`
    : r.verified_match
    ? `<p class="verified-note">✅ Teridentifikasi melalui <b>Verifikasi Pengguna &amp; Memori Visual BioCLIP-2</b>.</p>`
    : r.confidence < 0.55
    ? `<p class="muted">⚠️ Keyakinan moderat – bila kurang tepat, buka opsi DeepSearch &amp; Verifikasi di bawah.</p>`
    : "";
  $("result").className = !r.recognized ? "unknown" : "recognized";
  const icon = GROUP_ICONS[r.group] || "🐾";
  $("result").innerHTML = `
    <div class="res-badges">
      <span class="badge">${icon} ${esc(r.group)} (${esc(r.class_latin)})</span>
      ${r.recognized ? (r.is_dangerous ? dangerBadgeHtml(r) : "") : ""}
      ${r.recognized ? (r.is_pest ? `<span class="pest-badge">⚠️ HAMA / INVASIF</span>` : `<span class="iucn ${iucnClass(r.iucn)}">${esc(r.iucn)}</span>`) : ""}
      ${r.verified_match ? `<span class="ver-badge">✅ Terverifikasi</span>` : ""}
    </div>
    <div class="label">${esc(r.label)}</div>
    <div class="latin">${esc(r.latin)} ${r.name_en && r.name_en !== r.label ? `· ${esc(r.name_en)}` : ""} · ${esc(r.iucn)}</div>
    <div class="conf"><div style="width:${Math.min(100, r.confidence * 100).toFixed(1)}%"></div></div>
    <div class="muted">Keyakinan spesies: <b>${pct(r.confidence)}</b> · Skor domain fauna: <b>${pct(r.animal_mass || 0)}</b></div>
    ${lowConf}
    ${
      r.recognized && r.is_dangerous
        ? `<div class="danger-box"><b>⚠️ Peringatan Bahaya (${esc(r.danger_level)}):</b> ${esc(r.danger_detail)}</div>`
        : ""
    }
    ${
      r.recognized
        ? `<div class="facts-box">
             ${r.is_pest ? `<div><b>⚠️ Kategori Hama:</b> ${esc(r.pest_type)} (${esc((r.countries || []).join(", "))})</div>` : ""}
             <div><b>🌍 Habitat:</b> ${esc(r.habitat)}</div>
             <div><b>🍃 Diet:</b> ${esc(r.diet)}</div>
             <div><b>📚 Fakta Jurnal &amp; NatGeo:</b> ${esc(r.fact)}</div>
           </div>`
        : ""
    }
    <div class="advice">🛡️ ${esc(r.advice)}</div>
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
    <div class="top3"><b style="font-size:13px">Top-3 kandidat satwa</b>
      ${r.top3.map((t) => `<div><span>${GROUP_ICONS[t.group] || "🐾"} ${esc(t.label)} <small class="muted">(${esc(t.latin)})</small></span><span>${pct(t.confidence)}</span></div>`).join("")}
    </div>
    <div class="meta">Pra-proses ${r.preprocess_ms} ms · Inferensi ${r.inference_ms} ms ·
      Total server ${r.total_ms} ms · Round-trip ${roundTrip.toFixed(0)} ms</div>`;

  bindVerifyButtons($("result"));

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
    const s = await (await fetch(`${API}/api/stats`)).json();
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
  } catch {
    /* abaikan */
  }
}

loadInfo();
loadLabels();
loadStats();
