# Animals-pedia – Pemantauan Lingkungan

Sistem pemantauan lingkungan multi-platform (Web, Cloud API, Android, terminal): identifikasi satwa, deteksi hama dan penyakit daun, serta pemantauan hama dan cuaca. (Sebelumnya bernama FaunaScan; nama file dan kode internal seperti `faunascan_int8.onnx` tetap dipakai.)
Kode dan dokumentasi lengkap ada di folder [`animals/`](animals/README.md).

- Web dashboard + Netlify Function: `animals/web/` dan `netlify/functions/`
- Cloud API (FastAPI + ONNX Runtime): `animals/api/`
- Aplikasi Android (Kotlin + TFLite): `animals/android/`
