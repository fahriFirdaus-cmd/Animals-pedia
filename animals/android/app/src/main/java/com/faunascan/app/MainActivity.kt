package com.faunascan.app

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.net.URLEncoder

// --- Palet ceria untuk anak: langit, matahari, daun, dan koral ---
private val Sky = Color(0xFF4FC3F7)
private val SkyLight = Color(0xFFE1F5FE)
private val Sun = Color(0xFFFFCA28)
private val SunLight = Color(0xFFFFF8E1)
private val Leaf = Color(0xFF43A047)
private val LeafLight = Color(0xFFE8F5E9)
private val Coral = Color(0xFFFF7043)
private val CoralLight = Color(0xFFFBE9E7)
private val Grape = Color(0xFF7E57C2)
private val GrapeLight = Color(0xFFEDE7F6)
private val Ink = Color(0xFF263238)
private val Soft = Color(0xFF607D8B)
private val Orange = Color(0xFFF57C00)

class MainActivity : ComponentActivity() {
    private lateinit var classifier: AnimalClassifier

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        classifier = AnimalClassifier(this)
        setContent {
            MaterialTheme(colorScheme = lightColorScheme(primary = Leaf, secondary = Sky, tertiary = Coral)) {
                Surface(Modifier.fillMaxSize(), color = SkyLight) { FaunaScanScreen(classifier) }
            }
        }
    }

    override fun onDestroy() {
        classifier.close()
        super.onDestroy()
    }
}

/** Deteksi emulator Android Studio (untuk alamat bawaan Cloud API). */
fun isEmulator(): Boolean =
    android.os.Build.FINGERPRINT.contains("generic") || android.os.Build.HARDWARE.contains("ranchu") ||
        android.os.Build.HARDWARE.contains("goldfish") || android.os.Build.MODEL.contains("sdk_gphone")

/** Pesan yang jelas bila Cloud API tidak bisa dihubungi. */
fun apiErrorText(apiUrl: String, e: Throwable): String =
    if (e is java.net.ConnectException || e is java.net.SocketTimeoutException || e.message.orEmpty().contains("connect", true)) {
        "Cloud API tidak terhubung di $apiUrl. Jalankan server di laptop (uvicorn ... --host 0.0.0.0 --port 8000); " +
            "dari emulator pakai http://10.0.2.2:8000, dari HP pakai IP laptop."
    } else {
        "Gagal: ${e.message}"
    }

/** Decode gambar dari Uri dengan subsampling agar hemat memori. */
fun decodeBitmap(context: Context, uri: Uri, target: Int = 512): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
    var sample = 1
    while (bounds.outWidth / (sample * 2) >= target && bounds.outHeight / (sample * 2) >= target) sample *= 2
    val opts = BitmapFactory.Options().apply { inSampleSize = sample }
    return context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, opts) }
}

// --- Bahasa ramah anak ---

/** Emoji besar untuk setiap satwa (berdasarkan nama), dengan cadangan per kelompok. */
fun animalEmoji(name: String, group: String): String {
    val n = name.lowercase()
    return when {
        "harimau" in n -> "🐯"
        "singa" in n -> "🦁"
        "cheetah" in n -> "🐆"
        "panda" in n -> "🐼"
        "gajah" in n -> "🐘"
        "orangutan" in n -> "🦧"
        "katak" in n -> "🐸"
        "hiu" in n -> "🦈"
        "badut" in n -> "🐠"
        "lepu" in n -> "🐡"
        "gurita" in n -> "🐙"
        "kalajengking" in n -> "🦂"
        "lebah" in n -> "🐝"
        "kupu" in n -> "🦋"
        "penyu" in n -> "🐢"
        "aligator" in n -> "🐊"
        "kobra" in n || "ular" in n -> "🐍"
        "komodo" in n || "iguana" in n || "bunglon" in n || "axolotl" in n || "salamander" in n -> "🦎"
        "kakatua" in n -> "🦜"
        "elang" in n -> "🦅"
        "merak" in n -> "🦚"
        "flamingo" in n -> "🦩"
        else -> when (group) {
            "Mamalia" -> "🐾"
            "Unggas" -> "🐦"
            "Reptil" -> "🦎"
            "Amfibi" -> "🐸"
            "Ikan" -> "🐟"
            "Invertebrata" -> "🐞"
            else -> "🐾"
        }
    }
}

