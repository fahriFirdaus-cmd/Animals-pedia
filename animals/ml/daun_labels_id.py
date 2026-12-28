"""Label Bahasa Indonesia untuk 38 kelas PlantVillage (urutan sama dengan TFDS `plant_village`).

Dipakai notebook DaunScan untuk membuat labels.json. Saran penanganan mengutamakan cara budidaya,
fisik, dan hayati (Pengendalian Hama Terpadu); fungisida/pestisida kimia hanya bila perlu dan sesuai label.
"""

SEHAT = "Daun tampak sehat. Lanjutkan perawatan: pemupukan berimbang, penyiraman teratur, dan pantau tanaman tiap minggu."

# (id TFDS, tanaman, kondisi, penyebab/patogen, saran)
CLASSES = [
    ("Apple___Apple_scab", "Apel", "Kudis apel", "Venturia inaequalis (jamur)",
     "Buang dan musnahkan daun gugur yang terinfeksi, pangkas agar tajuk terbuka dan cepat kering; gunakan fungisida berbahan tembaga/belerang hanya saat musim lembap."),
    ("Apple___Black_rot", "Apel", "Busuk hitam", "Botryosphaeria obtusa (jamur)",
     "Pangkas cabang mati dan buah mumi, musnahkan sisa tanaman; jaga sanitasi kebun."),
    ("Apple___Cedar_apple_rust", "Apel", "Karat cedar-apel", "Gymnosporangium juniperi-virginianae (jamur)",
     "Jauhkan dari tanaman inang juniper/cedar, pangkas bagian terinfeksi, pilih varietas tahan."),
    ("Apple___healthy", "Apel", "Sehat", "-", SEHAT),
    ("Blueberry___healthy", "Blueberry", "Sehat", "-", SEHAT),
    ("Cherry___healthy", "Ceri", "Sehat", "-", SEHAT),
    ("Cherry___Powdery_mildew", "Ceri", "Embun tepung", "Podosphaera clandestina (jamur)",
     "Perbaiki sirkulasi udara dengan pemangkasan, hindari pupuk nitrogen berlebih; semprot belerang atau larutan baking soda pada gejala awal."),
    ("Corn___Cercospora_leaf_spot Gray_leaf_spot", "Jagung", "Bercak daun kelabu", "Cercospora zeae-maydis (jamur)",
     "Rotasi tanaman dengan non-jagung, benamkan sisa tanaman, gunakan varietas tahan dan jarak tanam yang tidak terlalu rapat."),
    ("Corn___Common_rust", "Jagung", "Karat daun", "Puccinia sorghi (jamur)",
     "Tanam varietas tahan karat dan tanam serempak; cabut daun bawah yang parah; fungisida hanya bila serangan berat sebelum berbunga."),
    ("Corn___healthy", "Jagung", "Sehat", "-", SEHAT),
    ("Corn___Northern_Leaf_Blight", "Jagung", "Hawar daun", "Exserohilum turcicum (jamur)",
     "Rotasi tanaman, bersihkan sisa panen, pilih varietas tahan hawar, hindari kelembapan berlebih."),
    ("Grape___Black_rot", "Anggur", "Busuk hitam", "Guignardia bidwellii (jamur)",
     "Buang buah mumi dan daun terinfeksi, pangkas agar tajuk kering; sanitasi kebun sebelum musim hujan."),
    ("Grape___Esca_(Black_Measles)", "Anggur", "Esca (campak hitam)", "Kompleks jamur kayu (Phaeomoniella dkk.)",
     "Pangkas dan musnahkan kayu sakit, lindungi luka pangkasan, hindari memangkas saat hujan."),
    ("Grape___healthy", "Anggur", "Sehat", "-", SEHAT),
    ("Grape___Leaf_blight_(Isariopsis_Leaf_Spot)", "Anggur", "Hawar daun", "Pseudocercospora vitis (jamur)",
     "Buang daun bergejala, jaga jarak tanam dan sirkulasi udara, hindari penyiraman dari atas daun."),
    ("Orange___Haunglongbing_(Citrus_greening)", "Jeruk", "CVPD / Huanglongbing", "Candidatus Liberibacter (bakteri, vektor kutu loncat Diaphorina citri)",
     "Belum ada obatnya: cabut dan musnahkan pohon sakit, kendalikan kutu loncat, gunakan bibit jeruk bebas penyakit berlabel. Laporkan ke petugas POPT."),
    ("Peach___Bacterial_spot", "Persik", "Bercak bakteri", "Xanthomonas arboricola pv. pruni (bakteri)",
     "Pilih varietas tahan, pangkas bagian sakit, hindari luka pada tanaman; bakterisida tembaga bila perlu."),
    ("Peach___healthy", "Persik", "Sehat", "-", SEHAT),
    ("Pepper,_bell___Bacterial_spot", "Paprika", "Bercak bakteri", "Xanthomonas spp. (bakteri)",
     "Gunakan benih sehat/bebas patogen, rotasi tanaman, siram di pangkal (bukan daun), buang daun sakit."),
    ("Pepper,_bell___healthy", "Paprika", "Sehat", "-", SEHAT),
    ("Potato___Early_blight", "Kentang", "Bercak kering (early blight)", "Alternaria solani (jamur)",
     "Rotasi tanaman, buang daun bawah yang bergejala, pemupukan berimbang (kalium cukup); fungisida bila meluas."),
    ("Potato___healthy", "Kentang", "Sehat", "-", SEHAT),
    ("Potato___Late_blight", "Kentang", "Busuk daun (late blight)", "Phytophthora infestans (oomycete)",
     "Penyakit cepat menyebar saat lembap: cabut tanaman sakit, perbaiki drainase, gunakan bibit sehat; fungisida protektan saat musim hujan sesuai saran PPL."),
    ("Raspberry___healthy", "Raspberry", "Sehat", "-", SEHAT),
    ("Soybean___healthy", "Kedelai", "Sehat", "-", SEHAT),
    ("Squash___Powdery_mildew", "Labu", "Embun tepung", "Podosphaera xanthii (jamur)",
     "Buang daun parah, jaga jarak tanam; semprot belerang, larutan susu encer, atau baking soda pada gejala awal."),
    ("Strawberry___healthy", "Stroberi", "Sehat", "-", SEHAT),
    ("Strawberry___Leaf_scorch", "Stroberi", "Hangus daun", "Diplocarpon earlianum (jamur)",
     "Buang daun sakit, pakai mulsa agar percikan tanah tidak naik ke daun, ganti tanaman tua."),
    ("Tomato___Bacterial_spot", "Tomat", "Bercak bakteri", "Xanthomonas spp. (bakteri)",
     "Gunakan benih sehat, rotasi tanaman, hindari penyiraman dari atas, buang daun bergejala; bakterisida tembaga bila perlu."),
    ("Tomato___Early_blight", "Tomat", "Bercak kering (early blight)", "Alternaria solani (jamur)",
     "Buang daun bawah yang bergejala, pasang mulsa, rotasi tanaman, pemupukan berimbang."),
    ("Tomato___healthy", "Tomat", "Sehat", "-", SEHAT),
    ("Tomato___Late_blight", "Tomat", "Busuk daun (late blight)", "Phytophthora infestans (oomycete)",
     "Cabut dan musnahkan tanaman sakit, perbaiki drainase dan jarak tanam; fungisida protektan saat musim hujan sesuai saran PPL."),
    ("Tomato___Leaf_Mold", "Tomat", "Jamur daun", "Passalora fulva (jamur)",
     "Kurangi kelembapan (ventilasi, jarak tanam), buang daun sakit, pilih varietas tahan."),
    ("Tomato___Septoria_leaf_spot", "Tomat", "Bercak septoria", "Septoria lycopersici (jamur)",
     "Buang daun bawah yang bergejala, mulsa, rotasi tanaman, hindari bekerja di kebun saat daun basah."),
    ("Tomato___Spider_mites Two-spotted_spider_mite", "Tomat", "Tungau laba-laba", "Tetranychus urticae (tungau)",
     "Semprot air ke balik daun, lepas predator alami (tungau Phytoseiulus), gunakan minyak nimba atau sabun insektisida."),
    ("Tomato___Target_Spot", "Tomat", "Bercak target", "Corynespora cassiicola (jamur)",
     "Buang daun sakit, perbaiki sirkulasi udara, rotasi tanaman."),
    ("Tomato___Tomato_mosaic_virus", "Tomat", "Virus mosaik", "Tomato mosaic virus (ToMV)",
     "Tidak bisa diobati: cabut tanaman sakit, cuci tangan dan alat dengan sabun, gunakan benih sehat dan varietas tahan."),
    ("Tomato___Tomato_Yellow_Leaf_Curl_Virus", "Tomat", "Virus kuning keriting", "TYLCV (vektor kutu kebul Bemisia tabaci)",
     "Cabut tanaman sakit, kendalikan kutu kebul (perangkap kuning, kelambu/net, tanaman pembatas jagung), gunakan varietas tahan."),
]
assert len(CLASSES) == 38


