/* FaunaScan model kustom di browser: MobileNetV2 fine-tuned 36 spesies, kuantisasi INT8 (ONNX).
 *
 * Memakai file ONNX yang sama dengan Cloud API dan CLI terminal, dijalankan dengan onnxruntime-web.
 * Praproses meniru Pillow (PIL) Image.resize(..., BILINEAR) yang dipakai saat training dan di server,
 * agar hasil web konsisten dengan platform lain: RGB -> 224x224 -> float32 0..255, format NHWC.
 * Berkas ini juga bisa di-require dari Node.js untuk pengujian konsistensi.
 */
(function (root) {
  "use strict";

  // Resample bilinear bergaya Pillow (filter segitiga, lebar filter ikut skala saat memperkecil),
  // dua tahap (horizontal lalu vertikal) dengan pembulatan ke uint8 di setiap tahap, seperti Pillow.
  function coeffs(inSize, outSize) {
    const scale = inSize / outSize;
    const filterscale = Math.max(scale, 1);
    const support = 1.0 * filterscale;
    const out = [];
    for (let i = 0; i < outSize; i++) {
      const center = (i + 0.5) * scale;
      const xmin = Math.max(Math.trunc(center - support + 0.5), 0);
      const xmax = Math.min(Math.trunc(center + support + 0.5), inSize);
      const w = [];
      let total = 0;
      for (let x = xmin; x < xmax; x++) {
        const t = Math.abs((x - center + 0.5) / filterscale);
        const v = t < 1 ? 1 - t : 0;
        w.push(v);
        total += v;
      }
      for (let k = 0; k < w.length; k++) w[k] = total ? w[k] / total : 0;
      out.push({ xmin, w });
    }
    return out;
  }

  const clip8 = (v) => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));

  /** rgba: Uint8ClampedArray/Uint8Array (w*h*4). Hasil: Float32Array NHWC (size*size*3), nilai 0..255. */
  function resizeToTensor(rgba, w, h, size) {
    const cx = coeffs(w, size);
    const tmp = new Uint8Array(size * h * 3); // hasil tahap horizontal
    for (let y = 0; y < h; y++) {
      const row = y * w * 4;
      for (let i = 0; i < size; i++) {
        const { xmin, w: k } = cx[i];
        let r = 0, g = 0, b = 0;
        for (let j = 0; j < k.length; j++) {
          const p = row + (xmin + j) * 4;
          r += rgba[p] * k[j];
          g += rgba[p + 1] * k[j];
          b += rgba[p + 2] * k[j];
        }
        const o = (y * size + i) * 3;
        tmp[o] = clip8(r); tmp[o + 1] = clip8(g); tmp[o + 2] = clip8(b);
      }
    }
    const cy = coeffs(h, size);
    const outT = new Float32Array(size * size * 3);
    for (let i = 0; i < size; i++) {
      const { xmin, w: k } = cy[i];
      for (let x = 0; x < size; x++) {
        let r = 0, g = 0, b = 0;
        for (let j = 0; j < k.length; j++) {
          const p = ((xmin + j) * size + x) * 3;
          r += tmp[p] * k[j];
          g += tmp[p + 1] * k[j];
          b += tmp[p + 2] * k[j];
        }
        const o = (i * size + x) * 3;
        outT[o] = clip8(r); outT[o + 1] = clip8(g); outT[o + 2] = clip8(b);
      }
    }
    return outT;
  }

  // Keluaran softmax INT8 sudah berupa probabilitas tetapi terkuantisasi, sehingga jumlahnya bisa
  // sedikit meleset dari 1 (mis. 1,03). Jangan di-softmax ulang (itu meratakan keyakinan); cukup dinormalisasi.
  function softmaxIfNeeded(arr) {
    let sum = 0, min = Infinity, max = -Infinity;
    for (const v of arr) { sum += v; if (v < min) min = v; if (v > max) max = v; }
    if (min >= 0 && max <= 1.0001 && sum > 0) return Array.from(arr, (v) => v / sum);
    const m = Math.max(...arr);
    const e = Array.from(arr, (v) => Math.exp(v - m));
    const s = e.reduce((a, b) => a + b, 0);
    return e.map((v) => v / s);
  }

  /** ort: objek onnxruntime-web; baseUrl: folder berisi meta.json, labels.json, dan file .onnx. */
  async function load(ort, baseUrl, fetchFn) {
    const get = fetchFn || ((u) => fetch(u));
    const base = baseUrl.replace(/\/$/, "");
    const meta = await (await get(`${base}/meta.json`)).json();
    const labels = await (await get(`${base}/labels.json`)).json();
    const modelUrl = `${base}/${meta.model_onnx || "faunascan_int8.onnx"}`;
    const buf = await (await get(modelUrl)).arrayBuffer();
    const session = await ort.InferenceSession.create(new Uint8Array(buf), { executionProviders: ["wasm"] });
    const size = Number(meta.img_size || 224);
    const inputName = session.inputNames[0];
    const outputName = session.outputNames[0];

    async function predictRGBA(rgba, w, h, topK = 3) {
      const t0 = (root.performance || Date).now();
      const data = resizeToTensor(rgba, w, h, size);
      const t1 = (root.performance || Date).now();
      const out = await session.run({ [inputName]: new ort.Tensor("float32", data, [1, size, size, 3]) });
      const t2 = (root.performance || Date).now();
      const probs = softmaxIfNeeded(out[outputName].data);
      const order = probs.map((p, i) => [p, i]).sort((a, b) => b[0] - a[0]);
      const best = order[0][1];
      return {
        index: best,
        label: labels[best],
        confidence: probs[best],
        recognized: probs[best] >= Number(meta.threshold || 0.5),
        threshold: Number(meta.threshold || 0.5),
        top: order.slice(0, topK).map(([p, i]) => ({ index: i, label: labels[i], confidence: p })),
        probs,
        preprocess_ms: t1 - t0,
        inference_ms: t2 - t1,
      };
    }

    /** Untuk elemen <img> di browser. */
    async function predictImage(imgEl, topK = 3) {
      const w = imgEl.naturalWidth, h = imgEl.naturalHeight;
      const canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(imgEl, 0, 0);
      return predictRGBA(ctx.getImageData(0, 0, w, h).data, w, h, topK);
    }

    return { meta, labels, size, modelBytes: buf.byteLength, predictRGBA, predictImage };
  }

  const api = { load, resizeToTensor };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.FaunaScanModel = api;
})(typeof window !== "undefined" ? window : globalThis);