fun groupLabel(group: String): String = when (group) {
    "Mamalia" -> "🐾 Mamalia"
    "Unggas" -> "🐦 Burung"
    "Reptil" -> "🦎 Reptil"
    "Amfibi" -> "🐸 Amfibi"
    "Ikan" -> "🐟 Ikan"
    "Invertebrata" -> "🐞 Hewan tak bertulang belakang"
    else -> "🐾 $group"
}

/** Status IUCN dalam bahasa anak + warnanya. */
fun iucnForKids(iucn: String): Pair<String, Color> = when {
    "(CR)" in iucn -> "😢 Sangat terancam punah" to Coral
    "(EN)" in iucn -> "😟 Terancam punah" to Coral
    "(VU)" in iucn -> "😐 Rentan" to Sun
    "(NT)" in iucn -> "🙂 Hampir terancam" to Sun
    "(LC)" in iucn -> "😊 Masih banyak di alam" to Leaf
    else -> "❔ Belum dinilai" to Soft
}

/** Hewan yang perlu diwaspadai: tampilkan pesan keselamatan untuk anak. */
fun isDangerous(name: String): Boolean {
    val n = name.lowercase()
    return listOf("kobra", "ular", "hiu", "kalajengking", "lepu", "ubur", "panah beracun", "komodo",
        "aligator", "singa", "harimau", "cheetah", "lebah", "pari sengat", "salamander api").any { it in n }
}

fun stars(conf: Float): String {
    val n = (conf * 5f + 0.5f).toInt().coerceIn(1, 5)
    return "★".repeat(n) + "☆".repeat(5 - n)
}

