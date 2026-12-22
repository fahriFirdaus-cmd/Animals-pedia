# docs

Hasil training, kompresi, dan evaluasi model kustom FaunaScan (MobileNetV2 fine-tuned, 36 spesies) dari notebook
`notebooks/FaunaScan_Training_Kompresi_Evaluasi.ipynb` yang dijalankan di Google Colab (GPU T4).

- `results/RINGKASAN_UNTUK_MAKALAH.md`: ringkasan semua angka.
- `results/evaluasi_model.csv`, `evaluation.json`: akurasi, precision, recall, F1, latensi, RAM per varian model.
- `results/ukuran_model.csv`: ukuran model sebelum dan sesudah kompresi.
- `results/report_*.txt`, `cm_*.csv`: laporan per spesies dan confusion matrix tiap varian.
- `results/konsistensi_*.csv`, `benchmark_server_http.json`: konsistensi lintas runtime dan benchmark server HTTP.
- `results/threshold.json`: ambang keyakinan terkalibrasi dan uji penolakan gambar non-hewan.
- `results/dataset_per_spesies.csv`, `atribusi_foto.csv`: pembagian dataset dan atribusi lisensi setiap foto iNaturalist.
- `figures/`: kurva training, confusion matrix, grafik ukuran & latensi, dan konsistensi lintas platform.
