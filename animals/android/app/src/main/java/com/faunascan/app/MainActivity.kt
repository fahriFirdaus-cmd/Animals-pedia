package com.faunascan.app

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Bundle
import java.net.URLEncoder
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

private val Teal = Color(0xFF0F766E)
private val TealSoft = Color(0xFFE6F4F1)
private val Amber = Color(0xFFB45309)

class MainActivity : ComponentActivity() {
    private lateinit var classifier: AnimalClassifier

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        classifier = AnimalClassifier(this)
        setContent {
            MaterialTheme(colorScheme = lightColorScheme(primary = Teal)) {
                Surface(Modifier.fillMaxSize()) { FaunaScanScreen(classifier) }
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

    fun analyze(bmp: Bitmap) {
        bitmap = bmp; apiResult = null; lastScanId = null; busy = true
        scope.launch {
            result = withContext(Dispatchers.Default) { classifier.classify(bmp) }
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
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("🦁 FaunaScan", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        Text(
            "Identifikasi satwa (Mamalia, Unggas, Reptil, Amfibi, Ikan, Invertebrata) secara offline · " +
                if (classifier.isCustomModel) "model FaunaScan INT8, ${classifier.labels.size} spesies" else "${classifier.labels.size} kelas",
            color = Color.Gray,
        )

        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = { takePhoto.launch(photoUri) }, Modifier.weight(1f)) { Text("📷 Kamera") }
            OutlinedButton(
                onClick = { pickImage.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                modifier = Modifier.weight(1f),
            ) { Text("🖼️ Galeri") }
        }

        bitmap?.let {
            Image(
                it.asImageBitmap(), contentDescription = "Foto satwa",
                modifier = Modifier.fillMaxWidth().height(240.dp).clip(RoundedCornerShape(12.dp)),
                contentScale = ContentScale.Crop,
            )
        }
        if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())

        result?.let { r -> ResultCard(r, apiUrl, context, lastScanId) { lastScanId = it } }

        // Mode online: bandingkan hasil on-device dengan Cloud API
        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Bandingkan dengan Cloud API", fontWeight = FontWeight.SemiBold)
                OutlinedTextField(
                    apiUrl, { apiUrl = it }, label = { Text("URL server") }, singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                Button(enabled = bitmap != null, onClick = {
                    val bmp = bitmap ?: return@Button
                    apiResult = "Mengirim…"
                    scope.launch {
                        apiResult = withContext(Dispatchers.IO) {
                            runCatching { ApiClient(apiUrl).predict(bmp) }.fold(
                                onSuccess = { a ->
                                    lastScanId = a.scanId
                                    val r = result
                                    val localId = if (r == null || !r.recognized) "unknown" else r.label.id
                                    val same = a.classId == localId
                                    val autoLine = a.autoSearchSummary?.let { "\n🔎 $it" }.orEmpty()
                                    "${a.label} [${a.group}] (${"%.1f".format(a.confidence * 100)}%)\n" +
                                        "Server ${"%.1f".format(a.serverMs)} ms · round-trip ${"%.0f".format(a.roundTripMs)} ms\n" +
                                        (if (same) "✅ Sama dengan hasil on-device" else "⚠️ Berbeda dengan hasil on-device") +
                                        autoLine
                                },
                                onFailure = { e -> apiErrorText(apiUrl, e) },
                            )
                        }
                    }
                }) { Text("Kirim ke API") }
                apiResult?.let { Text(it) }
            }
        }
    }
}

@Composable
fun ResultCard(r: Prediction, apiUrl: String, context: Context, lastScanId: String?, onScanId: (String) -> Unit) {
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (r.recognized) RecognizedContent(r) else UnknownContent(r, apiUrl, context, lastScanId, onScanId)
            Text(
                "Pra-proses ${"%.1f".format(r.preprocessMs)} ms · Inferensi ${"%.1f".format(r.inferenceMs)} ms",
                style = MaterialTheme.typography.bodySmall, color = Color.Gray,
            )
        }
    }
}