@Composable
fun FaunaScanScreen(classifier: AnimalClassifier) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val scope = rememberCoroutineScope()
    var bitmap by remember { mutableStateOf<Bitmap?>(null) }
    var result by remember { mutableStateOf<Prediction?>(null) }
    // Emulator Android menjangkau laptop lewat 10.0.2.2; HP asli memakai IP laptop di jaringan Wi-Fi yang sama.
    var apiUrl by remember { mutableStateOf(if (isEmulator()) "http://10.0.2.2:8000" else "http://192.168.1.10:8000") }
    var apiResult by remember { mutableStateOf<String?>(null) }
    var lastScanId by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var showExpert by remember { mutableStateOf(false) }
    val discovered = remember { mutableStateListOf<String>() }
    val monitor = remember { MonitorStore(context) }
    var monitorVersion by remember { mutableStateOf(0) }
    var tab by remember { mutableStateOf(0) }

    fun analyze(bmp: Bitmap) {
        bitmap = bmp; apiResult = null; lastScanId = null; busy = true; result = null
        scope.launch {
            val r = withContext(Dispatchers.Default) { classifier.classify(bmp) }
            result = r
            if (r.recognized && r.label.id !in discovered) discovered.add(r.label.id)
            // Catat ke Pantau (lokasi hanya bila pengguna mengizinkan)
            monitor.add(r, if (monitor.geoEnabled) lastLocation(context) else null)
            monitorVersion++
            busy = false
        }
    }

    val pickImage = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        uri?.let { decodeBitmap(context, it)?.let(::analyze) }
    }
    val photoUri = remember {
        val dir = File(context.cacheDir, "camera").apply { mkdirs() }
        FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", File(dir, "capture.jpg"))
    }
    val takePhoto = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        if (ok) decodeBitmap(context, photoUri)?.let(::analyze)
    }

    Column(
        Modifier
            .fillMaxSize()
            .background(Brush.verticalGradient(listOf(SkyLight, SunLight)))
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        // --- Banner judul ---
        Box(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(28.dp))
                .background(Brush.horizontalGradient(listOf(Leaf, Sky)))
                .padding(20.dp),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("🌿 Pemantauan Lingkungan", color = Color.White, fontSize = 26.sp, fontWeight = FontWeight.ExtraBold, lineHeight = 30.sp)
                Text("Penjelajah Satwa Cilik", color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.Bold)
                Text(
                    "Foto hewan, lalu aku tebak namanya! 🔍",
                    color = Color.White, fontSize = 15.sp,
                )
                Text("🐯 🐘 🦜 🐢 🐸 🦋 🐠 🦈", fontSize = 24.sp, modifier = Modifier.padding(top = 6.dp))
            }
        }

        // --- Pilihan layar: Pindai / Pantau ---
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            listOf("🔍 Pindai", "📊 Pantau").forEachIndexed { i, label ->
                val on = tab == i
                Button(
                    onClick = { tab = i },
                    modifier = Modifier.weight(1f).height(52.dp),
                    shape = RoundedCornerShape(18.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (on) Ink else Color.White,
                        contentColor = if (on) Color.White else Ink,
                    ),
                ) { Text(label, fontSize = 17.sp, fontWeight = FontWeight.Bold) }
            }
        }

        if (tab == 1) {
            PantauScreen(monitor, monitorVersion) { monitorVersion++ }
            Spacer(Modifier.height(12.dp))
            return@Column
        }

        // --- Tombol besar ---
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            BigButton("📷", "Foto Hewan", Coral, Modifier.weight(1f)) { takePhoto.launch(photoUri) }
            BigButton("🖼️", "Pilih Gambar", Grape, Modifier.weight(1f)) {
                pickImage.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
            }
        }

        // --- Lencana koleksi ---
        if (discovered.isNotEmpty()) {
            Box(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(Sun).padding(12.dp),
            ) {
                Text(
                    "🏅 Hebat! Kamu sudah menemukan ${discovered.size} hewan dari ${classifier.labels.size}",
                    color = Ink, fontWeight = FontWeight.Bold, fontSize = 16.sp,
                )
            }
        }

        // --- Foto ---
        bitmap?.let {
            Image(
                it.asImageBitmap(), contentDescription = "Foto hewan",
                modifier = Modifier
                    .fillMaxWidth()
                    .height(240.dp)
                    .clip(RoundedCornerShape(24.dp))
                    .border(4.dp, Color.White, RoundedCornerShape(24.dp)),
                contentScale = ContentScale.Crop,
            )
        }
        if (busy) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
                Text("🔍 Sebentar, aku sedang menebak…", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = Ink)
                LinearProgressIndicator(Modifier.fillMaxWidth().padding(top = 8.dp), color = Leaf, trackColor = LeafLight)
            }
        }

        if (bitmap == null && !busy) {
            KidCard(Color.White) {
                Text("👋 Halo, penjelajah!", fontSize = 20.sp, fontWeight = FontWeight.ExtraBold, color = Ink)
                Text(
                    "Aku bisa mengenali ${classifier.labels.size} hewan, seperti harimau, orangutan, komodo, penyu, dan burung merak. " +
                        "Tekan Foto Hewan atau Pilih Gambar untuk mulai!",
                    fontSize = 16.sp, color = Ink,
                )
            }
        }

        result?.let { r -> ResultCard(r, classifier.labels.size) }

        // --- Bagian lanjutan untuk guru/peneliti (pencarian, verifikasi, Cloud API, waktu inferensi) ---
        TextButton(onClick = { showExpert = !showExpert }, modifier = Modifier.fillMaxWidth()) {
            Text(
                if (showExpert) "▲ Tutup bagian Guru & Peneliti" else "▼ Untuk Guru & Peneliti",
                color = Soft, fontWeight = FontWeight.SemiBold,
            )
        }
        if (showExpert) {
            ExpertPanel(
                result = result,
                bitmap = bitmap,
                apiUrl = apiUrl,
                onApiUrl = { apiUrl = it },
                apiResult = apiResult,
                onApiResult = { apiResult = it },
                lastScanId = lastScanId,
                onScanId = { lastScanId = it },
                context = context,
                customModel = classifier.isCustomModel,
                classCount = classifier.labels.size,
            )
        }
        Spacer(Modifier.height(12.dp))
    }
}

