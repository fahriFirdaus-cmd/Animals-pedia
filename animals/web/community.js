/* Pemantauan Lingkungan – Peta Bersama: berbagi temuan secara anonim (opt-in) dan melihat temuan pengguna lain.
 * Server: Netlify Function /.netlify/functions/community (Netlify Blobs). Lokasi dibulatkan ±1 km.
 */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const SHARE_KEY = "faunascan_share";
  const URL_API = "/.netlify/functions/community";
  const shareOn = () => { try { return localStorage.getItem(SHARE_KEY) === "1"; } catch { return false; } };
  let items = [];
  let filter = "all";

  function msg(text) {
    const el = $("com-msg");
    if (el) { el.textContent = text; clearTimeout(msg.t); msg.t = setTimeout(() => { el.textContent = ""; }, 7000); }
  }

  async function share(rec) {
    if (!shareOn() || !rec || rec.demo || !rec.recognized || rec.lat == null) return;
    try {
      const res = await fetch(URL_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: rec.name, latin: rec.latin, group: rec.group, pest: rec.pest, pest_type: rec.pest_type,
          threat: rec.threat, conf: rec.conf, model: rec.model,
          lat: Math.round(rec.lat * 100) / 100, lon: Math.round(rec.lon * 100) / 100, // dibulatkan ±1 km sebelum dikirim
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { msg(`Temuan tidak dibagikan: ${j.detail || "server menolak (" + res.status + ")"}`); return; }
      msg(`"${rec.name}" dibagikan ke peta bersama.`);
      load();
    } catch {
      msg("Temuan tidak dibagikan: peta bersama hanya tersedia di versi online.");
    }
  }

  async function load() {
    const box = $("com-body");
    if (!box) return;
    try {
      const res = await fetch(URL_API, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const j = await res.json();
      items = Array.isArray(j.items) ? j.items : [];
      await render();
    } catch {
      box.innerHTML = `<p class="muted">Peta bersama belum bisa dimuat. Fitur ini berjalan di versi online (animalspeida.netlify.app).</p>`;
    }
  }

  async function render() {
    const box = $("com-body");
    const list = filter === "pest" ? items.filter((i) => i.pest) : items;
    const pests = items.filter((i) => i.pest);
    const bySp = {};
    pests.forEach((p) => { bySp[p.name] = (bySp[p.name] || 0) + 1; });
    const top = Object.entries(bySp).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const species = new Set(items.map((i) => i.latin || i.name)).size;

    // titik dikelompokkan per sel 0,01° supaya kiriman di lokasi sama tidak bertumpuk
    const cells = {};
    list.forEach((i) => {
      const k = `${i.lat},${i.lon}`;
      cells[k] = cells[k] || { lat: i.lat, lon: i.lon, n: 0, pest: 0, names: new Set() };
      cells[k].n += 1; if (i.pest) cells[k].pest += 1; cells[k].names.add(i.name);
    });
    const pts = Object.values(cells);
    const M = window.FaunaMonitor;
    const map = await M.ensureMap();
    let mapHtml = `<p class="muted">Peta tidak dapat dimuat.</p>`;
    if (map) {
      let vb = [0, 0, map.width, map.height];
      const xy = pts.map((c) => ({ c, p: M.project(c.lon, c.lat) }));
      if (xy.length) {
        const xs = xy.map((o) => o.p[0]), ys = xy.map((o) => o.p[1]);
        const w = Math.max(Math.max(...xs) - Math.min(...xs), 60), h = Math.max(Math.max(...ys) - Math.min(...ys), 32);
        const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2;
        const W = w * 1.5, H = Math.max(h * 1.5, W * 0.52);
        vb = [cx - W / 2, cy - H / 2, W, H];
      }
      const r0 = Math.max(vb[2] / 170, 0.5);
      mapHtml = `<svg viewBox="${vb.map((v) => v.toFixed(1)).join(" ")}" role="img" aria-label="Peta bersama: ${pts.length} lokasi">
        <path class="mon-sea" d="${map.sphere}"></path><path class="mon-land" d="${map.land}"></path>
        ${xy.map(({ c, p }) => `<circle class="mon-pt${c.pest ? " pest" : ""}" cx="${p[0].toFixed(2)}" cy="${p[1].toFixed(2)}" r="${(r0 * Math.min(3, 1 + Math.log2(c.n))).toFixed(2)}"><title>${esc([...c.names].join(", "))}: ${c.n} temuan${c.pest ? `, ${c.pest} hama` : ""}</title></circle>`).join("")}
      </svg>`;
    }
    box.innerHTML = `
      <div class="com-kpis">
        <div><b>${items.length}</b><span>temuan dibagikan (30 hari)</span></div>
        <div><b>${pests.length}</b><span>hama / invasif</span></div>
        <div><b>${species}</b><span>spesies</span></div>
      </div>
      <div class="com-map mon-map">${mapHtml}</div>
      ${items.length ? "" : `<p class="mon-map-empty">Belum ada temuan yang dibagikan. Jadilah yang pertama!</p>`}
      ${top.length ? `<p class="hot-sp"><b>Hama terbanyak dilaporkan:</b> ${top.map(([n, v]) => `${esc(n)} ${v}×`).join(" · ")}</p>` : ""}`;
  }

  function init() {
    if (!$("com-panel")) return;
    const cb = $("com-share");
    cb.checked = shareOn();
    cb.addEventListener("change", () => {
      try { localStorage.setItem(SHARE_KEY, cb.checked ? "1" : "0"); } catch { /* abaikan */ }
      if (cb.checked) {
        const geo = $("mon-geo");
        if (geo && !geo.checked) { geo.checked = true; geo.dispatchEvent(new Event("change")); }
        msg("Temuan berikutnya yang dikenali akan dibagikan tanpa nama, lokasi dibulatkan ±1 km.");
      }
    });
    document.querySelectorAll("[name=com-filter]").forEach((r) => r.addEventListener("change", (e) => { filter = e.target.value; render(); }));
    $("com-reload")?.addEventListener("click", load);
    document.addEventListener("faunamonitor:located", (e) => share(e.detail));
    load();
  }

  window.FaunaCommunity = { load, share };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