@Composable
fun UnknownContent(r: Prediction, apiUrl: String, context: Context, lastScanId: String?, onScanId: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    var searchQuery by remember { mutableStateOf(r.top3.firstOrNull()?.first ?: "") }
    var searchHits by remember { mutableStateOf<List<SearchHit>>(emptyList()) }
    var searchStatus by remember { mutableStateOf<String?>(null) }

    fun openUrl(url: String) {
        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
    }

    Text(
        if (r.customModel) "Belum Dikenali" else "Bukan Hewan / Tidak Dikenali",
        style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = Amber,
    )
    Text(
        if (r.customModel) {
            "Keyakinan ${"%.1f".format(r.confidence * 100)}% di bawah ambang ${"%.0f".format(r.threshold * 100)}%. " +
                "Model FaunaScan hanya mengenal 36 spesies; foto ini mungkin bukan salah satunya atau kurang jelas. " +
                "Gunakan pencarian di bawah untuk mencari di iNaturalist, NatGeo & Jurnal."
        } else {
            "Keyakinan ${"%.1f".format(r.confidence * 100)}% (skor domain satwa ${"%.1f".format(r.animalMass * 100)}%). " +
                "Gunakan pencarian otomatis di bawah untuk mencari di iNaturalist, NatGeo & Jurnal."
        }
    )
    OutlinedTextField(
        searchQuery, { searchQuery = it }, label = { Text("Cari nama satwa") }, singleLine = true,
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
                    onFailure = { e -> searchStatus = "API offline (${e.message}); gunakan tombol NatGeo/Jurnal." },
                )
            }
        }, Modifier.weight(1f)) { Text("🔍 Cari API") }
        OutlinedButton(onClick = {
            val q = searchQuery.trim()
            if (q.length < 2) return@OutlinedButton
            searchStatus = "Memverifikasi ke server…"
            scope.launch {
                val sid = lastScanId ?: ""
                val res = withContext(Dispatchers.IO) { runCatching { ApiClient(apiUrl).verify(sid, q) } }
                res.fold(
                    onSuccess = { v ->
                        onScanId(v.scanId)
                        searchStatus = "✅ Terverifikasi sebagai ${v.label} (${v.group})"
                    },
                    onFailure = { e -> searchStatus = apiErrorText(apiUrl, e) },
                )
            }
        }, Modifier.weight(1f)) { Text("✅ Verifikasi") }
        OutlinedButton(onClick = {
            val enc = URLEncoder.encode(searchQuery.ifBlank { "wildlife" }, "UTF-8")
            openUrl("https://www.nationalgeographic.com/search?q=$enc")
        }, Modifier.weight(1f)) { Text("NatGeo ↗") }
    }
    searchStatus?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = Amber) }
    searchHits.take(3).forEach { hit ->
        Box(Modifier.fillMaxWidth().background(Color(0xFFF8FBFA), RoundedCornerShape(8.dp)).padding(8.dp)) {
            Column {
                Text("${hit.name} (${hit.latin})", fontWeight = FontWeight.SemiBold)
                Text("${hit.group} · ${hit.iucn} · ${hit.source}", style = MaterialTheme.typography.labelSmall, color = Color.Gray)
                Text(hit.summary, style = MaterialTheme.typography.bodySmall)
                TextButton(onClick = {
                    searchStatus = "Memverifikasi ${hit.name}…"
                    scope.launch {
                        val sid = lastScanId ?: ""
                        val res = withContext(Dispatchers.IO) {
                            runCatching { ApiClient(apiUrl).verify(sid, hit.name, hit.latin, hit.group, hit.summary) }
                        }
                        res.fold(
                            onSuccess = { v ->
                                onScanId(v.scanId)
                                searchStatus = "✅ Terverifikasi sebagai ${v.label} (${v.group})"
                            },
                            onFailure = { e -> searchStatus = apiErrorText(apiUrl, e) },
                        )
                    }
                }) { Text("✅ Verifikasi Hewan Ini") }
            }
        }
    }
    Text("Kandidat satwa terdekat:", fontWeight = FontWeight.SemiBold)
    r.top3.forEach { (name, group, p) -> Text("$name ($group) – ${"%.1f".format(p * 100)}%") }
}

@Composable
fun RecognizedContent(r: Prediction) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        AssistChip(onClick = {}, label = { Text("${r.label.group} (${r.label.classLatin})") })
        AssistChip(onClick = {}, label = { Text(r.label.iucn) })
    }
    Text(r.label.name, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = Teal)
    Text("${r.label.latin} · ${r.label.nameEn}", fontStyle = FontStyle.Italic, color = Color.Gray)
    LinearProgressIndicator(progress = { r.confidence }, modifier = Modifier.fillMaxWidth())
    Text(
        if (r.customModel) "Keyakinan ${"%.1f".format(r.confidence * 100)}% · Ambang ${"%.0f".format(r.threshold * 100)}%"
        else "Keyakinan ${"%.1f".format(r.confidence * 100)}% · Domain satwa ${"%.1f".format(r.animalMass * 100)}%"
    )
    if (r.confidence < 0.55f) Text("⚠️ Keyakinan moderat – usahakan foto satwa lebih dekat & fokus.", color = Amber)

    Box(Modifier.fillMaxWidth().background(Color(0xFFF8FBFA), RoundedCornerShape(8.dp)).padding(10.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("🌍 Habitat: ${r.label.habitat}", style = MaterialTheme.typography.bodySmall)
            Text("🍃 Diet: ${r.label.diet}", style = MaterialTheme.typography.bodySmall)
            Text("📚 Fakta Jurnal & NatGeo: ${r.label.fact}", style = MaterialTheme.typography.bodySmall)
        }
    }
    Box(Modifier.fillMaxWidth().background(TealSoft, RoundedCornerShape(8.dp)).padding(10.dp)) {
        Text("🛡️ ${r.label.advice}", style = MaterialTheme.typography.bodySmall)
    }
    Text("Rujukan: ${r.label.sources}", style = MaterialTheme.typography.labelSmall, color = Color.Gray)

    Text("Top-3 kandidat satwa:", fontWeight = FontWeight.SemiBold)
    r.top3.forEach { (name, group, p) ->
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("$name ($group)")
            Text("${"%.1f".format(p * 100)}%")
        }
    }
}