@Composable
fun BigButton(emoji: String, label: String, color: Color, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Button(
        onClick = onClick,
        modifier = modifier.height(84.dp),
        shape = RoundedCornerShape(24.dp),
        colors = ButtonDefaults.buttonColors(containerColor = color, contentColor = Color.White),
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(emoji, fontSize = 28.sp)
            Text(label, fontSize = 16.sp, fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
fun KidCard(color: Color, content: @Composable ColumnScope.() -> Unit) {
    Card(
        Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(24.dp),
        colors = CardDefaults.cardColors(containerColor = color),
        elevation = CardDefaults.cardElevation(defaultElevation = 2.dp),
    ) {
        Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp), content = content)
    }
}

@Composable
fun InfoTile(title: String, body: String, bg: Color) {
    Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(bg).padding(12.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, fontWeight = FontWeight.ExtraBold, fontSize = 16.sp, color = Ink)
            Text(body, fontSize = 15.sp, color = Ink)
        }
    }
}

@Composable
fun ResultCard(r: Prediction, classCount: Int) {
    if (r.recognized) RecognizedCard(r) else UnknownCard(r, classCount)
}

@Composable
fun RecognizedCard(r: Prediction) {
    val emoji = animalEmoji(r.label.name, r.label.group)
    val (status, statusColor) = iucnForKids(r.label.iucn)
    KidCard(Color.White) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            Box(
                Modifier.size(84.dp).clip(CircleShape).background(SunLight),
                contentAlignment = Alignment.Center,
            ) { Text(emoji, fontSize = 48.sp) }
            Column {
                Text("Ini adalah…", fontSize = 15.sp, color = Soft)
                Text(r.label.name, fontSize = 28.sp, fontWeight = FontWeight.ExtraBold, color = Leaf)
                Text(r.label.latin, fontSize = 14.sp, fontStyle = FontStyle.Italic, color = Soft)
            }
        }
        Text(
            "${stars(r.confidence)}  Aku yakin ${"%.0f".format(r.confidence * 100)}%!",
            fontSize = 18.sp, fontWeight = FontWeight.Bold, color = Orange,
        )
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Pill(groupLabel(r.label.group), SkyLight, Ink)
            Pill(status, statusColor.copy(alpha = 0.18f), Ink)
        }
        if (isDangerous(r.label.name)) {
            InfoTile("⚠️ Hati-hati!", "Hewan ini bisa berbahaya. Lihat dari jauh saja, jangan dipegang ya. Ajak orang dewasa bila menemukannya.", CoralLight)
        }
        InfoTile("🏡 Rumahnya", r.label.habitat, SkyLight)
        InfoTile("🍽️ Makanannya", r.label.diet, SunLight)
        InfoTile("💡 Tahukah kamu?", r.label.fact, GrapeLight)
        InfoTile("💚 Ayo bantu!", r.label.advice, LeafLight)
        if (r.confidence < 0.55f) {
            Text("🤏 Aku agak ragu. Coba foto lebih dekat dan terang, ya!", color = Coral, fontWeight = FontWeight.SemiBold)
        }
        OtherGuesses(r)
    }
}

@Composable
fun UnknownCard(r: Prediction, classCount: Int) {
    KidCard(Color.White) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            Box(
                Modifier.size(84.dp).clip(CircleShape).background(GrapeLight),
                contentAlignment = Alignment.Center,
            ) { Text("🤔", fontSize = 48.sp) }
            Column {
                Text("Hmm…", fontSize = 15.sp, color = Soft)
                Text("Aku belum kenal", fontSize = 26.sp, fontWeight = FontWeight.ExtraBold, color = Grape)
            }
        }
        Text(
            if (r.customModel) "Aku baru mengenal $classCount jenis hewan. Mungkin hewan ini belum ada di daftarku, atau fotonya kurang jelas."
            else "Mungkin ini bukan hewan, atau fotonya kurang jelas.",
            fontSize = 16.sp, color = Ink,
        )
        InfoTile("📸 Tips foto", "Foto hewannya dari dekat, pastikan terang, dan hewannya terlihat utuh.", SkyLight)
        OtherGuesses(r, title = "Tebakanku yang paling mirip:")
    }
}

