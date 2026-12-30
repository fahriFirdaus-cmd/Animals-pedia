// Adaptor Vercel untuk fungsi API yang sama dengan Netlify (netlify/functions/api.js).
// Semua permintaan /api/* diarahkan ke sini lewat vercel.json (?p=<sisa path>).
const { handler } = require("../netlify/functions/api.js");

function readRaw(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

module.exports = async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const sub = url.searchParams.get("p") || "";
  url.searchParams.delete("p");
  const qs = Object.fromEntries(url.searchParams.entries());
  const raw = ["POST", "PUT", "PATCH"].includes(req.method) ? await readRaw(req) : Buffer.alloc(0);
  const event = {
    httpMethod: req.method,
    path: `/.netlify/functions/api/${sub}`.replace(/\/+$/, ""),
    queryStringParameters: qs,
    headers: req.headers,
    body: raw.length ? raw.toString("base64") : "",
    isBase64Encoded: raw.length > 0,
  };
  // jalur /verify membaca JSON teks, jadi kirim teks biasa untuk JSON
  const ct = String(req.headers["content-type"] || "");
  if (raw.length && ct.includes("application/json")) {
    event.body = raw.toString("utf8");
    event.isBase64Encoded = false;
  }
  const out = await handler(event);
  res.statusCode = out.statusCode || 200;
  for (const [k, v] of Object.entries(out.headers || {})) res.setHeader(k, v);
  res.end(out.isBase64Encoded ? Buffer.from(out.body || "", "base64") : out.body || "");
};