def labels_json(include_not_leaf=False):
    out = []
    for i, (cid, crop, cond, cause, advice) in enumerate(CLASSES):
        healthy = cond == "Sehat"
        out.append({
            "index": i, "id": cid, "group": "Tumbuhan", "crop": crop, "condition": cond,
            "name": f"{crop} – {cond}", "latin": cause, "healthy": healthy,
            "is_pest": False, "is_disease": not healthy,
            "iucn": "-", "habitat": "-", "diet": "-",
            "fact": f"Kelas PlantVillage: {cid}.",
            "advice": advice,
            "sources": "PlantVillage (Hughes & Salathé, 2015); Mohanty dkk. 2016",
        })
    if include_not_leaf:
        # Kelas penolak: foto yang bukan daun tanaman (dilatih dari contoh gambar ImageNet non-tumbuhan)
        out.append({
            "index": len(out), "id": "not_leaf", "group": "-", "crop": "-", "condition": "Bukan daun",
            "name": "Bukan foto daun", "latin": "-", "healthy": False, "is_pest": False, "is_disease": False,
            "not_leaf": True, "iucn": "-", "habitat": "-", "diet": "-",
            "fact": "Foto ini tidak terlihat seperti daun tanaman.",
            "advice": "Foto satu helai daun dari dekat, dengan latar polos dan cahaya terang. Untuk satwa, pakai model FaunaScan.",
            "sources": "-",
        })
    return out