@Composable
fun Pill(text: String, bg: Color, fg: Color) {
    Box(Modifier.clip(RoundedCornerShape(50)).background(bg).padding(horizontal = 12.dp, vertical = 6.dp)) {
        Text(text, color = fg, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
fun OtherGuesses(r: Prediction, title: String = "Tebakan lainnya:") {
    Text(title, fontWeight = FontWeight.Bold, color = Ink, fontSize = 15.sp)
    val bars = listOf(Leaf, Sky, Grape)
    r.top3.forEachIndexed { i, (name, group, p) ->
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text("${animalEmoji(name, group)} $name", color = Ink, fontSize = 15.sp)
                Text("${"%.0f".format(p * 100)}%", color = Soft, fontSize = 15.sp)
            }
            LinearProgressIndicator(
                progress = { p.coerceIn(0f, 1f) },
                modifier = Modifier.fillMaxWidth().height(8.dp).clip(RoundedCornerShape(4.dp)),
                color = bars[i % bars.size],
                trackColor = Color(0xFFECEFF1),
            )
        }
    }
}

@Composable
fun ExpertPanel(
    result: Prediction?,
    bitmap: Bitmap?,
    apiUrl: String,
    onApiUrl: (String) -> Unit,
    apiResult: String?,
    onApiResult: (String?) -> Unit,
    lastScanId: String?,
    onScanId: (String) -> Unit,
    context: Context,
    customModel: Boolean,
    classCount: Int,
) {
    val scope = rememberCoroutineScope()
    var searchQuery by remember(result) { mutableStateOf(result?.top3?.firstOrNull()?.first ?: "") }
    var searchHits by remember { mutableStateOf<List<SearchHit>>(emptyList()) }
    var searchStatus by remember { mutableStateOf<String?>(null) }

    fun openUrl(url: String) {
        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
    }

    KidCard(Color.White) {
        Text("🔬 Detail teknis", fontWeight = FontWeight.Bold, color = Ink)
        Text(
            if (customModel) "Model: satwa MobileNetV2 fine-tuned, INT8 (TFLite), $classCount spesies, berjalan offline di perangkat."
            else "Model: MobileNetV2 ImageNet (TFLite), $classCount kelas hewan, berjalan offline di perangkat.",
            fontSize = 13.sp, color = Soft,
        )
        result?.let { r ->
            Text(
                "Keyakinan ${"%.1f".format(r.confidence * 100)}% · ambang ${"%.0f".format(r.threshold * 100)}% · " +
                    "pra-proses ${"%.1f".format(r.preprocessMs)} ms · inferensi ${"%.1f".format(r.inferenceMs)} ms",
                fontSize = 13.sp, color = Soft,
            )
            Text("Sumber data: ${r.label.sources}", fontSize = 12.sp, color = Soft)
        }
    }

    // Pencarian & verifikasi (memakai Cloud API)
    KidCard(Color.White) {
        Text("🔎 Cari & verifikasi nama hewan", fontWeight = FontWeight.Bold, color = Ink)
        OutlinedTextField(
            searchQuery, { searchQuery = it }, label = { Text("Nama hewan") }, singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = {
                val q = searchQuery.trim()
                if (q.length < 2) return@Button
                searchStatus = "Mencari di Cloud API…"
                scope.launch {
                    val res = withContext(Dispatchers.IO) { runCatching { ApiClient(apiUrl).search(q) } }
                    res.fold(
                        onSuccess = {
                            searchHits = it
                            searchStatus = if (it.isEmpty()) "Tidak ditemukan di API." else null
                        },
                        onFailure = { e -> searchStatus = apiErrorText(apiUrl, e) },
                    )
                }
            }, Modifier.weight(1f), shape = RoundedCornerShape(16.dp)) { Text("Cari") }
            OutlinedButton(onClick = {
                val q = searchQuery.trim()
                if (q.length < 2) return@OutlinedButton
                searchStatus = "Memverifikasi ke server…"
                scope.launch {
                    val res = withContext(Dispatchers.IO) { runCatching { ApiClient(apiUrl).verify(lastScanId ?: "", q) } }
                    res.fold(
                        onSuccess = { v ->
                            onScanId(v.scanId)
                            searchStatus = "✅ Terverifikasi sebagai ${v.label} (${v.group})"
                        },
                        onFailure = { e -> searchStatus = apiErrorText(apiUrl, e) },
                    )
                }
            }, Modifier.weight(1f), shape = RoundedCornerShape(16.dp)) { Text("Verifikasi") }
            OutlinedButton(onClick = {
                val enc = URLEncoder.encode(searchQuery.ifBlank { "wildlife" }, "UTF-8")
                openUrl("https://www.nationalgeographic.com/search?q=$enc")
            }, Modifier.weight(1f), shape = RoundedCornerShape(16.dp)) { Text("NatGeo") }
        }
        searchStatus?.let { Text(it, fontSize = 13.sp, color = Coral) }
        searchHits.take(3).forEach { hit ->
            Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(SkyLight).padding(10.dp)) {
                Column {
                    Text("${hit.name} (${hit.latin})", fontWeight = FontWeight.SemiBold, color = Ink)
                    Text("${hit.group} · ${hit.iucn} · ${hit.source}", fontSize = 12.sp, color = Soft)
                    Text(hit.summary, fontSize = 13.sp, color = Ink)
                    TextButton(onClick = {
                        searchStatus = "Memverifikasi ${hit.name}…"
                        scope.launch {
                            val res = withContext(Dispatchers.IO) {
                                runCatching { ApiClient(apiUrl).verify(lastScanId ?: "", hit.name, hit.latin, hit.group, hit.summary) }
                            }
                            res.fold(
                                onSuccess = { v ->
                                    onScanId(v.scanId)
                                    searchStatus = "✅ Terverifikasi sebagai ${v.label} (${v.group})"
                                },
                                onFailure = { e -> searchStatus = apiErrorText(apiUrl, e) },
                            )
                        }
                    }) { Text("✅ Verifikasi hewan ini") }
                }
            }
        }
    }

    // Perbandingan dengan Cloud API (uji konsistensi lintas platform)
    KidCard(Color.White) {
        Text("☁️ Bandingkan dengan Cloud API", fontWeight = FontWeight.Bold, color = Ink)
        OutlinedTextField(
            apiUrl, onApiUrl, label = { Text("URL server") }, singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
        Button(enabled = bitmap != null, shape = RoundedCornerShape(16.dp), onClick = {
            val bmp = bitmap ?: return@Button
            onApiResult("Mengirim…")
            scope.launch {
                val text = withContext(Dispatchers.IO) {
                    runCatching { ApiClient(apiUrl).predict(bmp) }.fold(
                        onSuccess = { a ->
                            onScanId(a.scanId)
                            val localId = if (result == null || !result.recognized) "unknown" else result.label.id
                            val same = a.classId == localId
                            val autoLine = a.autoSearchSummary?.let { "\n🔎 $it" }.orEmpty()
                            "${a.label} [${a.group}] (${"%.1f".format(a.confidence * 100)}%)\n" +
                                "Server ${"%.1f".format(a.serverMs)} ms · round-trip ${"%.0f".format(a.roundTripMs)} ms\n" +
                                (if (same) "✅ Sama dengan hasil di perangkat" else "⚠️ Berbeda dengan hasil di perangkat") +
                                autoLine
                        },
                        onFailure = { e -> apiErrorText(apiUrl, e) },
                    )
                }
                onApiResult(text)
            }
        }) { Text("Kirim ke API") }
        apiResult?.let { Text(it, fontSize = 14.sp, color = Ink, textAlign = TextAlign.Start) }
    }
}
