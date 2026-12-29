/* Pemantauan Lingkungan – Pantau+: cuaca & risiko hama, ambang & titik rawan, indeks keanekaragaman,
 * sensor lahan (simulasi) dan laporan siap cetak. Bergantung pada pantau.js (window.FaunaMonitor).
 */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* abaikan */ } },
  };
  const LOC_KEY = "faunascan_weather_loc";
  const THR_KEY = "faunascan_pest_threshold";
  const DEFAULT_LOC = { lat: -6.178, lon: 106.63, name: "Tangerang (bawaan)" };
  const RADIUS_KM = 2;
  const WINDOW_DAYS = 7;

  let weather = null;      // data Open-Meteo terakhir
  let weatherLoc = store.get(LOC_KEY, DEFAULT_LOC);
  let lastList = [];

  // ================= 1. Cuaca & risiko hama =================
  const LEVEL = { 3: ["Tinggi", "hi"], 2: ["Sedang", "mid"], 1: ["Rendah", "lo"] };

  // Aturan heuristik dari kisaran suhu/kelembapan/hujan yang umum dikutip untuk tiap hama.
  const RISK_RULES = [
    {
      name: "Wereng cokelat", latin: "Nilaparvata lugens", crop: "Padi",
      eval: (d) => d.tmean >= 25 && d.tmean <= 30 && d.rh >= 80 ? [3, "lembap (RH ≥ 80%) dan hangat 25–30 °C"]
        : d.rh >= 70 && d.tmean >= 23 && d.tmean <= 32 ? [2, "kelembapan cukup tinggi"] : [1, "udara kurang lembap"],
    },
    {
      name: "Keong mas", latin: "Pomacea canaliculata", crop: "Padi muda",
      eval: (d) => d.rain3 >= 30 ? [3, `hujan ${d.rain3.toFixed(0)} mm/3 hari, sawah tergenang`]
        : d.rain3 >= 10 ? [2, `hujan ${d.rain3.toFixed(0)} mm/3 hari`] : [1, "curah hujan rendah"],
    },
    {
      name: "Ulat grayak", latin: "Spodoptera frugiperda", crop: "Jagung",
      eval: (d) => d.tmean >= 26 && d.tmean <= 30 && d.rain3 < 5 ? [3, "hangat dan kering"]
        : d.tmean >= 22 && d.tmean <= 32 ? [2, "suhu sesuai perkembangan larva"] : [1, "suhu kurang sesuai"],
    },
    {
      name: "Belalang", latin: "Locusta migratoria", crop: "Padi, jagung, rumput",
      eval: (d) => d.tmax >= 32 && d.rh < 60 && d.rain3 < 5 ? [3, "panas dan kering"]
        : d.tmax >= 30 && d.rh < 70 ? [2, "cenderung panas"] : [1, "lembap atau sejuk"],
    },
    {
      name: "Nyamuk Aedes (DBD)", latin: "Aedes aegypti", crop: "Pemukiman",
      eval: (d) => d.rain3 >= 10 && d.tmean >= 25 && d.tmean <= 32 ? [3, "genangan air hujan dan suhu hangat"]
        : d.rain3 >= 3 ? [2, "ada hujan, cek genangan"] : [1, "sedikit genangan baru"],
    },
  ];

  function dayStats(w, i) {
    const dl = w.daily;
    const rain = (k) => Number(dl.precipitation_sum[k] || 0);
    const rain3 = rain(i) + (i > 0 ? rain(i - 1) : 0) + (i + 1 < dl.time.length ? rain(i + 1) : 0);
    const tmax = dl.temperature_2m_max[i], tmin = dl.temperature_2m_min[i];
    return {
      date: dl.time[i], tmax, tmin, tmean: (tmax + tmin) / 2,
      rh: Number(dl.relative_humidity_2m_mean?.[i] ?? 75), rain: rain(i), rain3,
    };
  }

  function pestRisks(w, i = 0) {
    const d = dayStats(w, i);
    return RISK_RULES.map((r) => { const [lvl, why] = r.eval(d); return { ...r, lvl, why }; })
      .sort((a, b) => b.lvl - a.lvl);
  }

  async function fetchWeather() {
    const box = $("wx-body");
    if (!box) return;
    box.innerHTML = `<p class="muted">Memuat cuaca untuk ${esc(weatherLoc.name)}…</p>`;
    const url = "https://api.open-meteo.com/v1/forecast?latitude=" + weatherLoc.lat + "&longitude=" + weatherLoc.lon +
      "&current=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m" +
      "&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,relative_humidity_2m_mean" +
      "&timezone=auto&forecast_days=7";
    try {
      const ctl = new AbortController();
      const to = setTimeout(() => ctl.abort(), 12000);
      const res = await fetch(url, { signal: ctl.signal }).finally(() => clearTimeout(to));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      weather = await res.json();
      document.dispatchEvent(new CustomEvent("faunamonitor:weather", { detail: weather }));
      renderWeather();
      sensors.syncWithWeather();
    } catch (e) {
      weather = null;
      box.innerHTML = `<p class="muted">Cuaca belum bisa dimuat (${esc(e.name === "AbortError" ? "waktu habis" : e.message)}). Periksa koneksi internet, lalu tekan "Muat ulang cuaca".</p>`;
    }
  }

  function renderWeather() {
    const box = $("wx-body");
    if (!box || !weather) return;
    const c = weather.current || {};
    const risks = pestRisks(weather, 0);
    const days = weather.daily.time.map((_, i) => {
      const d = dayStats(weather, i);
      const rs = pestRisks(weather, i);
      return { d, top: rs[0].lvl, who: rs.filter((r) => r.lvl === rs[0].lvl).map((r) => r.name.split(" (")[0]) };
    });
    box.innerHTML = `
      <div class="wx-now">
        <div><b>${Math.round(c.temperature_2m)}°C</b><span>suhu</span></div>
        <div><b>${Math.round(c.relative_humidity_2m)}%</b><span>kelembapan</span></div>
        <div><b>${Number(c.precipitation || 0).toFixed(1)} mm</b><span>hujan saat ini</span></div>
        <div><b>${Math.round(c.wind_speed_10m)} km/j</b><span>angin</span></div>
      </div>
      <h4 class="wx-sub">Risiko hama hari ini</h4>
      <ul class="wx-risks">
        ${risks.map((r) => `<li class="risk-${LEVEL[r.lvl][1]}"><span class="risk-tag">${LEVEL[r.lvl][0]}</span>
          <b>${esc(r.name)}</b> <i>${esc(r.latin)}</i><small>${esc(r.crop)} · ${esc(r.why)}</small></li>`).join("")}
      </ul>
      <h4 class="wx-sub">7 hari ke depan</h4>
      <div class="wx-days">
        ${days.map(({ d, top, who }) => `<div class="wx-day risk-${LEVEL[top][1]}" title="Risiko ${LEVEL[top][0]}: ${esc(who.join(", "))}">
          <span>${new Date(d.date + "T00:00").toLocaleDateString("id-ID", { weekday: "short" })}</span>
          <b>${Math.round(d.tmax)}°/${Math.round(d.tmin)}°</b>
          <small>${d.rain.toFixed(0)} mm · ${Math.round(d.rh)}%</small>
          <em>${LEVEL[top][0]}</em><small class="wx-who">${top > 1 ? esc(who[0]) + (who.length > 1 ? ` +${who.length - 1}` : "") : "aman"}</small></div>`).join("")}
      </div>
      <p class="wx-foot">Lokasi: ${esc(weatherLoc.name)} (${weatherLoc.lat.toFixed(2)}, ${weatherLoc.lon.toFixed(2)}). Data cuaca Open-Meteo. Risiko adalah perkiraan dari kisaran suhu, kelembapan, dan hujan yang disukai tiap hama; tetap cek langsung ke lahan.</p>`;
  }

  function useMyLocation() {
    if (!navigator.geolocation) return;
    $("wx-loc").disabled = true;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        weatherLoc = { lat: Math.round(pos.coords.latitude * 100) / 100, lon: Math.round(pos.coords.longitude * 100) / 100, name: "Lokasimu" };
        store.set(LOC_KEY, weatherLoc);
        $("wx-loc").disabled = false;
        fetchWeather();
      },
      () => {
        $("wx-loc").disabled = false;
        $("wx-body").insertAdjacentHTML("afterbegin", `<p class="muted">Izin lokasi ditolak, tetap memakai ${esc(weatherLoc.name)}.</p>`);
      },
      { timeout: 8000 },
    );
  }

  // ================= 2. Ambang & titik rawan =================
  function km(a, b) {
    const R = 6371, rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  function hotspots(list) {
    const since = Date.now() - WINDOW_DAYS * 864e5;
    const pts = list.filter((r) => r.pest && r.lat != null && new Date(r.t).getTime() >= since);
    const clusters = [];
    pts.forEach((r) => {
      const c = clusters.find((k) => km(k, r) <= RADIUS_KM);
      if (c) { c.items.push(r); } else clusters.push({ lat: r.lat, lon: r.lon, items: [r] });
    });
    const thr = threshold();
    return clusters.map((c) => ({ ...c, count: c.items.length, over: c.items.length >= thr }))
      .sort((a, b) => b.count - a.count);
  }

  const threshold = () => Math.max(1, Number(store.get(THR_KEY, 3)) || 3);

  function renderHotspots(list) {
    const box = $("hot-body");
    if (!box) return;
    const hs = hotspots(list);
    const over = hs.filter((h) => h.over);
    const bySpecies = {};
    list.filter((r) => r.pest && new Date(r.t).getTime() >= Date.now() - WINDOW_DAYS * 864e5)
      .forEach((r) => { bySpecies[r.name] = (bySpecies[r.name] || 0) + 1; });
    const spRows = Object.entries(bySpecies).sort((a, b) => b[1] - a[1]);
    box.innerHTML = `
      ${over.length
        ? `<div class="hot-alert" role="alert">🚨 ${over.length} titik rawan melewati ambang ${threshold()} temuan hama dalam ${WINDOW_DAYS} hari. Segera cek lahan dan lapor ke penyuluh pertanian (PPL/POPT).</div>`
        : `<div class="hot-ok">Belum ada area yang melewati ambang ${threshold()} temuan hama.</div>`}
      <ul class="hot-list">
        ${hs.length ? hs.slice(0, 5).map((h) => `<li class="${h.over ? "over" : ""}">
            <b>${h.lat.toFixed(3)}, ${h.lon.toFixed(3)}</b> <small>radius ${RADIUS_KM} km</small><br/>
            ${h.count} temuan hama: ${esc([...new Set(h.items.map((i) => i.name))].join(", "))}
          </li>`).join("") : `<li class="muted">Belum ada temuan hama berlokasi dalam ${WINDOW_DAYS} hari terakhir.</li>`}
      </ul>
      ${spRows.length ? `<p class="hot-sp"><b>Per jenis (${WINDOW_DAYS} hari):</b> ${spRows.map(([n, v]) => `${esc(n)} ${v}×`).join(" · ")}</p>` : ""}`;
  }

  function drawHotspotsOnMap(list) {
    const svg = document.querySelector("#mon-map svg");
    if (!svg || !window.FaunaMonitor?.project) return;
    svg.querySelectorAll(".mon-hot").forEach((n) => n.remove());
    const vb = svg.viewBox.baseVal;
    const land = svg.querySelector(".mon-land");
    hotspots(list).forEach((h) => {
      const [x, y] = window.FaunaMonitor.project(h.lon, h.lat);
      const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      c.setAttribute("class", h.over ? "mon-hot over" : "mon-hot");
      c.setAttribute("cx", x.toFixed(2));
      c.setAttribute("cy", y.toFixed(2));
      c.setAttribute("r", Math.max(vb.width / 30, 1.2).toFixed(2));
      const t = document.createElementNS("http://www.w3.org/2000/svg", "title");
      t.textContent = `Titik rawan: ${h.count} temuan hama`;
      c.appendChild(t);
      land.after(c);
    });
  }

  // ================= 3. Indeks keanekaragaman =================
  function diversity(list) {
    const rec = list.filter((r) => r.recognized && r.group !== "Tumbuhan"); // indeks keanekaragaman fauna
    const counts = {};
    rec.forEach((r) => { counts[r.latin || r.name] = counts[r.latin || r.name] || { n: 0, name: r.name, threat: r.threat, pest: r.pest }; counts[r.latin || r.name].n += 1; });
    const N = rec.length, S = Object.keys(counts).length;
    let H = 0;
    Object.values(counts).forEach((c) => { const p = c.n / N; H -= p * Math.log(p); });
    const J = S > 1 ? H / Math.log(S) : 0;
    const native = Object.values(counts).filter((c) => !c.pest).length;
    return { N, S, H, J, counts, native, threatened: Object.values(counts).filter((c) => c.threat) };
  }

  const shannonLabel = (H) => (H < 1 ? ["Rendah", "lo"] : H <= 3 ? ["Sedang", "mid"] : ["Tinggi", "hi"]);

  function renderDiversity(list) {
    const box = $("div-body");
    if (!box) return;
    const d = diversity(list);
    if (!d.N) { box.innerHTML = `<p class="muted">Belum ada satwa yang dikenali. Pindai beberapa foto untuk menghitung indeks.</p>`; return; }
    const [lab, cls] = shannonLabel(d.H);
    const pestShare = d.S ? ((d.S - d.native) / d.S) * 100 : 0;
    box.innerHTML = `
      <div class="div-kpis">
        <div><b>${d.S}</b><span>spesies (kekayaan)</span></div>
        <div><b>${d.H.toFixed(2)}</b><span>indeks Shannon H'</span></div>
        <div><b>${d.J.toFixed(2)}</b><span>kemerataan J'</span></div>
      </div>
      <p class="div-verdict div-${cls}">Keanekaragaman <b>${lab}</b> (H' ${d.H < 1 ? "< 1" : d.H <= 3 ? "1–3" : "> 3"}, kriteria Shannon-Wiener).
        ${pestShare >= 40 ? " Porsi hama/invasif besar (" + pestShare.toFixed(0) + "% spesies): tanda ekosistem terganggu." : ""}</p>
      ${d.threatened.length ? `<p class="div-threat">Spesies terancam tercatat: ${d.threatened.map((t) => `${esc(t.name)} (${esc(t.threat)})`).join(", ")}.</p>` : ""}
      <p class="div-foot">H' = −Σ pᵢ ln pᵢ dari ${d.N} temuan yang dikenali. Makin banyak foto dari satu lokasi, makin akurat gambaran kesehatan lingkungannya.</p>`;
  }

  // ================= 4a. Sensor lahan (simulasi) =================
  const sensors = (() => {
    const defs = [
      { id: "air_t", name: "Suhu udara", unit: "°C", v: 29, min: 18, max: 40, step: 0.25, ok: [20, 33], dp: 1 },
      { id: "air_rh", name: "Kelembapan udara", unit: "%", v: 78, min: 35, max: 100, step: 0.8, ok: [60, 90], dp: 0 },
      { id: "soil_m", name: "Kelembapan tanah", unit: "%", v: 52, min: 10, max: 95, step: 0.7, ok: [40, 75], dp: 0 },
      { id: "soil_ph", name: "pH tanah", unit: "", v: 6.2, min: 4, max: 8.5, step: 0.03, ok: [5.5, 7.0], dp: 1 },
      { id: "light", name: "Cahaya", unit: "klux", v: 40, min: 0, max: 110, step: 2.5, ok: [20, 100], dp: 0 },
    ];
    let timer = null, running = true;
    const seen = new Set();
    const hooks = [];
    const hist = Object.fromEntries(defs.map((d) => [d.id, []]));
    const byId = (id) => defs.find((d) => d.id === id);

    function tick() {
      defs.forEach((d) => {
        if (d.external) return; // dikendalikan modul lain (mis. irigasi)
        const target = d.target ?? d.v;
        d.v += (Math.random() - 0.5) * 2 * d.step + (target - d.v) * 0.05;
      });
      hooks.forEach((fn) => { try { fn(byId); } catch (e) { console.warn(e); } });
      defs.forEach((d) => {
        d.v = Math.min(d.max, Math.max(d.min, d.v));
        hist[d.id].push(d.v);
        if (hist[d.id].length > 30) hist[d.id].shift();
      });
      draw();
    }

    function spark(arr, d) {
      if (arr.length < 2) return "";
      const lo = Math.min(...arr), hi = Math.max(...arr), span = hi - lo || 1;
      const pts = arr.map((v, i) => `${((i / (arr.length - 1)) * 100).toFixed(1)},${(22 - ((v - lo) / span) * 20).toFixed(1)}`).join(" ");
      return `<svg viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}"/></svg>`;
    }

    function status(d) {
      if (d.v < d.ok[0]) return ["Rendah", "warn"];
      if (d.v > d.ok[1]) return ["Tinggi", "warn"];
      return ["Normal", "ok"];
    }

    function draw() {
      const box = $("sensor-body");
      if (!box) return;
      box.innerHTML = defs.map((d) => {
        const [st, cls] = status(d);
        return `<div class="sensor ${cls}">
          <span class="sensor-k">${esc(d.name)}</span>
          <b>${d.v.toFixed(d.dp)}<small>${d.unit ? " " + d.unit : ""}</small></b>
          <span class="sensor-st">${st} <small>(ideal ${d.ok[0]}–${d.ok[1]})</small></span>
          ${spark(hist[d.id], d)}
        </div>`;
      }).join("");
    }

    function schedule() {
      clearInterval(timer);
      timer = null;
      if (running && seen.size && !document.hidden) timer = setInterval(tick, 3000);
      const b = $("sensor-toggle");
      if (b) b.textContent = running ? "Jeda simulasi" : "Lanjutkan simulasi";
    }

    function init() {
      const panel = $("sensor-panel");
      if (!panel) return;
      // nilai cahaya mengikuti jam
      const h = new Date().getHours();
      const light = defs.find((d) => d.id === "light");
      light.target = light.v = h >= 6 && h <= 18 ? 30 + 60 * Math.sin(((h - 6) / 12) * Math.PI) : 0.5;
      for (let i = 0; i < 12; i++) tick();
      if ("IntersectionObserver" in window) {
        const io = new IntersectionObserver((es) => {
          es.forEach((e) => (e.isIntersecting ? seen.add(e.target) : seen.delete(e.target)));
          schedule();
        });
        io.observe(panel);
        document.querySelectorAll("[data-sim-live]").forEach((el) => io.observe(el));
      } else { seen.add(panel); }
      document.addEventListener("visibilitychange", schedule);
      $("sensor-toggle")?.addEventListener("click", () => { running = !running; schedule(); });
      schedule();
    }

    function syncWithWeather() {
      if (!weather?.current) return;
      const t = defs.find((d) => d.id === "air_t"), rh = defs.find((d) => d.id === "air_rh");
      t.target = weather.current.temperature_2m;
      rh.target = weather.current.relative_humidity_2m;
      const soil = defs.find((d) => d.id === "soil_m");
      const rain3 = weather.daily ? dayStats(weather, 0).rain3 : 0;
      soil.target = Math.min(85, 45 + rain3 * 0.8);
    }

    const snapshot = () => defs.map((d) => ({ name: d.name, value: d.v.toFixed(d.dp) + (d.unit ? " " + d.unit : ""), status: status(d)[0], ideal: `${d.ok[0]}–${d.ok[1]}` }));
    const onTick = (fn) => hooks.push(fn);
    const isRunning = () => running;
    return { init, syncWithWeather, snapshot, onTick, byId, isRunning, redraw: () => draw() };
  })();

  // ================= 4b. Laporan siap cetak =================
  function buildReport() {
    const list = window.FaunaMonitor.load();
    const pests = list.filter((r) => r.pest);
    const d = diversity(list);
    const hs = hotspots(list);
    const risks = weather ? pestRisks(weather, 0) : [];
    const pestSpecies = [...new Map(pests.map((p) => [p.name, p])).values()];
    const now = new Date();
    const row = (cells) => `<tr>${cells.map((c) => `<td>${c}</td>`).join("")}</tr>`;
    return `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"/>
<title>Laporan Pemantauan Hama & Lingkungan</title>
<style>
  body{font:12pt/1.5 Georgia,serif;color:#111;margin:18mm 16mm;}
  h1{font:700 20pt/1.2 Arial,sans-serif;margin:0 0 4px}
  h2{font:700 13pt/1.2 Arial,sans-serif;margin:18px 0 6px;border-bottom:1.5px solid #0f2a1e;padding-bottom:3px}
  table{border-collapse:collapse;width:100%;font-size:10.5pt}
  td,th{border:1px solid #bbb;padding:4px 6px;text-align:left;vertical-align:top}
  th{background:#eef2ec}
  .meta{color:#444;font-size:10.5pt}
  .note{font-size:10pt;color:#444}
  .warn{color:#b8164f;font-weight:700}
  ol{margin:4px 0 8px}
  @page{size:A4;margin:0}
</style></head><body>
<h1>Laporan Pemantauan Hama &amp; Lingkungan</h1>
<p class="meta">Pemantauan Lingkungan · dibuat ${now.toLocaleString("id-ID", { dateStyle: "full", timeStyle: "short" })}${weather ? ` · lokasi cuaca: ${esc(weatherLoc.name)} (${weatherLoc.lat.toFixed(2)}, ${weatherLoc.lon.toFixed(2)})` : ""}</p>

<h2>1. Ringkasan</h2>
<table>
${row(["Jumlah temuan", list.length])}
${row(["Hama / spesies invasif", `${pests.length} temuan (${pestSpecies.length} jenis)`])}
${row(["Satwa terancam (CR/EN/VU)", list.filter((r) => r.threat).length])}
${row(["Satwa berbahaya", list.filter((r) => r.danger).length])}
${row(["Titik rawan melewati ambang", `${hs.filter((h) => h.over).length} (ambang ${threshold()} temuan / ${RADIUS_KM} km / ${WINDOW_DAYS} hari)`])}
</table>

<h2>2. Cuaca &amp; risiko hama</h2>
${weather ? `<p>Suhu ${Math.round(weather.current.temperature_2m)} °C, kelembapan ${Math.round(weather.current.relative_humidity_2m)}%, hujan ${Number(weather.current.precipitation || 0).toFixed(1)} mm.</p>
<table><tr><th>Hama</th><th>Tanaman/area</th><th>Risiko</th><th>Alasan</th></tr>
${risks.map((r) => row([`${esc(r.name)} <i>${esc(r.latin)}</i>`, esc(r.crop), r.lvl === 3 ? `<span class="warn">${LEVEL[r.lvl][0]}</span>` : LEVEL[r.lvl][0], esc(r.why)])).join("")}
</table>` : `<p class="note">Data cuaca belum dimuat saat laporan dibuat.</p>`}

<h2>3. Titik rawan hama</h2>
${hs.length ? `<table><tr><th>Koordinat</th><th>Jumlah</th><th>Jenis</th><th>Status</th></tr>
${hs.map((h) => row([`${h.lat.toFixed(3)}, ${h.lon.toFixed(3)}`, h.count, esc([...new Set(h.items.map((i) => i.name))].join(", ")), h.over ? `<span class="warn">Melewati ambang</span>` : "Di bawah ambang"])).join("")}
</table>` : `<p class="note">Tidak ada temuan hama berlokasi dalam ${WINDOW_DAYS} hari terakhir.</p>`}

<h2>4. Keanekaragaman hayati</h2>
${d.N ? `<p>Kekayaan spesies S = ${d.S}, indeks Shannon H' = ${d.H.toFixed(2)} (${shannonLabel(d.H)[0]}), kemerataan J' = ${d.J.toFixed(2)}, dari ${d.N} temuan yang dikenali.${d.threatened.length ? ` Spesies terancam: ${d.threatened.map((t) => `${esc(t.name)} (${esc(t.threat)})`).join(", ")}.` : ""}</p>` : `<p class="note">Belum ada satwa yang dikenali.</p>`}

<h2>5. Hama terdeteksi &amp; cara menangani</h2>
${pestSpecies.length ? pestSpecies.map((p) => `<p><b>${esc(p.name)}</b> <i>${esc(p.latin)}</i>, ${esc(p.pest_type)}</p>
<ol>${window.FaunaMonitor.handlingSteps({ pest_type: p.pest_type, label: p.name, group: p.group }).map(([h, b]) => `<li><b>${esc(h)}.</b> ${esc(b)}</li>`).join("")}</ol>`).join("")
  : `<p class="note">Belum ada hama terdeteksi.</p>`}

<h2>6. Kondisi lahan (sensor simulasi)</h2>
<table><tr><th>Parameter</th><th>Nilai</th><th>Status</th><th>Ideal</th></tr>
${sensors.snapshot().map((s) => row([esc(s.name), esc(s.value), esc(s.status), esc(s.ideal)])).join("")}
</table>
<p class="note">Nilai sensor adalah simulasi untuk demonstrasi, belum dari alat sensor sungguhan.</p>
${agriSection()}

<h2>7. Daftar temuan</h2>
<table><tr><th>Waktu</th><th>Satwa</th><th>Kelompok</th><th>Status</th><th>Yakin</th><th>Lokasi</th></tr>
${list.slice(0, 50).map((r) => row([new Date(r.t).toLocaleString("id-ID", { dateStyle: "short", timeStyle: "short" }), esc(r.name) + (r.demo ? " (contoh)" : ""), esc(r.group), r.pest ? "Hama/invasif" : r.threat ? `Terancam (${esc(r.threat)})` : r.danger ? "Berbahaya" : "-", `${(r.conf * 100).toFixed(0)}%`, r.lat != null ? `${r.lat}, ${r.lon}` : "-"])).join("")}
</table>
${list.some((r) => r.demo) ? `<p class="note">Baris bertanda "(contoh)" adalah data contoh untuk demonstrasi.</p>` : ""}
<p class="note">Identifikasi oleh model AI Pemantauan Lingkungan (MobileNetV2 INT8) dapat keliru; pastikan temuan penting diverifikasi oleh petugas.</p>
</body></html>`;
  }

  function agriSection() {
    const A = window.FaunaAgri;
    if (!A) return "";
    let cal = null;
    try { cal = JSON.parse(localStorage.getItem("faunascan_calendar") || "null"); } catch { cal = null; }
    const irr = A.irrigation.state();
    let html = `<h2>6b. Kalender tanam &amp; irigasi (simulasi)</h2>`;
    if (cal && A.CROPS[cal.crop]) {
      const ev = A.schedule(cal.crop, new Date(cal.date));
      html += `<p>Tanaman: <b>${esc(A.CROPS[cal.crop].name)}</b>, tanam ${new Date(cal.date).toLocaleDateString("id-ID", { dateStyle: "long" })}.</p>
<table><tr><th>Tanggal</th><th>Kegiatan</th></tr>${ev.map((e) => `<tr><td>${e.date.toLocaleDateString("id-ID", { dateStyle: "medium" })}</td><td>${esc(e.label)}</td></tr>`).join("")}</table>`;
    } else {
      html += `<p class="note">Kalender tanam belum diisi.</p>`;
    }
    html += `<p>Irigasi: mode ${irr.auto ? "otomatis" : "manual"}, pompa ${irr.pump ? "menyala" : "mati"}, air terpakai ${irr.liters.toLocaleString("id-ID")} L (simulasi).</p>`;
    return html;
  }

  function printReport() {
    const w = window.open("", "_blank");
    if (!w) { const m = $("mon-msg"); if (m) m.textContent = "Jendela laporan diblokir browser. Izinkan pop-up untuk situs ini."; return; }
    w.document.open();
    w.document.write(buildReport());
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 400);
  }

  // ================= Inisialisasi =================
  function renderAll(list) {
    lastList = list;
    renderHotspots(list);
    renderDiversity(list);
    drawHotspotsOnMap(list);
  }

  function init() {
    if (!$("pantau") || !window.FaunaMonitor) return;
    const thr = $("hot-thr");
    if (thr) {
      thr.value = threshold();
      thr.addEventListener("change", () => { store.set(THR_KEY, Math.max(1, Number(thr.value) || 3)); renderAll(window.FaunaMonitor.load()); });
    }
    $("wx-loc")?.addEventListener("click", useMyLocation);
    $("wx-reload")?.addEventListener("click", fetchWeather);
    $("mon-report")?.addEventListener("click", printReport);
    document.addEventListener("faunamonitor:render", (e) => renderAll(e.detail));
    renderAll(window.FaunaMonitor.load());
    sensors.init();
    fetchWeather();
  }

  window.FaunaMonitorPlus = { buildReport, pestRisks, diversity, hotspots, sensors, dayStats, getWeather: () => weather, getLocation: () => weatherLoc };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
