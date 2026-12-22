# Ringkasan hasil FaunaScan (otomatis dari notebook)

Lingkungan: Google Colab, TensorFlow 2.22.0, ONNX Runtime 1.32.0, CPU 2 core (latensi diukur dengan 2 thread, batch 1).

## Dataset
- Sumber: iNaturalist, utamakan observasi Research Grade (ditambah observasi penangkaran untuk spesies yang jarang), foto berlisensi Creative Commons (atribusi di atribusi_foto.csv).
- 36 spesies dalam 6 kelompok (Amfibi, Ikan, Invertebrata, Mamalia, Reptil, Unggas).
- Total 5393 foto: latih 3809, validasi 792, uji 792.

## Fine-tuning
- MobileNetV2 pretrained ImageNet, transfer learning 2 tahap (8 epoch kepala + 10 epoch fine-tuning 60 lapisan teratas).
- Waktu latih 21.2 menit (GPU Colab). Akurasi validasi terbaik 83.46%.

## Kompresi
- TFLite FP32 9.09 MB menjadi TFLite INT8 2.79 MB (69.3% lebih kecil, 3.3x).
- Akurasi uji: Keras 86.24% vs TFLite INT8 84.34% (selisih -1.90 poin).

## Evaluasi (data uji)
- Keras FP32: akurasi 86.24%, precision 86.75%, recall 86.24%, F1 86.18%.
- TFLite INT8 (Android): akurasi 84.34%, precision 84.95%, recall 84.34%, F1 84.26%.
- Ambang keyakinan terkalibrasi 0.43; gambar non-hewan ditolak 7/12.

## Benchmark per runtime (CPU Colab)
|                        |   ukuran_MB |   akurasi |     F1 |   latensi_rata2_ms |   latensi_p95_ms |   RAM_MB |   sama_dgn_Keras_% |
|:-----------------------|------------:|----------:|-------:|-------------------:|-----------------:|---------:|-------------------:|
| Keras FP32 (referensi) |       25.65 |    0.8624 | 0.8618 |               6.21 |             7.52 |   1796.1 |             100    |
| TFLite FP32            |        9.09 |    0.8624 | 0.8618 |              10.03 |            15.38 |     40.2 |             100    |
| TFLite FP16            |        4.63 |    0.8624 | 0.8617 |               8.73 |            14.87 |     36.6 |              99.87 |
| TFLite INT8            |        2.79 |    0.8434 | 0.8426 |              10.79 |            13.53 |     23.1 |              95.2  |
| ONNX FP32              |        9.1  |    0.8624 | 0.8618 |              11.84 |            27.98 |     71.5 |             100    |
| ONNX INT8              |        2.71 |    0.822  | 0.8228 |              10.28 |            20.35 |     45.8 |              90.15 |

## Server HTTP (ONNX INT8, localhost)
- Inferensi 10.5 ms, round-trip rata-rata 19.86 ms (p95 38.77 ms), throughput 59.24 req/detik (4 klien).

## Konsistensi lintas platform
- Prediksi server (ONNX INT8) sama dengan Android (TFLite INT8) pada 91.67% gambar uji.
- Android TFLite INT8 vs Keras referensi: 95.2%.

## Belum diukur di notebook ini
- Latensi di HP Android asli: catat angka "Inferensi … ms" dari aplikasi setelah memasang android_assets.
