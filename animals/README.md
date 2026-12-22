# 🦁 FaunaScan — Klasifikasi & Ensiklopedia Satwa Multi-Platform

Sistem pengenalan dan analisis satwa berbasis AI multi-platform yang mencakup **6 kelompok utama**:
**Mamalia** (*Mammalia*), **Unggas/Burung** (*Aves*), **Reptil** (*Reptilia*), **Amfibi** (*Amphibia*), **Ikan** (*Pisces*), dan **Invertebrata** (*Arthropoda, Mollusca, Cnidaria, Echinodermata*).

Setiap prediksi dilengkapi nama spesies Indonesia & ilmiah, status konservasi **IUCN Red List**, habitat, diet, fakta biologi dari **National Geographic** & **jurnal zoologi**, serta penolakan otomatis untuk gambar non-hewan (**"Bukan Hewan / Tidak Dikenali"**).

| Platform | Teknologi | Model Bawaan (Siap Pakai) | Model Kustom (Opsional Retraining) |
|---|---|---|---|
| 📱 Aplikasi Android (offline) | Kotlin, Jetpack Compose, TensorFlow Lite | `faunascan_imagenet.tflite` (398 kelas satwa) | `faunascan_int8.tflite` (36 spesies) |
| 🌐 Web Dashboard + Cloud API | FastAPI, ONNX Runtime, HTML/CSS/JS | `faunascan_imagenet_fp32.onnx` (13,96 MB) | `faunascan_int8.onnx` |

## Struktur repositori

```
ml/            animal_kb (398 kelas + data jurnal & NatGeo), config (36 kelas kustom),
               prepare_data, prepare_field, train, convert, evaluate, evaluate_field
api/           Cloud API FastAPI + ONNX Runtime (menyajikan web/)
web/           Web Dashboard + Ensiklopedia Satwa interaktif (HTML/CSS/JS)
android/       Proyek Android Studio (Kotlin + Compose + TFLite)
benchmark/     Uji latensi API & konsistensi lintas platform
notebooks/     FaunaScan_Training_Kompresi_Evaluasi.ipynb (training, kompresi, evaluasi & benchmark di Colab GPU)
scripts/       download_animals.py (unduh foto iNaturalist Research Grade) & download_subset.sh
models/        model ONNX/TFLite + labels.json + meta.json
```

## Cara menjalankan

### A. Langsung jalankan Web Dashboard & Cloud API (lokal)
```bash
python scripts/download_models.py   # unduh BioCLIP-2 & MobileNetV2 ONNX/TFLite
python -m pip install fastapi "uvicorn[standard]" python-multipart onnxruntime pillow numpy
python -m uvicorn api.main:app --host 0.0.0.0 --port 8000
```
Buka **http://localhost:8000**. Dokumentasi API interaktif: **http://localhost:8000/docs**.

### A2. Deploy ke Netlify
Proyek sudah dilengkapi [netlify.toml](../netlify.toml) dan Netlify Serverless Function di `netlify/functions/api.js`:
- **Publish directory:** `animals/web`
- **Functions directory:** `netlify/functions`
- Mode otomatis di Netlify menjalankan **DeepSearch 4 sumber**, **Ensiklopedia 484 spesies (termasuk 31 berbisa & 43 hama global)**, **Verifikasi Satwa**, dan **Browser AI (TensorFlow.js MobileNetV2)** tanpa perlu server Python terpisah.
- *(Opsional)* Untuk memakai **BioCLIP-2** penuh di Netlify, isi Environment Variable `FAUNASCAN_BACKEND_URL` di Netlify dengan URL server FastAPI Anda.

Endpoint:
- `POST /api/predict` (multipart `file`) — identifikasi spesies + profil taksonomi, IUCN, habitat, diet, fakta NatGeo/jurnal, serta `auto_search` otomatis bila belum dikenali
- `GET /api/deepsearch?q=wereng` — DeepSearch paralel lintas Basis Lokal (484 entri termasuk 43 hewan hama/invasif lintas negara), iNaturalist Animalia, Wikipedia ID/EN & GBIF
- `GET /api/labels?group=Invertebrata&pest_only=true&country=Indonesia` — jelajah/filter ensiklopedia satwa & hama global
- `GET /api/stats` — statistik pemindaian sesi
- `GET /api/health` — status model, jumlah kelas, jumlah hama global, dan rujukan ilmiah

### B. Training ulang kustom (36 spesies satwa via iNaturalist / Colab GPU)
Cara termudah: buka `notebooks/FaunaScan_Training_Kompresi_Evaluasi.ipynb` di Google Colab, pilih runtime **T4 GPU**, lalu *Run all* (±40–70 menit). Notebook mengunduh dataset, melatih, mengompresi, mengevaluasi, menguji konsistensi lintas platform, lalu menghasilkan `hasil_faunascan.zip` berisi angka, grafik, dan model `.tflite` untuk Android (`android_assets/`).

Atau jalankan manual (catatan: `convert.py` dan `evaluate.py` menimpa `models/labels.json` & `models/meta.json` versi web/API; pulihkan dengan `git checkout -- models/labels.json models/meta.json` setelah menyalin versi kustomnya ke assets Android):
```bash
python -m pip install -r requirements.txt
python scripts/download_animals.py --max-per-class 120
python ml/prepare_data.py --src data/animals_raw --max-per-class 120
cd ml
python train.py --epochs-head 8 --epochs-ft 12 --ft-layers 60
python convert.py
python evaluate.py
```

### C. Aplikasi Android
1. Model kustom hasil training kelompok sudah terpasang di `android/app/src/main/assets/`: `faunascan_int8.tflite` (MobileNetV2 fine-tuned 36 spesies, kuantisasi INT8, 2,8 MB), `labels.json`, dan `meta.json` (mode `custom_faunascan`, ambang 0,43). Hasil evaluasinya ada di `docs/results/` dan `docs/figures/`. Untuk kembali ke model ImageNet 398 kelas, jalankan `python scripts/download_models.py` lalu kembalikan `labels.json`/`meta.json` dari riwayat Git.
2. Buka folder `android/` di **Android Studio**, tunggu Gradle sync, lalu *Run*.
3. Fitur **"Kirim ke API"**: jalankan Cloud API di laptop lalu isi URL `http://<IP-laptop>:8000` (emulator: `http://10.0.2.2:8000`).

## Rujukan Jurnal Ilmiah & Sumber Data
1. **BioCLIP & TreeOfLife-10M**: Stevens dkk. (2024), *"BioCLIP: A Vision Foundation Model for the Tree of Life"*, **CVPR 2024** (Oral & Best Student Paper).
2. **iNaturalist Dataset**: Van Horn dkk. (2018), *"The iNaturalist Species Classification and Detection Dataset"*, **CVPR 2018** (`arXiv:1707.06642`).
3. **Snapshot Serengeti & LILA BC**: Swanson dkk. (2015), *"Snapshot Serengeti, high-frequency annotated camera trap images of 40 mammalian species in an African savanna"*, **Scientific Data (Nature)**, 2, 150026 (`DOI: 10.1038/sdata.2015.26`).
4. **Animal Image Dataset (Animals-90)**: Sourav Banerjee (Kaggle benchmark dataset untuk klasifikasi multi-kelas mamalia, unggas, reptil, amfibi, ikan, dan serangga).
5. **IUCN Red List of Threatened Species**, **Catalogue of Life (COL)**, **Animal Diversity Web (ADW)**, serta **National Geographic Animals** (*Vertebrates & Invertebrates*).
