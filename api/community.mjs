// Peta bersama di Vercel: logika sama dengan netlify/functions/community.mjs,
// penyimpanan memakai Upstash Redis (REST) bila variabel lingkungannya tersedia.
import { handle } from "../netlify/functions/community.mjs";

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || "";
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "";

async function redis(cmd) {
  const res = await fetch(URL_, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
  });
  if (!res.ok) throw new Error(`Redis ${res.status}`);
  return (await res.json()).result;
}

const store = {
  async get(key) {
    const v = await redis(["GET", `faunascan-community:${key}`]);
    return v ? JSON.parse(v) : null;
  },
  async setJSON(key, value) {
    // simpan 35 hari; peta hanya menampilkan 30 hari terakhir
    await redis(["SET", `faunascan-community:${key}`, JSON.stringify(value), "EX", 35 * 86400]);
  },
};

const notReady = () =>
  new Response(JSON.stringify({ detail: "Peta bersama belum diaktifkan di server ini (penyimpanan belum dihubungkan)." }), {
    status: 503,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

export async function GET(request) {
  return URL_ && TOKEN ? handle(request, store) : notReady();
}
export async function POST(request) {
  return URL_ && TOKEN ? handle(request, store) : notReady();
}
