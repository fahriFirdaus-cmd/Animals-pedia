/* Pemantauan Lingkungan – Agri: kalender tanam & irigasi otomatis (simulasi).
 * Bergantung pada pantau-plus.js (window.FaunaMonitorPlus) untuk cuaca dan sensor.
 */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* abaikan */ } },
  };
  const CAL_KEY = "faunascan_calendar";
  const DAY = 864e5;
  const fmt = (d) => d.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
  const addDays = (d, n) => new Date(d.getTime() + n * DAY);

  // ================= Kalender tanam =================
  // Umur dan fase adalah perkiraan umum varietas yang banyak ditanam di Indonesia.
  // hari dihitung sejak tanggal tanam (HST); persemaian ditulis negatif.
  const CROPS = {
    padi: {
      name: "Padi sawah", days: 115, soil: [65, 85],
      season: { good: [10, 11, 12, 3, 4], note: "Butuh banyak air: tanam awal musim hujan (Okt–Des) atau Mar–Apr bila ada irigasi." },
      phases: [
        { from: -21, to: 0, label: "Persemaian", kind: "prep" },
        { from: 0, to: 45, label: "Vegetatif (anakan)", kind: "grow" },
        { from: 45, to: 85, label: "Generatif (bunting–berbunga)", kind: "grow" },
        { from: 85, to: 115, label: "Pemasakan", kind: "ripe" },
      ],
      tasks: [
        { day: 7, label: "Pupuk dasar/susulan I (urea + NPK)" },
        { day: 25, label: "Pupuk susulan II, penyiangan" },
        { day: 45, label: "Pupuk susulan III (bila perlu, cek bagan warna daun)" },
        { day: 100, label: "Keringkan sawah 7–10 hari sebelum panen" },
      ],
      pests: [
        { from: 0, to: 21, label: "Keong mas (padi muda)" },
        { from: 30, to: 80, label: "Wereng cokelat" },
        { from: 55, to: 100, label: "Tikus sawah (fase bunting–masak)" },
        { from: 75, to: 95, label: "Walang sangit (bulir masak susu)" },
      ],
    },
    jagung: {
      name: "Jagung", days: 100, soil: [45, 70],
      season: { good: [10, 11, 3, 4], note: "Tanam awal musim hujan atau menjelang akhir hujan; tidak tahan genangan." },
      phases: [
        { from: 0, to: 45, label: "Vegetatif", kind: "grow" },
        { from: 45, to: 75, label: "Berbunga & pengisian biji", kind: "grow" },
        { from: 75, to: 100, label: "Pemasakan", kind: "ripe" },
      ],
      tasks: [
        { day: 7, label: "Pupuk I + sulam benih yang tidak tumbuh" },
        { day: 30, label: "Pupuk II, pembumbunan" },
        { day: 95, label: "Cek kelobot kering, siapkan panen" },
      ],
      pests: [
        { from: 7, to: 40, label: "Ulat grayak (pucuk muda)" },
        { from: 45, to: 80, label: "Penggerek tongkol" },
      ],
    },
    cabai: {
      name: "Cabai", days: 120, soil: [50, 70],
      season: { good: [4, 5, 6, 7], note: "Paling aman di musim kemarau (Apr–Jul); musim hujan rawan antraknosa dan busuk buah." },
      phases: [
        { from: -30, to: 0, label: "Persemaian", kind: "prep" },
        { from: 0, to: 40, label: "Vegetatif", kind: "grow" },
        { from: 40, to: 75, label: "Berbunga & berbuah", kind: "grow" },
        { from: 75, to: 120, label: "Panen bertahap", kind: "ripe" },
      ],
      tasks: [
        { day: -7, label: "Siapkan bedengan tinggi + mulsa plastik" },
        { day: 14, label: "Pasang ajir/penyangga" },
        { day: 30, label: "Pupuk susulan (kocor NPK)" },
      ],
      pests: [
        { from: 0, to: 60, label: "Thrips & kutu daun (vektor virus kuning)" },
        { from: 60, to: 120, label: "Lalat buah" },
      ],
    },
    tomat: {
      name: "Tomat", days: 90, soil: [55, 75],
      season: { good: [4, 5, 6, 7, 8], note: "Cocok di musim kemarau dengan penyiraman teratur; hujan lebat memicu busuk daun." },
      phases: [
        { from: -25, to: 0, label: "Persemaian", kind: "prep" },
        { from: 0, to: 30, label: "Vegetatif", kind: "grow" },
        { from: 30, to: 60, label: "Berbunga & berbuah", kind: "grow" },
        { from: 60, to: 90, label: "Panen bertahap", kind: "ripe" },
      ],
      tasks: [
        { day: 10, label: "Pasang ajir, rempel tunas air" },
        { day: 25, label: "Pupuk susulan" },
      ],
      pests: [
        { from: 0, to: 45, label: "Kutu kebul (vektor virus keriting)" },
        { from: 35, to: 80, label: "Ulat buah (Helicoverpa)" },
      ],
    },
    kedelai: {
      name: "Kedelai", days: 85, soil: [40, 65],
      season: { good: [6, 7, 8, 2, 3], note: "Umumnya ditanam setelah panen padi (MT2/MT3) memanfaatkan sisa lengas tanah." },
      phases: [
        { from: 0, to: 35, label: "Vegetatif", kind: "grow" },
        { from: 35, to: 65, label: "Berbunga & pengisian polong", kind: "grow" },
        { from: 65, to: 85, label: "Pemasakan", kind: "ripe" },
      ],
      tasks: [
        { day: 0, label: "Inokulasi rhizobium pada benih" },
        { day: 20, label: "Penyiangan + pupuk susulan" },
      ],
      pests: [
        { from: 10, to: 45, label: "Ulat grayak" },
        { from: 40, to: 75, label: "Penggerek polong" },
      ],
    },
  };

  function calState() {
    const s = store.get(CAL_KEY, null);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    return s && CROPS[s.crop] ? { crop: s.crop, date: new Date(s.date) } : { crop: "padi", date: today };
  }

  function schedule(crop, plant) {
    const c = CROPS[crop];
    const events = [];
    c.phases.forEach((p) => events.push({ day: p.from, label: `Mulai ${p.label.toLowerCase()}`, kind: p.kind }));
    c.tasks.forEach((t) => events.push({ day: t.day, label: t.label, kind: "task" }));
    c.pests.forEach((p) => events.push({ day: p.from, label: `Waspada ${p.label} (s.d. ${p.to} HST)`, kind: "pest" }));
    events.push({ day: 0, label: "Tanam / pindah tanam", kind: "plant" });
    events.push({ day: c.days, label: "Perkiraan panen", kind: "harvest" });
    const order = { plant: 0, prep: 1, grow: 1, ripe: 1, task: 2, pest: 3, harvest: 4 };
    events.sort((a, b) => a.day - b.day || order[a.kind] - order[b.kind]);
    return events.map((e) => ({ ...e, date: addDays(plant, e.day) }));
  }

  function weatherAdvice(crop) {
    const P = window.FaunaMonitorPlus;
    const w = P?.getWeather?.();
    if (!w?.daily) return "";
    const rain7 = w.daily.precipitation_sum.reduce((a, b) => a + Number(b || 0), 0);
    const tmax = Math.max(...w.daily.temperature_2m_max);
    const tips = [];
    if (crop === "padi" && rain7 < 20) tips.push(`Hujan 7 hari ke depan hanya ${rain7.toFixed(0)} mm: pastikan air irigasi cukup.`);
    if (crop === "padi" && rain7 >= 20) tips.push(`Hujan ${rain7.toFixed(0)} mm dalam 7 hari: cukup untuk padi, jaga saluran pembuangan.`);
    if (crop !== "padi" && rain7 >= 60) tips.push(`Hujan lebat (${rain7.toFixed(0)} mm/7 hari): buat bedengan tinggi dan saluran drainase, waspada penyakit jamur.`);
    if (crop !== "padi" && rain7 < 10) tips.push(`Kering (${rain7.toFixed(0)} mm/7 hari): siram rutin pagi atau sore.`);
    if (tmax >= 34) tips.push(`Suhu bisa mencapai ${Math.round(tmax)}°C: pakai mulsa untuk menjaga kelembapan tanah.`);
    return tips.length ? `<ul class="cal-wx">${tips.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : "";
  }

  function renderCalendar() {
    const box = $("cal-body");
    if (!box) return;
    const { crop, date } = calState();
    const c = CROPS[crop];
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const hst = Math.round((today - date) / DAY);
    const month = date.getMonth() + 1;
    const fit = c.season.good.includes(month);
    const ev = schedule(crop, date);
    const start = Math.min(0, ...c.phases.map((p) => p.from));
    const span = c.days - start;
    const pos = (d) => (((d - start) / span) * 100).toFixed(2);
    const nowPos = hst >= start && hst <= c.days ? pos(hst) : null;
    const activePests = c.pests.filter((p) => hst >= p.from && hst <= p.to);
    const upcoming = ev.filter((e) => e.date >= today).slice(0, 4);

    box.innerHTML = `
      <p class="cal-fit ${fit ? "ok" : "warn"}">${fit ? "✅ Waktu tanam sesuai musim." : "⚠️ Kurang sesuai musim."} ${esc(c.season.note)}</p>
      <div class="cal-bar" role="img" aria-label="Linimasa ${esc(c.name)} dari ${fmt(addDays(date, start))} sampai panen ${fmt(addDays(date, c.days))}">
        ${c.phases.map((p) => `<span class="cal-phase ${p.kind}" style="left:${pos(p.from)}%;width:${(pos(p.to) - pos(p.from)).toFixed(2)}%" title="${esc(p.label)}"><em>${esc(p.label)}</em></span>`).join("")}
        ${c.pests.map((p) => `<span class="cal-pest" style="left:${pos(p.from)}%;width:${(pos(p.to) - pos(p.from)).toFixed(2)}%" title="Rawan: ${esc(p.label)}"></span>`).join("")}
        ${nowPos ? `<span class="cal-now" style="left:${nowPos}%"><b>Hari ini · ${hst} HST</b></span>` : ""}
      </div>
      <div class="cal-scale"><span>${fmt(addDays(date, start))}</span><span>Tanam ${fmt(date)}</span><span>Panen ${fmt(addDays(date, c.days))}</span></div>
      <p class="cal-legend"><span><i class="sw prep"></i>persemaian</span><span><i class="sw grow"></i>tumbuh</span><span><i class="sw ripe"></i>pemasakan/panen</span><span><i class="sw pest"></i>rawan hama</span></p>
      ${hst < start ? `<p class="cal-status">Belum mulai: persemaian dimulai ${fmt(addDays(date, start))}.</p>`
        : hst > c.days ? `<p class="cal-status">Musim ini sudah lewat masa panen (${fmt(addDays(date, c.days))}).</p>`
        : `<p class="cal-status">Sekarang <b>${hst} HST</b>, sisa sekitar <b>${c.days - hst} hari</b> menuju panen.${activePests.length ? ` <span class="cal-alert">Fase rawan: ${esc(activePests.map((p) => p.label).join(", "))}.</span>` : ""}</p>`}
      ${weatherAdvice(crop)}
      <h4 class="wx-sub">Agenda berikutnya</h4>
      <ul class="cal-list">
        ${(upcoming.length ? upcoming : ev.slice(-1)).map((e) => `<li class="k-${e.kind}"><time>${fmt(e.date)}</time> ${esc(e.label)}</li>`).join("")}
      </ul>
      <details class="cal-all"><summary>Lihat semua jadwal (${ev.length})</summary>
        <ul class="cal-list">${ev.map((e) => `<li class="k-${e.kind}"><time>${fmt(e.date)}</time> <small>${e.day >= 0 ? e.day + " HST" : -e.day + " hari sebelum tanam"}</small> ${esc(e.label)}</li>`).join("")}</ul>
      </details>
      <p class="wx-foot">Umur dan fase adalah perkiraan umum; sesuaikan dengan varietas benih dan saran penyuluh pertanian (PPL).</p>`;
  }

  function icsDownload() {
    const { crop, date } = calState();
    const c = CROPS[crop];
    const pad = (n) => String(n).padStart(2, "0");
    const d8 = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
    const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
    const escI = (s) => String(s).replace(/[\\,;]/g, (m) => "\\" + m);
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Pemantauan Lingkungan//Kalender Tanam//ID", "CALSCALE:GREGORIAN"];
    schedule(crop, date).forEach((e, i) => {
      lines.push("BEGIN:VEVENT", `UID:faunascan-${crop}-${d8(date)}-${i}@animalspeida`, `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${d8(e.date)}`, `DTEND;VALUE=DATE:${d8(addDays(e.date, 1))}`,
        `SUMMARY:${escI(`${c.name}: ${e.label}`)}`, "END:VEVENT");
    });
    lines.push("END:VCALENDAR");
    const blob = new Blob([lines.join("\r\n")], { type: "text/calendar;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `kalender_tanam_${crop}_${d8(date)}.ics`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function initCalendar() {
    const sel = $("cal-crop"), inp = $("cal-date");
    if (!sel || !inp) return;
    const st = calState();
    sel.innerHTML = Object.entries(CROPS).map(([k, c]) => `<option value="${k}">${esc(c.name)} (±${c.days} hari)</option>`).join("");
    sel.value = st.crop;
    const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    inp.value = iso(st.date);
    const save = () => {
      const [y, m, d] = (inp.value || iso(new Date())).split("-").map(Number);
      store.set(CAL_KEY, { crop: sel.value, date: new Date(y, m - 1, d).toISOString() });
      renderCalendar();
      irrigation.setCrop(sel.value);
    };
    sel.addEventListener("change", save);
    inp.addEventListener("change", save);
    $("cal-ics")?.addEventListener("click", icsDownload);
    document.addEventListener("faunamonitor:weather", renderCalendar);
    renderCalendar();
  }

  // ================= Irigasi otomatis (simulasi) =================
  const irrigation = (() => {
    const LITERS_PER_TICK = 12;   // debit pompa simulasi per 3 detik
    let auto = true, pump = false, liters = 0, crop = calState().crop;
    const log = [];

    function rainSoon() {
      const w = window.FaunaMonitorPlus?.getWeather?.();
      if (!w?.daily) return { mm: 0, known: false };
      return { mm: Number(w.daily.precipitation_sum[0] || 0) + Number(w.daily.precipitation_sum[1] || 0) * 0.5, known: true };
    }

    function note(msg) {
      log.unshift({ t: new Date(), msg });
      if (log.length > 6) log.length = 6;
    }

    function decide(soil) {
      const [lo, hi] = CROPS[crop].soil;
      const rain = rainSoon();
      if (!auto) return;
      if (!pump && soil.v < lo) {
        if (rain.known && rain.mm >= 8) {
          if (!log[0] || !log[0].msg.startsWith("Ditunda")) note(`Ditunda: tanah ${soil.v.toFixed(0)}% < ${lo}%, tapi prakiraan hujan ${rain.mm.toFixed(0)} mm.`);
        } else {
          pump = true;
          note(`Pompa NYALA: tanah ${soil.v.toFixed(0)}% di bawah ${lo}%.`);
        }
      } else if (pump && soil.v >= (lo + hi) / 2) {
        pump = false;
        note(`Pompa MATI: tanah ${soil.v.toFixed(0)}% sudah cukup.`);
      }
    }

    function tickHook(byId) {
      const soil = byId("soil_m");
      const t = byId("air_t");
      soil.external = true;
      // penguapan: makin panas makin cepat kering
      const evap = 0.35 + Math.max(0, (t.v - 26)) * 0.06;
      soil.v -= evap + (Math.random() - 0.5) * 0.2;
      decide(soil);
      if (pump) { soil.v += 2.2; liters += LITERS_PER_TICK; }
      render(soil.v);
    }

    function render(v) {
      const box = $("irr-body");
      if (!box) return;
      const soilV = v ?? window.FaunaMonitorPlus?.sensors?.byId("soil_m")?.v ?? 0;
      const [lo, hi] = CROPS[crop].soil;
      const rain = rainSoon();
      box.innerHTML = `
        <div class="irr-top">
          <div class="irr-pump ${pump ? "on" : ""}" aria-live="polite"><span class="irr-dot"></span>Pompa ${pump ? "NYALA" : "MATI"}</div>
          <div><b>${soilV.toFixed(0)}%</b><span>kelembapan tanah</span></div>
          <div><b>${lo}–${hi}%</b><span>target ${esc(CROPS[crop].name.toLowerCase())}</span></div>
          <div><b>${liters.toLocaleString("id-ID")} L</b><span>air terpakai</span></div>
        </div>
        <div class="irr-gauge" role="img" aria-label="Kelembapan tanah ${soilV.toFixed(0)} persen, target ${lo} sampai ${hi} persen">
          <span class="irr-band" style="left:${lo}%;width:${hi - lo}%"></span>
          <span class="irr-fill" style="width:${Math.max(0, Math.min(100, soilV)).toFixed(1)}%"></span>
        </div>
        <p class="irr-rule">Aturan: nyalakan pompa bila tanah &lt; ${lo}%, kecuali prakiraan hujan ≥ 8 mm${rain.known ? ` (sekarang ${rain.mm.toFixed(0)} mm)` : " (cuaca belum dimuat)"}; matikan saat mencapai ${Math.round((lo + hi) / 2)}%.</p>
        <ul class="irr-log">${log.length ? log.map((l) => `<li><time>${l.t.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time> ${esc(l.msg)}</li>`).join("") : `<li class="muted">Belum ada keputusan.</li>`}</ul>`;
    }

    function init() {
      const P = window.FaunaMonitorPlus;
      if (!$("irr-panel") || !P?.sensors) return;
      P.sensors.onTick(tickHook);
      const modeBtn = $("irr-mode"), manual = $("irr-manual");
      const sync = () => {
        modeBtn.textContent = auto ? "Mode: otomatis" : "Mode: manual";
        modeBtn.setAttribute("aria-pressed", String(auto));
        manual.textContent = pump ? "Matikan pompa" : "Nyalakan pompa";
        manual.disabled = auto;
      };
      modeBtn.addEventListener("click", () => { auto = !auto; note(auto ? "Beralih ke mode otomatis." : "Beralih ke mode manual."); sync(); render(); });
      manual.addEventListener("click", () => { pump = !pump; note(pump ? "Pompa dinyalakan manual." : "Pompa dimatikan manual."); sync(); render(); });
      P.sensors.onTick(sync);
      document.addEventListener("faunamonitor:weather", () => render());
      sync();
      render();
    }

    function setCrop(c) { crop = c; note(`Target disesuaikan untuk ${CROPS[c].name.toLowerCase()}.`); render(); }
    return { init, setCrop, state: () => ({ auto, pump, liters, crop }) };
  })();

  function init() {
    initCalendar();
    irrigation.init();
  }

  window.FaunaAgri = { CROPS, schedule, irrigation };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
