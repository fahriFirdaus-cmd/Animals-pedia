/* Pemantauan Lingkungan – Pantau: dashboard pemantauan hama & lingkungan + saran penanganan ramah lingkungan.
 *
 * Setiap hasil pindai dicatat di perangkat ini (localStorage). Lokasi hanya dicatat bila pengguna
 * mengaktifkannya, dibulatkan ke 3 desimal (sekitar 100 m). Data bisa diunduh sebagai CSV.
 */
(function () {
  "use strict";

  const KEY = "faunascan_monitor";
  const GEO_KEY = "faunascan_monitor_geo";
  const MAX = 500;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // Spesies model 36 kelas yang invasif di wilayah tertentu (katalog 398 kelas sudah punya penanda hama sendiri).
  const INVASIVE = {
    "lithobates catesbeianus": {
      pest_type: "Spesies Invasif (IUCN GISD 100)",
      countries: ["Asia Timur", "Eropa", "Amerika Selatan", "Indonesia (budidaya)"],
      note: "Memangsa katak asli dan menyebarkan jamur chytrid yang memusnahkan amfibi.",
    },
    "pterois volitans": {
      pest_type: "Spesies Invasif Laut (Atlantik & Karibia)",
      countries: ["Karibia", "Teluk Meksiko", "Atlantik Barat"],
      note: "Asli Indo-Pasifik (termasuk Indonesia); di Atlantik memangsa ikan karang muda tanpa predator alami.",
    },
    "iguana iguana": {
      pest_type: "Spesies Invasif (Florida & Puerto Riko)",
      countries: ["Amerika Serikat (Florida)", "Puerto Riko", "Kepulauan Pasifik"],
      note: "Merusak tanaman hias dan pertanian serta melubangi tanggul dan pondasi saat menggali sarang.",
    },
  };

  /** Tambahkan penanda invasif untuk spesies model kustom bila relevan. */
  function enrich(r) {
    if (!r || !r.recognized || r.is_pest) return r;
    if (r.group === "Tumbuhan" && r.is_disease) {
      return { ...r, is_pest: true, pest_type: `Penyakit tanaman ${r.disease_crop || ""}`.trim(), countries: [] };
    }
    const info = INVASIVE[String(r.latin || "").toLowerCase()];
    if (!info) return r;
    return { ...r, is_pest: true, pest_type: info.pest_type, countries: info.countries, invasive_note: info.note };
  }

  // ---------- Saran penanganan ramah lingkungan (Pengendalian Hama Terpadu) ----------
  function handlingSteps(r) {
    const t = `${r.pest_type || ""} ${r.label || ""} ${r.group || ""}`.toLowerCase();
    if (r.group === "Tumbuhan" || /penyakit tanaman/.test(t)) {
      return [
        ["Sanitasi", "Petik dan musnahkan daun/tanaman bergejala (bakar atau kubur), jangan dijadikan kompos."],
        ["Kurangi kelembapan", "Atur jarak tanam, pangkas agar sirkulasi udara baik, siram di pangkal tanaman bukan di daun."],
        ["Budidaya", "Rotasi tanaman, pakai benih/bibit sehat dan varietas tahan, pupuk berimbang."],
        ["Hayati & nabati", "Gunakan agens hayati (Trichoderma, Bacillus) atau pestisida nabati; fungisida/bakterisida kimia paling akhir sesuai label dan saran PPL."],
      ];
    }
    if (/nyamuk|malaria|vektor penyakit medis/.test(t)) {
      return [
        ["Kuras & tutup", "Kuras bak air seminggu sekali dan tutup rapat tempat penampungan air (gerakan 3M)."],
        ["Hilangkan sarang", "Daur ulang atau buang wadah bekas yang bisa menampung air hujan."],
        ["Hayati", "Pelihara ikan pemakan jentik (ikan cupang, guppy) di kolam atau bak."],
        ["Lindungi diri", "Gunakan kelambu dan pakaian lengan panjang; segera ke puskesmas bila demam."],
      ];
    }
    if (/tikus|pemukiman|gudang|perkotaan|bangunan|perhotelan/.test(t)) {
      return [
        ["Sanitasi", "Simpan pangan dan sampah dalam wadah tertutup; bersihkan sisa makanan."],
        ["Tutup akses", "Tambal celah lebih dari 1 cm di dinding, pintu, dan saluran."],
        ["Mekanis", "Pasang perangkap mekanis di jalur lintasan; periksa setiap hari."],
        ["Hayati", "Untuk tikus sawah, pasang rumah burung hantu (Tyto alba) sebagai predator alami."],
      ];
    }
    if (/padi|biji padi|sawah|kopi|kelapa|sawit|hortikultura|kentang|kebun|migrasi|pangan|lebah|karantina/.test(t) || r.group === "Invertebrata") {
      return [
        ["Pantau rutin", "Amati tanaman tiap minggu dan catat temuan di dashboard ini untuk melihat lonjakan."],
        ["Budidaya", "Tanam serempak, rotasi tanaman, dan pakai varietas tahan hama."],
        ["Hayati", "Lindungi musuh alami (laba-laba, kepik, capung, parasitoid) dan pakai agens hayati seperti Beauveria."],
        ["Kimia terakhir", "Pestisida hanya bila serangan melewati ambang ekonomi, sesuai label dan saran penyuluh (PPL)."],
      ];
    }
    if (/perairan|danau|sungai|laut|lahan basah/.test(t) || r.group === "Ikan") {
      return [
        ["Jangan lepas", "Jangan melepas ikan atau satwa peliharaan ke sungai, danau, atau laut."],
        ["Tangkap & manfaatkan", "Tangkap untuk dikonsumsi atau dijadikan pakan bila aman (contoh: ikan lepu ayam, dengan hati-hati terhadap durinya)."],
        ["Bersihkan alat", "Cuci perahu dan alat tangkap sebelum pindah ke perairan lain agar telur atau larva tidak terbawa."],
        ["Laporkan", "Laporkan temuan ke Dinas Kelautan & Perikanan atau balai karantina setempat."],
      ];
    }
    return [
      ["Jangan lepas", "Jangan melepas satwa peliharaan ke alam; serahkan ke lembaga konservasi bila tidak bisa dirawat."],
      ["Catat & laporkan", "Catat lokasi temuan dan laporkan ke BKSDA atau Dinas Lingkungan Hidup setempat."],
      ["Lindungi satwa asli", "Jaga habitat satwa asli agar tidak tergeser spesies pendatang."],
      ["Waspada", "Jangan menangkap dengan tangan kosong; beberapa spesies invasif berbisa atau membawa penyakit."],
    ];
  }

  function handlingHtml(r) {
    if (!r || !r.recognized || !r.is_pest) return "";
    const steps = handlingSteps(r);
    return `
      <div class="handling-box">
        <h4>🌱 Cara menangani (ramah lingkungan)</h4>
        ${r.invasive_note ? `<p class="handling-note">${esc(r.invasive_note)}</p>` : ""}
        ${r.advice ? `<p class="handling-note"><b>Saran khusus:</b> ${esc(r.advice)}</p>` : ""}
        <ol>${steps.map(([h, b]) => `<li><b>${esc(h)}.</b> ${esc(b)}</li>`).join("")}</ol>
        <p class="handling-foot">Prinsip Pengendalian Hama Terpadu (PHT): pantau dulu, utamakan cara budidaya, fisik, dan hayati; bahan kimia paling akhir.</p>
      </div>`;
  }

  // ---------- Penyimpanan ----------
  function load() {
    try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; }
  }
  function save(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX))); } catch { /* penyimpanan penuh/tidak tersedia */ }
  }
  const geoOn = () => { try { return localStorage.getItem(GEO_KEY) === "1"; } catch { return false; } };

  function threatOf(iucn) {
    const m = String(iucn || "").match(/\((CR|EN|VU)\)/);
    return m ? m[1] : "";
  }

  function record(r, fname) {
    if (!r) return;
    const rec = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      t: new Date().toISOString(),
      file: fname || "foto.jpg",
      recognized: Boolean(r.recognized),
      name: r.recognized ? r.label : "Belum dikenali",
      latin: r.recognized ? r.latin : "-",
      group: r.recognized ? r.group : (r.suspected_group || "-"),
      pest: Boolean(r.recognized && r.is_pest),
      pest_type: r.recognized && r.is_pest ? r.pest_type : "",
      danger: Boolean(r.recognized && r.is_dangerous),
      threat: r.recognized ? threatOf(r.iucn) : "",
      conf: Number(r.confidence || 0),
      model: r.model || "imagenet",
      lat: null,
      lon: null,
    };
    const list = load();
    list.unshift(rec);
    save(list);
    render();
    if (geoOn() && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const l = load();
          const it = l.find((x) => x.id === rec.id);
          if (!it) return;
          it.lat = Math.round(pos.coords.latitude * 1000) / 1000;
          it.lon = Math.round(pos.coords.longitude * 1000) / 1000;
          save(l);
          render();
          document.dispatchEvent(new CustomEvent("faunamonitor:located", { detail: it }));
        },
        () => { /* izin ditolak: catat tanpa lokasi */ },
        { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 },
      );
    }
  }

  // ---------- Peta (proyeksi Natural Earth, sama dengan peta endemik) ----------
  function project(lon, lat) {
    const l = (lon * Math.PI) / 180, p = (lat * Math.PI) / 180;
    const p2 = p * p, p4 = p2 * p2;
    const x = l * (0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * (0.003971 * p2 - 0.001529 * p4)));
    const y = p * (1.007226 + p2 * (0.015085 + p4 * (-0.044475 + 0.028874 * p2 - 0.005916 * p4)));
    const k = 178.57262038666588;
    return [500 + x * k, 260 - y * k];
  }

  let mapData = null;
  async function ensureMap() {
    if (mapData) return mapData;
    try { mapData = await (await fetch("/static/assets/world-map.json")).json(); } catch { mapData = null; }
    return mapData;
  }

  async function renderMap(list) {
    const host = $("mon-map");
    if (!host) return;
    const pts = list.filter((r) => r.lat != null && r.lon != null);
    const m = await ensureMap();
    if (!m) { host.innerHTML = `<p class="muted">Peta tidak dapat dimuat.</p>`; return; }
    let vb = [0, 0, m.width, m.height];
    const proj = pts.map((r) => ({ r, xy: project(r.lon, r.lat) }));
    if (proj.length) {
      const xs = proj.map((p) => p.xy[0]), ys = proj.map((p) => p.xy[1]);
      let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      const w = Math.max(x1 - x0, 60), h = Math.max(y1 - y0, 32);
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      const W = w * 1.6, H = Math.max(h * 1.6, W * 0.52);
      vb = [cx - W / 2, cy - H / 2, W, H];
    }
    const r = Math.max(vb[2] / 160, 0.6);
    host.innerHTML = `
      <svg viewBox="${vb.map((v) => v.toFixed(1)).join(" ")}" role="img" aria-label="Peta lokasi temuan: ${proj.length} titik">
        <path class="mon-sea" d="${m.sphere}"></path>
        <path class="mon-land" d="${m.land}"></path>
        ${proj.map(({ r: rec, xy }) => `<circle class="${rec.pest ? "mon-pt pest" : "mon-pt"}" cx="${xy[0].toFixed(2)}" cy="${xy[1].toFixed(2)}" r="${(rec.pest ? r * 1.4 : r).toFixed(2)}"><title>${esc(rec.name)} · ${new Date(rec.t).toLocaleString("id-ID")}</title></circle>`).join("")}
      </svg>
      ${proj.length ? "" : `<p class="mon-map-empty">Belum ada temuan berlokasi. Aktifkan "Catat lokasi temuan", lalu pindai foto.</p>`}`;
  }

  // ---------- Dashboard ----------
  function bars(rows, total, cls = "") {
    if (!rows.length) return `<p class="muted">Belum ada data.</p>`;
    const max = Math.max(...rows.map((r) => r[1]), 1);
    return rows.map(([k, v, p]) => `
      <div class="mon-bar ${cls}">
        <span class="mon-bar-k">${esc(k)}</span>
        <span class="mon-bar-track"><span style="width:${((v / max) * 100).toFixed(1)}%"></span>${p ? `<span class="pest" style="width:${((p / max) * 100).toFixed(1)}%"></span>` : ""}</span>
        <span class="mon-bar-v">${v}${p ? ` <small>(${p} hama)</small>` : ""}</span>
      </div>`).join("");
  }

  function render() {
    if (!$("pantau")) return;
    const list = load();
    const pests = list.filter((r) => r.pest);
    const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    set("mon-total", list.length);
    set("mon-pest", pests.length);
    set("mon-threat", list.filter((r) => r.threat).length);
    set("mon-danger", list.filter((r) => r.danger).length);

    // Peringatan hama terbaru
    const alerts = $("mon-alerts");
    if (alerts) {
      alerts.innerHTML = pests.length
        ? pests.slice(0, 5).map((r) => `
            <li>
              <b>⚠️ ${esc(r.name)}</b> <i>${esc(r.latin)}</i>
              <span>${esc(r.pest_type)}</span>
              <small>${new Date(r.t).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" })}${r.lat != null ? ` · ${r.lat}, ${r.lon}` : ""}${r.demo ? " · data contoh" : ""}</small>
            </li>`).join("")
        : `<li class="mon-ok">✅ Belum ada hama, penyakit, atau spesies invasif terdeteksi.</li>`;
    }

    // Per kelompok
    const byGroup = {};
    list.forEach((r) => {
      const g = r.recognized ? r.group : "Belum dikenali";
      byGroup[g] = byGroup[g] || [0, 0];
      byGroup[g][0] += 1;
      if (r.pest) byGroup[g][1] += 1;
    });
    const gRows = Object.entries(byGroup).sort((a, b) => b[1][0] - a[1][0]).map(([k, [v, p]]) => [k, v, p]);
    if ($("mon-groups")) $("mon-groups").innerHTML = bars(gRows, list.length);

    // 7 hari terakhir
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i);
      days.push(d);
    }
    const dRows = days.map((d) => {
      const next = new Date(d); next.setDate(d.getDate() + 1);
      const inDay = list.filter((r) => { const t = new Date(r.t); return t >= d && t < next; });
      return [d.toLocaleDateString("id-ID", { weekday: "short", day: "numeric" }), inDay.length, inDay.filter((r) => r.pest).length];
    });
    if ($("mon-days")) {
      const max = Math.max(...dRows.map((r) => r[1]), 1);
      $("mon-days").innerHTML = dRows.map(([k, v, p]) => `
        <div class="mon-col" title="${esc(k)}: ${v} temuan, ${p} hama">
          <span class="mon-col-bar" style="height:${((v / max) * 100).toFixed(1)}%"><span class="pest" style="height:${v ? ((p / v) * 100).toFixed(1) : 0}%"></span></span>
          <span class="mon-col-v">${v}</span>
          <span class="mon-col-k">${esc(k)}</span>
        </div>`).join("");
    }

    // Tabel temuan terbaru
    if ($("mon-table")) {
      $("mon-table").innerHTML = list.length
        ? list.slice(0, 10).map((r) => `
            <tr class="${r.pest ? "is-pest" : ""}">
              <td>${new Date(r.t).toLocaleString("id-ID", { dateStyle: "short", timeStyle: "short" })}</td>
              <td>${esc(r.name)}${r.demo ? ' <small class="muted">(contoh)</small>' : ""}</td>
              <td>${esc(r.group)}</td>
              <td>${r.pest ? "⚠️ Hama/invasif" : r.threat ? `Terancam (${esc(r.threat)})` : r.danger ? "Berbahaya" : "-"}</td>
              <td>${(r.conf * 100).toFixed(0)}%</td>
              <td>${r.lat != null ? `${r.lat}, ${r.lon}` : "-"}</td>
            </tr>`).join("")
        : `<tr><td colspan="6" class="muted">Belum ada temuan. Pindai foto di bagian atas.</td></tr>`;
    }
    renderMap(list).then(() => document.dispatchEvent(new CustomEvent("faunamonitor:render", { detail: list })));
  }

  // ---------- Aksi ----------
  function toCsv(list) {
    const cols = ["t", "name", "latin", "group", "pest", "pest_type", "danger", "threat", "conf", "model", "lat", "lon", "file"];
    const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    return [cols.join(","), ...list.map((r) => cols.map((c) => q(r[c])).join(","))].join("\n");
  }

  // Data contoh untuk demo/presentasi (ditandai "contoh" di tabel dan CSV).
  const DEMO = [
    ["Tikus Sawah / Tikus Got", "Rattus norvegicus", "Mamalia", true, "Hama Pemukiman, Gudang & Vektor Penyakit", -6.305, 107.297, 0],
    ["Keong Mas", "Pomacea canaliculata", "Invertebrata", true, "Hama Padi & Invasif Lahan Basah (IUCN GISD 100)", -6.312, 107.305, 0],
    ["Wereng Cokelat", "Nilaparvata lugens", "Invertebrata", true, "Hama Padi Paling Merusak di Asia (FAO)", -6.298, 107.311, 1],
    ["Capung", "Anisoptera", "Invertebrata", false, "", -6.31, 107.32, 1],
    ["Katak Lembu (Bullfrog)", "Lithobates catesbeianus", "Amfibi", true, "Spesies Invasif (IUCN GISD 100)", -7.25, 112.75, 2],
    ["Elang Botak / Elang Laut", "Haliaeetus leucocephalus", "Unggas", false, "", -6.9, 107.61, 3],
    ["Orangutan", "Pongo pygmaeus / abelii", "Mamalia", false, "", 0.5, 101.45, 4],
    ["Ikan Lepu Ayam (Lionfish)", "Pterois volitans", "Ikan", true, "Spesies Invasif Laut (Atlantik & Karibia)", -8.65, 115.22, 5],
  ];
  function addDemo() {
    const list = load();
    DEMO.forEach(([name, latin, group, pest, pest_type, lat, lon, daysAgo], i) => {
      const t = new Date(Date.now() - daysAgo * 864e5 - i * 37 * 6e4).toISOString();
      list.push({
        id: `demo_${i}_${Date.now()}`, t, file: "contoh.jpg", recognized: true, name, latin, group, pest, pest_type,
        danger: false, threat: name === "Orangutan" ? "CR" : "", conf: 0.8 + (i % 3) * 0.05, model: "custom", lat, lon, demo: true,
      });
    });
    list.sort((a, b) => new Date(b.t) - new Date(a.t));
    save(list);
    render();
  }

  function init() {
    if (!$("pantau")) return;
    const geo = $("mon-geo");
    if (geo) {
      geo.checked = geoOn();
      geo.addEventListener("change", () => {
        try { localStorage.setItem(GEO_KEY, geo.checked ? "1" : "0"); } catch { /* abaikan */ }
        if (geo.checked && navigator.geolocation) navigator.geolocation.getCurrentPosition(() => {}, () => {
          geo.checked = false;
          try { localStorage.setItem(GEO_KEY, "0"); } catch { /* abaikan */ }
          alertBox("Izin lokasi ditolak. Temuan tetap dicatat tanpa lokasi.");
        }, { timeout: 8000 });
      });
    }
    $("mon-csv")?.addEventListener("click", () => {
      const blob = new Blob([toCsv(load())], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `faunascan_pantau_${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });
    $("mon-demo")?.addEventListener("click", addDemo);
    $("mon-clear")?.addEventListener("click", () => {
      const btn = $("mon-clear");
      if (btn.dataset.confirm !== "1") {
        btn.dataset.confirm = "1";
        btn.textContent = "Yakin? Klik lagi untuk menghapus";
        setTimeout(() => { btn.dataset.confirm = ""; btn.textContent = "Hapus data"; }, 4000);
        return;
      }
      save([]);
      btn.dataset.confirm = "";
      btn.textContent = "Hapus data";
      render();
    });
    render();
  }

  function alertBox(msg) {
    const el = $("mon-msg");
    if (el) { el.textContent = msg; setTimeout(() => { el.textContent = ""; }, 6000); }
  }

  window.FaunaMonitor = { enrich, record, render, handlingHtml, handlingSteps, load, project, ensureMap };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
