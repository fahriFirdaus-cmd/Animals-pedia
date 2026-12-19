"""Konfigurasi bersama untuk pipeline pelatihan kustom FaunaScan (36 spesies hewan, 6 kelompok taksonomi).

Untuk inferensi siap pakai (tanpa training ulang), FaunaScan juga menyediakan basis 398 kelas hewan
pada model pretrained ImageNet-1k MobileNetV2 (lihat ml/animal_kb.py dan models/labels.json).
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
SPLIT_DIR = DATA_DIR / "split"
MODEL_DIR = ROOT / "models"
FIG_DIR = ROOT / "docs" / "figures"
RESULT_DIR = ROOT / "docs" / "results"

IMG_SIZE = 224
BATCH_SIZE = 32
SEED = 42

DEFAULT_THRESHOLD = 0.45

# (folder_id, group, name_id, latin, iucn, habitat, diet, fact, advice)
# Urutan = urutan alfabetis folder_id (sama dengan image_dataset_from_directory).
CLASSES = [
    # --- AMFIBI (6) ---
    ("Ambystoma_mexicanum", "Amfibi", "Axolotl", "Ambystoma mexicanum", "Critically Endangered (CR)",
     "Danau & kanal Xochimilco, Meksiko", "Karnivora (ikan kecil, cacing, larva)",
     "Salamander neotenik yang mempertahankan insang seumur hidup serta mampu meregenerasi anggota tubuh dan organ (NatGeo).",
     "Berstatus Kritis (CR); lindungi perairan Xochimilco dari polusi dan ikan invasif."),
    ("Dendrobates_tinctorius", "Amfibi", "Katak Panah Beracun", "Dendrobates tinctorius", "Least Concern (LC)",
     "Hutan hujan tropis Amerika Tengah & Selatan", "Insektivora (semut, tungau beracun)",
     "Warna cerah aposematik memperingatkan predator; racunnya berasal dari diet semut hutan liar (NatGeo).",
     "Spesies indikator kesehatan hutan hujan tropis."),
    ("Hyla_arborea", "Amfibi", "Katak Pohon", "Hyla arborea", "Least Concern (LC)",
     "Tajuk semak dan hutan lembap dekat air", "Insektivora (serangga terbang)",
     "Memiliki bantalan jari perekat untuk memanjat daun basah dan kantung suara besar.",
     "Peka terhadap pestisida; jaga vegetasi lembap tepi kolam."),
    ("Lithobates_catesbeianus", "Amfibi", "Katak Lembu (Bullfrog)", "Lithobates catesbeianus", "Least Concern (LC)",
     "Rawa, kolam, dan danau berarus tenang", "Karnivora (serangga, katak kecil, ikan)",
     "Katak sejati terbesar di Amerika Utara dengan panggilan suara menyerupai lenguhan sapi.",
     "Jangan dilepaskan di luar habitat asli karena bersifat invasif."),
    ("Litoria_caerulea", "Amfibi", "Katak Pohon Hijau Australia", "Litoria caerulea", "Least Concern (LC)",
     "Hutan tropis, sabana lembap Australia & Papua", "Insektivora",
     "Sekresi kulitnya mengandung peptida antibakteri yang diteliti dalam jurnal farmakologi.",
     "Pertahankan kualitas habitat lahan basah Papua-Australia."),
    ("Salamandra_salamandra", "Amfibi", "Salamander Api", "Salamandra salamandra", "Vulnerable (VU)",
     "Hutan lembap berdaun lebar Eropa", "Insektivora (cacing, siput, serangga)",
     "Pola kuning-hitam memperingatkan predator akan kelenjar racun di kulitnya.",
     "Rentan terhadap wabah jamur Bsal; jaga kebersihan alas kaki saat mendaki."),

    # --- IKAN (6) ---
    ("Amphiprion_ocellaris", "Ikan", "Ikan Badut (Clownfish)", "Amphiprion ocellaris", "Least Concern (LC)",
     "Terumbu karang Indo-Pasifik & Indonesia", "Omnivora (zooplankton, alga)",
     "Bersimbiosis dengan anemon beracun berkat lapisan lendir pelindung khusus (NatGeo).",
     "Lindungi terumbu karang dan hindari penangkapan ikan hias dengan sianida."),
    ("Carcharodon_carcharias", "Ikan", "Hiu Putih Besar", "Carcharodon carcharias", "Vulnerable (VU)",
     "Perairan pesisir & samudra beriklim sedang", "Karnivora (anjing laut, ikan besar)",
     "Predator puncak dengan ampula Lorenzini pendeteksi medan listrik mangsa (NatGeo).",
     "Berstatus Rentan (VU); dukung larangan perburuan sirip hiu."),
    ("Dasyatis_pastinaca", "Ikan", "Ikan Pari Sengat", "Dasyatis pastinaca", "Vulnerable (VU)",
     "Dasar laut berpasir pesisir & estuari", "Karnivora bentik (kerang, kepiting)",
     "Berenang dengan sirip dada lebar dan memiliki duri berbisa di pangkal ekor.",
     "Geser kaki di pasir saat berjalan di perairan dangkal agar tidak terinjak."),
    ("Hippocampus_kuda", "Ikan", "Kuda Laut", "Hippocampus kuda", "Vulnerable (VU)",
     "Padang lamun, bakau, dan terumbu karang Indo-Pasifik", "Karnivora kecil (krustasea mikro)",
     "Satu-satunya kelompok ikan di mana individu jantan yang mengandung dan melahirkan ratusan anak (NatGeo).",
     "Berstatus Rentan (VU); hentikan perdagangan kuda laut kering."),
    ("Pterois_volitans", "Ikan", "Ikan Lepu Ayam (Lionfish)", "Pterois volitans", "Least Concern (LC)",
     "Terumbu karang Indo-Pasifik", "Karnivora (ikan karang kecil, udang)",
     "Sirip kipasnya mengandung duri berbisa kuat sebagai pertahanan dari pemangsa.",
     "BERBISA! Amati tanpa menyentuh saat menyelam."),
    ("Sphyrna_lewini", "Ikan", "Hiu Martil", "Sphyrna lewini", "Critically Endangered (CR)",
     "Perairan tropis pesisir hingga samudra terbuka", "Karnivora (ikan, pari, cumi)",
     "Kepala berbentuk palu memberi pandangan 360° dan meningkatkan sensor elektromagnetik (NatGeo).",
     "Berstatus Kritis (CR); lindungi dari tangkapan sampingan jaring."),

    # --- INVERTEBRATA (6) ---
    ("Apis_mellifera", "Invertebrata", "Lebah Madu", "Apis mellifera", "Data Deficient (DD)",
     "Hutan, padang bunga, peternakan lebah global", "Nektarivora & palinivora",
     "Penyerbuk utama tanaman pangan yang berkomunikasi lewat tarian goyang (waggle dance) (NatGeo).",
     "Tanam bunga kaya nektar dan kurangi pestisida saat tanaman berbunga."),
    ("Anisoptera_dragonfly", "Invertebrata", "Capung", "Anisoptera", "Least Concern (LC)",
     "Sungai, danau, rawa air tawar bersih", "Karnivora (nyamuk, lalat)",
     "Predator udara dengan tingkat keberhasilan berburu >95% berkat 4 sayap independen (NatGeo).",
     "Bioindikator air tawar bersih; larvanya memangsa jentik nyamuk."),
    ("Chrysaora_jellyfish", "Invertebrata", "Ubur-ubur", "Scyphozoa", "Not Evaluated (NE)",
     "Samudra dan perairan pesisir global", "Karnivora (plankton, ikan kecil)",
     "Tubuhnya >95% air tanpa otak atau jantung dan memiliki sel penyengat nematosista (NatGeo).",
     "Jangan menyentuh ubur-ubur yang terdampar di pantai."),
    ("Danaus_plexippus", "Invertebrata", "Kupu-kupu Monarch", "Danaus plexippus", "Vulnerable (VU)",
     "Padang rumput & hutan konifer oyamel", "Nektar (dewasa); daun milkweed (ulat)",
     "Bermigrasi multi-generasi hingga 4.000 km melintasi Amerika Utara (NatGeo).",
     "Tanam tumbuhan inang asli dan lindungi hutan peristirahatan musim dingin."),
    ("Octopus_vulgaris", "Invertebrata", "Gurita", "Octopus vulgaris", "Least Concern (LC)",
     "Terumbu karang dan dasar laut berbatu", "Karnivora (kepiting, kerang, ikan)",
     "Invertebrata paling cerdas dengan tiga jantung, darah biru tembaga, dan sel kromatofora pengubah warna instan (NatGeo).",
     "Hormati perairan karang dan dukung perikanan gurita berkelanjutan."),
    ("Scorpiones_scorpion", "Invertebrata", "Kalajengking", "Scorpiones", "Least Concern (LC)",
     "Gurun, hutan hujan tropis, bawah batu", "Karnivora (serangga, laba-laba)",
     "Eksoskeletonnya memancarkan fluoresensi biru-hijau di bawah sinar ultraviolet (NatGeo).",
     "Beberapa spesies berbisa berbahaya; periksa sepatu dan alas tidur di alam."),

    # --- MAMALIA (6) ---
    ("Acinonyx_jubatus", "Mamalia", "Cheetah", "Acinonyx jubatus", "Vulnerable (VU)",
     "Sabana terbuka dan semi-gurun Afrika", "Karnivora (gazelle, impala)",
     "Mamalia darat tercepat di Bumi (~100–112 km/jam) dengan tulang belakang superlentur (NatGeo).",
     "Berstatus Rentan (VU); membutuhkan koridor sabana luas."),
    ("Ailuropoda_melanoleuca", "Mamalia", "Panda Raksasa", "Ailuropoda melanoleuca", "Vulnerable (VU)",
     "Hutan bambu pegunungan berkabut Tiongkok", "Herbivora spesialis (>99% bambu)",
     "Memiliki 'ibu jari semu' untuk menggenggam batang bambu sepanjang hari (NatGeo).",
     "Ikon pemulihan konservasi global dari status Terancam menjadi Rentan."),
    ("Elephas_maximus", "Mamalia", "Gajah Asia / Sumatra", "Elephas maximus", "Endangered (EN)",
     "Hutan tropis Asia Selatan & Tenggara", "Herbivora (rumput, bambu, kulit kayu, buah)",
     "Memiliki kecerdasan emosional tinggi serta belalai tersusun dari puluhan ribu otot (NatGeo).",
     "Gajah Sumatra berstatus Kritis (CR); lindungi koridor jelajah dari konflik lahan."),
    ("Panthera_leo", "Mamalia", "Singa", "Panthera leo", "Vulnerable (VU)",
     "Sabana Afrika & Hutan Gir India", "Karnivora sosial (zebra, wildebeest)",
     "Satu-satunya kucing besar yang hidup berkelompok (pride) (NatGeo).",
     "Populasi menurun akibat penyusutan habitat dan konflik ternak."),
    ("Panthera_tigris", "Mamalia", "Harimau", "Panthera tigris", "Endangered (EN)",
     "Hutan hujan tropis, bakau, dan taiga Asia", "Karnivora puncak (rusa, babi hutan)",
     "Kucing terbesar di dunia; pola belangnya unik pada tiap individu seperti sidik jari (NatGeo; IUCN).",
     "Harimau Sumatra berstatus Kritis (CR); stop perburuan dan jerat hutan."),
    ("Pongo_pygmaeus", "Mamalia", "Orangutan", "Pongo pygmaeus / abelii", "Critically Endangered (CR)",
     "Hutan hujan tropis Kalimantan & Sumatra", "Frugivora & omnivora (buah, daun muda)",
     "Kera besar arboreal terbesar dan satu-satunya di Asia yang mampu memakai alat (NatGeo; IUCN).",
     "Semua spesies orangutan berstatus Kritis (CR) dan dilindungi penuh."),

    # --- REPTIL (6) ---
    ("Alligator_mississippiensis", "Reptil", "Aligator Amerika", "Alligator mississippiensis", "Least Concern (LC)",
     "Rawa air tawar dan muara Amerika Tenggara", "Karnivora (ikan, kura-kura, mamalia kecil)",
     "Insinyur ekosistem yang menggali kolam air penyelamat satwa saat kemarau (NatGeo).",
     "Jangan memberi makan aligator liar."),
    ("Chamaeleo_calyptratus", "Reptil", "Bunglon", "Chamaeleonidae", "Least Concern (LC)",
     "Pepohonan dan semak tropis", "Insektivora",
     "Mengubah warna lewat kristal sel kulit, bermata 360° independen, dan berlidah balistik (NatGeo).",
     "Hindari perdagangan satwa tangkapan alam."),
    ("Chelonia_mydas", "Reptil", "Penyu Hijau", "Chelonia mydas", "Endangered (EN)",
     "Laut tropis berpadang lamun & pantai peneluran", "Herbivora laut saat dewasa (lamun, alga)",
     "Bermigrasi ribuan kilometer dan kembali bertelur di pantai tempat ia menetas (NatGeo).",
     "Berstatus Terancam Punah (EN); jaga pantai bebas sampah plastik dan cahaya."),
    ("Iguana_iguana", "Reptil", "Iguana Hijau", "Iguana iguana", "Least Concern (LC)",
     "Hutan hujan tropis dekat sungai", "Herbivora (daun, buah, bunga)",
     "Memiliki organ parietal ('mata ketiga') di kepala pendeteksi bayangan pemangsa (NatGeo).",
     "Jangan melepas iguana peliharaan ke alam liar Indonesia."),
    ("Naja_naja", "Reptil", "Ular Kobra", "Naja spp.", "Least Concern (LC)",
     "Hutan terbuka, sawah, dan area pedesaan Asia", "Karnivora (tikus, katak)",
     "Mengembangkan tudung leher saat terancam dan memiliki bisa neurotoksik kuat (NatGeo).",
     "SANGAT BERBISA! Jangan mendekat; hubungi petugas penyelamat satwa."),
    ("Varanus_komodoensis", "Reptil", "Komodo", "Varanus komodoensis", "Endangered (EN)",
     "Pulau Komodo, Rinca, Flores (Indonesia)", "Karnivora puncak (rusa, babi hutan, bangkai)",
     "Kadal terbesar di dunia; memiliki kelenjar bisa antikoagulan dan penciuman tajam (NatGeo; IUCN).",
     "Endemik Indonesia berstatus Terancam Punah (EN); wajib menjaga jarak aman."),

    # --- UNGGAS (6) ---
    ("Buceros_rhinoceros", "Unggas", "Burung Rangkong / Enggang", "Bucerotidae", "Vulnerable (VU)",
     "Hutan hujan primer kanopi tinggi Asia Tenggara", "Frugivora & omnivora (buah ara, serangga)",
     "'Petani hutan' penebar biji pohon besar; betina mengerami telur terkurung di lubang pohon (NatGeo).",
     "Lindungi pohon besar berlubang di hutan primer."),
    ("Cacatua_galerita", "Unggas", "Kakatua Jambul Kuning", "Cacatua galerita / sulphurea", "Critically Endangered (CR)",
     "Hutan hujan & sabana Australasia-Indonesia", "Granivora & frugivora (biji, buah)",
     "Burung cerdas berumur panjang yang mampu memecahkan masalah dan memakai alat (NatGeo).",
     "Kakatua-kecil jambul-kuning Indonesia berstatus Kritis (CR) dan dilindungi penuh."),
    ("Haliaeetus_leucocephalus", "Unggas", "Elang Botak / Elang Laut", "Haliaeetus leucocephalus", "Least Concern (LC)",
     "Danau, sungai besar, dan pesisir", "Karnivora / piskivora (ikan, unggas air)",
     "Pulih dari ancaman kepunahan akibat DDT setelah pelarangan pestisida kimia tersebut (NatGeo).",
     "Lindungi pohon sarang tepi perairan dan cegah limbah timbal."),
    ("Pavo_cristatus", "Unggas", "Burung Merak", "Pavo cristatus / muticus", "Endangered (EN — Merak Hijau)",
     "Hutan terbuka dan sabana Asia", "Omnivora (biji, serangga, reptil kecil)",
     "Bulu ekor berpola mata memantulkan cahaya struktural hasil seleksi seksual (NatGeo).",
     "Merak Hijau Jawa (Pavo muticus) berstatus Terancam Punah dan dilindungi."),
    ("Phoenicopterus_roseus", "Unggas", "Flamingo", "Phoenicopterus spp.", "Least Concern (LC)",
     "Laguna dangkal dan danau air asin", "Omnivora penyaring (udang, alga)",
     "Warna merah muda berasal dari pigmen karotenoid udang dan alga yang disaring paruhnya (NatGeo).",
     "Lindungi lahan basah pesisir dan danau garam."),
    ("Struthio_camelus", "Unggas", "Burung Unta", "Struthio camelus", "Least Concern (LC)",
     "Sabana dan gurun semi-kering Afrika", "Omnivora dominan herbivora",
     "Burung terbesar yang tidak bisa terbang dengan kecepatan lari hingga 70 km/jam (NatGeo).",
     "Jaga jarak aman karena tendangan kakinya sangat kuat."),
]

CLASS_NAMES = [c[0] for c in CLASSES]
LABELS_ID = [
    {
        "id": c[0],
        "crop": c[1],
        "group": c[1],
        "condition": c[3],
        "name": c[2],
        "latin": c[3],
        "iucn": c[4],
        "habitat": c[5],
        "diet": c[6],
        "fact": c[7],
        "advice": c[8],
        "sources": "National Geographic Animals; IUCN Red List; BioCLIP/TreeOfLife-10M (CVPR 2024)",
    }
    for c in CLASSES
]
GROUPS = sorted({c[1] for c in CLASSES})
