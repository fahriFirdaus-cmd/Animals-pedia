// Peta bersama FaunaScan: menerima temuan anonim (opt-in) dan mengembalikan temuan 30 hari terakhir.
// Data disimpan di Netlify Blobs, satu blob per hari. Lokasi dibulatkan ke 0,01° (sekitar 1 km).
import { getStore } from "@netlify/blobs";

const DAYS = 30;
const MAX_PER_DAY = 1500;
const GROUPS = new Set(["Mamalia", "Unggas", "Reptil", "Amfibi", "Ikan", "Invertebrata", "Tumbuhan"]);
const MODELS = new Set(["custom", "imagenet", "daun"]);

const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers });

const dayKey = (d) => `d/${d.toISOString().slice(0, 10)}`;
const clean = (v, max) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, max);
const round2 = (v) => Math.round(Number(v) * 100) / 100;

/** Validasi satu kiriman. Mengembalikan record bersih atau string alasan penolakan. */
export function sanitize(body, now = new Date()) {
  if (!body || typeof body !== "object") return "Format tidak valid.";
  const lat = Number(body.lat), lon = Number(body.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return "Lokasi tidak valid.";
  const name = clean(body.name, 80);
  if (!name) return "Nama satwa kosong.";
  const group = GROUPS.has(body.group) ? body.group : "Lainnya";
  const conf = Math.max(0, Math.min(1, Number(body.conf) || 0));
  if (conf < 0.3) return "Keyakinan terlalu rendah untuk dibagikan.";
  return {
    t: now.toISOString(),
    name,
    latin: clean(body.latin, 80),
    group,
    pest: Boolean(body.pest),
    pest_type: body.pest ? clean(body.pest_type, 120) : "",
    threat: ["CR", "EN", "VU"].includes(body.threat) ? body.threat : "",
    conf: Math.round(conf * 100) / 100,
    model: MODELS.has(body.model) ? body.model : "custom",
    lat: round2(lat),
    lon: round2(lon),
  };
}

export async function handle(req, store, now = new Date()) {
  if (req.method === "GET") {
    const keys = Array.from({ length: DAYS }, (_, i) => dayKey(new Date(now.getTime() - i * 864e5)));
    const days = await Promise.all(keys.map((k) => store.get(k, { type: "json" }).catch(() => null)));
    const items = days.flatMap((d) => (Array.isArray(d) ? d : []));
    items.sort((a, b) => (a.t < b.t ? 1 : -1));
    return json(200, { days: DAYS, count: items.length, items: items.slice(0, 3000) });
  }
  if (req.method === "POST") {
    let body;
    try { body = await req.json(); } catch { return json(400, { detail: "JSON tidak valid." }); }
    const rec = sanitize(body, now);
    if (typeof rec === "string") return json(400, { detail: rec });
    const key = dayKey(now);
    const list = (await store.get(key, { type: "json" }).catch(() => null)) || [];
    if (list.length >= MAX_PER_DAY) return json(429, { detail: "Kuota kiriman hari ini penuh, coba besok." });
    list.push(rec);
    await store.setJSON(key, list);
    return json(201, { ok: true, item: rec });
  }
  return json(405, { detail: "Metode tidak didukung." });
}

export default async (req) => handle(req, getStore("faunascan-community"));
