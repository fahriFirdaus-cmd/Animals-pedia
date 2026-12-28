package com.faunascan.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.LocationManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asComposePath
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.core.graphics.PathParser
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.concurrent.TimeUnit
import kotlin.math.PI
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

// ---------------------------------------------------------------------------------------------
// Data pemantauan: setiap hasil pindai yang dikenali disimpan di perangkat (SharedPreferences).
// ---------------------------------------------------------------------------------------------

data class MonitorRecord(
    val t: Long,
    val name: String,
    val latin: String,
    val group: String,
    val pest: Boolean,
    val pestType: String,
    val threat: String,
    val danger: Boolean,
    val conf: Float,
    val lat: Double?,
    val lon: Double?,
    val demo: Boolean = false,
)

/** Spesies model 36 kelas yang invasif di wilayah tertentu (sama dengan versi web). */
private val INVASIVE = mapOf(
    "lithobates catesbeianus" to "Spesies invasif (IUCN GISD 100)",
    "pterois volitans" to "Spesies invasif laut (Atlantik & Karibia)",
    "iguana iguana" to "Spesies invasif (Florida & Puerto Riko)",
)

fun threatCode(iucn: String): String = Regex("\\((CR|EN|VU)\\)").find(iucn)?.groupValues?.get(1).orEmpty()

class MonitorStore(context: Context) {
    private val prefs = context.getSharedPreferences("faunascan_monitor", Context.MODE_PRIVATE)

    var geoEnabled: Boolean
        get() = prefs.getBoolean("geo", false)
        set(v) { prefs.edit().putBoolean("geo", v).apply() }

    fun load(): List<MonitorRecord> {
        val arr = runCatching { JSONArray(prefs.getString("records", "[]")) }.getOrElse { JSONArray() }
        return (0 until arr.length()).map { i ->
            val o = arr.getJSONObject(i)
            MonitorRecord(
                t = o.getLong("t"), name = o.optString("name"), latin = o.optString("latin"),
                group = o.optString("group"), pest = o.optBoolean("pest"), pestType = o.optString("pestType"),
                threat = o.optString("threat"), danger = o.optBoolean("danger"), conf = o.optDouble("conf").toFloat(),
                lat = if (o.has("lat")) o.getDouble("lat") else null,
                lon = if (o.has("lon")) o.getDouble("lon") else null,
                demo = o.optBoolean("demo"),
            )
        }
    }

    private fun save(list: List<MonitorRecord>) {
        val arr = JSONArray()
        list.take(500).forEach { r ->
            arr.put(JSONObject().apply {
                put("t", r.t); put("name", r.name); put("latin", r.latin); put("group", r.group)
                put("pest", r.pest); put("pestType", r.pestType); put("threat", r.threat); put("danger", r.danger)
                put("conf", r.conf.toDouble()); put("demo", r.demo)
                r.lat?.let { put("lat", it) }; r.lon?.let { put("lon", it) }
            })
        }
        prefs.edit().putString("records", arr.toString()).apply()
    }

    fun add(p: Prediction, loc: Pair<Double, Double>?) {
        if (!p.recognized) return
        val inv = INVASIVE[p.label.latin.lowercase()]
        val rec = MonitorRecord(
            t = System.currentTimeMillis(), name = p.label.name, latin = p.label.latin, group = p.label.group,
            pest = inv != null, pestType = inv.orEmpty(), threat = threatCode(p.label.iucn),
            danger = isDangerous(p.label.name), conf = p.confidence, lat = loc?.first, lon = loc?.second,
        )
        save(listOf(rec) + load())
    }

    fun clear() = save(emptyList())

    /** Data contoh untuk demo (ditandai "contoh"). */
    fun addDemo() {
        val now = System.currentTimeMillis()
        val day = 86_400_000L
        val demo = listOf(
            MonitorRecord(now, "Tikus Sawah", "Rattus argentiventer", "Mamalia", true, "Hama padi", "", false, 0.82f, -6.305, 107.297, true),
            MonitorRecord(now - 2 * 3_600_000, "Keong Mas", "Pomacea canaliculata", "Invertebrata", true, "Hama padi & invasif", "", false, 0.86f, -6.312, 107.305, true),
            MonitorRecord(now - day, "Wereng Cokelat", "Nilaparvata lugens", "Invertebrata", true, "Hama padi (FAO)", "", false, 0.9f, -6.298, 107.311, true),
            MonitorRecord(now - day, "Capung", "Anisoptera", "Invertebrata", false, "", "", false, 0.8f, -6.31, 107.32, true),
            MonitorRecord(now - 2 * day, "Katak Lembu (Bullfrog)", "Lithobates catesbeianus", "Amfibi", true, INVASIVE.getValue("lithobates catesbeianus"), "", false, 0.85f, -7.25, 112.75, true),
            MonitorRecord(now - 4 * day, "Orangutan", "Pongo pygmaeus / abelii", "Mamalia", false, "", "CR", false, 0.8f, 0.5, 101.45, true),
        )
        save((demo + load()).sortedByDescending { it.t })
    }
}

@SuppressLint("MissingPermission")
fun lastLocation(context: Context): Pair<Double, Double>? {
    val granted = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) ==
        PackageManager.PERMISSION_GRANTED
    if (!granted) return null
    val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return null
    val loc = listOf(LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER, LocationManager.PASSIVE_PROVIDER)
        .mapNotNull { runCatching { lm.getLastKnownLocation(it) }.getOrNull() }
        .maxByOrNull { it.time } ?: return null
    // dibulatkan 3 desimal (sekitar 100 m), sama dengan versi web
    return (loc.latitude * 1000).roundToInt() / 1000.0 to (loc.longitude * 1000).roundToInt() / 1000.0
}

// ---------------------------------------------------------------------------------------------
// Cuaca (Open-Meteo) & risiko hama, aturan sama dengan versi web.
// ---------------------------------------------------------------------------------------------

data class DayWeather(val date: String, val tmax: Double, val tmin: Double, val rain: Double, val rh: Double)
data class Weather(val temp: Double, val rh: Double, val rain: Double, val wind: Double, val days: List<DayWeather>)
data class PestRisk(val name: String, val crop: String, val level: Int, val why: String)

fun fetchWeather(lat: Double, lon: Double): Weather {
    val url = "https://api.open-meteo.com/v1/forecast?latitude=$lat&longitude=$lon" +
        "&current=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m" +
        "&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,relative_humidity_2m_mean" +
        "&timezone=auto&forecast_days=7"
    val client = OkHttpClient.Builder().callTimeout(12, TimeUnit.SECONDS).build()
    val body = client.newCall(Request.Builder().url(url).build()).execute().use { res ->
        if (!res.isSuccessful) error("HTTP ${res.code}")
        res.body?.string() ?: error("respons kosong")
    }
    val o = JSONObject(body)
    val c = o.getJSONObject("current")
    val d = o.getJSONObject("daily")
    val time = d.getJSONArray("time")
    val days = (0 until time.length()).map { i ->
        DayWeather(
            time.getString(i),
            d.getJSONArray("temperature_2m_max").optDouble(i),
            d.getJSONArray("temperature_2m_min").optDouble(i),
            d.getJSONArray("precipitation_sum").optDouble(i, 0.0),
            d.optJSONArray("relative_humidity_2m_mean")?.optDouble(i, 75.0) ?: 75.0,
        )
    }
    return Weather(
        c.optDouble("temperature_2m"), c.optDouble("relative_humidity_2m"),
        c.optDouble("precipitation", 0.0), c.optDouble("wind_speed_10m"), days,
    )
}

fun pestRisks(w: Weather, i: Int = 0): List<PestRisk> {
    val d = w.days[i]
    val rain3 = d.rain + (w.days.getOrNull(i - 1)?.rain ?: 0.0) + (w.days.getOrNull(i + 1)?.rain ?: 0.0)
    val tmean = (d.tmax + d.tmin) / 2
    val rules = listOf(
        PestRisk("Wereng cokelat", "Padi", when {
            tmean in 25.0..30.0 && d.rh >= 80 -> 3
            d.rh >= 70 && tmean in 23.0..32.0 -> 2
            else -> 1
        }, "kelembapan ${d.rh.roundToInt()}%, suhu rata-rata ${tmean.roundToInt()}°C"),
        PestRisk("Keong mas", "Padi muda", when {
            rain3 >= 30 -> 3
            rain3 >= 10 -> 2
            else -> 1
        }, "hujan ${rain3.roundToInt()} mm/3 hari"),
        PestRisk("Ulat grayak", "Jagung", when {
            tmean in 26.0..30.0 && rain3 < 5 -> 3
            tmean in 22.0..32.0 -> 2
            else -> 1
        }, "suhu ${tmean.roundToInt()}°C, hujan ${rain3.roundToInt()} mm/3 hari"),
        PestRisk("Belalang", "Padi, jagung", when {
            d.tmax >= 32 && d.rh < 60 && rain3 < 5 -> 3
            d.tmax >= 30 && d.rh < 70 -> 2
            else -> 1
        }, "suhu maks ${d.tmax.roundToInt()}°C, kelembapan ${d.rh.roundToInt()}%"),
        PestRisk("Nyamuk Aedes (DBD)", "Pemukiman", when {
            rain3 >= 10 && tmean in 25.0..32.0 -> 3
            rain3 >= 3 -> 2
            else -> 1
        }, "hujan ${rain3.roundToInt()} mm/3 hari"),
    )
    return rules.sortedByDescending { it.level }
}

private fun levelText(l: Int) = when (l) { 3 -> "Tinggi"; 2 -> "Sedang"; else -> "Rendah" }
private fun levelColor(l: Int) = when (l) { 3 -> Color(0xFFD81B60); 2 -> Color(0xFFFFB300); else -> Color(0xFF66BB6A) }

// ---------------------------------------------------------------------------------------------
// Peta: proyeksi Natural Earth yang sama dengan peta web (assets/world_land.txt, kanvas 1000×520).
// ---------------------------------------------------------------------------------------------

fun projectNE(lon: Double, lat: Double): Pair<Float, Float> {
    val l = lon * PI / 180
    val p = lat * PI / 180
    val p2 = p * p
    val p4 = p2 * p2
    val x = l * (0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * (0.003971 * p2 - 0.001529 * p4)))
    val y = p * (1.007226 + p2 * (0.015085 + p4 * (-0.044475 + 0.028874 * p2 - 0.005916 * p4)))
    val k = 178.57262038666588
    return (500 + x * k).toFloat() to (260 - y * k).toFloat()
}

@Composable
fun FindingsMap(records: List<MonitorRecord>) {
    val context = LocalContext.current
    val land = remember {
        runCatching {
            val d = context.assets.open("world_land.txt").bufferedReader().readText()
            PathParser.createPathFromPathData(d).asComposePath()
        }.getOrNull()
    }
    val pts = records.filter { it.lat != null && it.lon != null }.map { it to projectNE(it.lon!!, it.lat!!) }
    // Bingkai: area titik temuan, atau Indonesia bila belum ada titik
    val (x0, y0, x1, y1) = if (pts.isEmpty()) {
        val a = projectNE(94.0, 7.0); val b = projectNE(142.0, -11.0)
        listOf(a.first, a.second, b.first, b.second)
    } else {
        val xs = pts.map { it.second.first }; val ys = pts.map { it.second.second }
        val cx = (xs.min() + xs.max()) / 2; val cy = (ys.min() + ys.max()) / 2
        val w = max(xs.max() - xs.min(), 60f) * 1.6f; val h = max(max(ys.max() - ys.min(), 32f) * 1.6f, w * 0.55f)
        listOf(cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2)
    }
    Canvas(
        Modifier.fillMaxWidth().aspectRatio(1.75f).clip(RoundedCornerShape(16.dp)).background(Color(0xFFDBE9F2)),
    ) {
        val sx = size.width / (x1 - x0)
        val sy = size.height / (y1 - y0)
        val s = min(sx, sy)
        val ox = (size.width - (x1 - x0) * s) / 2
        val oy = (size.height - (y1 - y0) * s) / 2
        land?.let { path ->
            withTransform({
                translate(ox - x0 * s, oy - y0 * s)
                scale(s, s, pivot = Offset.Zero)
            }) {
                drawPath(path, Color(0xFFC9D8B6))
                drawPath(path, Color(0xFF9DB08A), style = Stroke(width = 0.6f / s * 2))
            }
        }
        pts.forEach { (r, xy) ->
            val c = Offset(ox + (xy.first - x0) * s, oy + (xy.second - y0) * s)
            val rad = if (r.pest) 9.dp.toPx() else 6.dp.toPx()
            drawCircle(Color.White, rad + 2.dp.toPx(), c)
            drawCircle(if (r.pest) Color(0xFFD81B60) else Color(0xFF0F2A1E), rad, c)
        }
    }
}

@Composable
fun WeekBars(records: List<MonitorRecord>) {
    val fmt = SimpleDateFormat("EEE", Locale("id", "ID"))
    val days = (6 downTo 0).map { back ->
        val c = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
            add(Calendar.DAY_OF_YEAR, -back)
        }
        val start = c.timeInMillis
        val inDay = records.filter { it.t >= start && it.t < start + 86_400_000L }
        Triple(fmt.format(Date(start)), inDay.size, inDay.count { it.pest })
    }
    val maxV = max(1, days.maxOf { it.second })
    Row(Modifier.fillMaxWidth().height(130.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.Bottom) {
        days.forEach { (label, n, pest) ->
            Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                Canvas(Modifier.fillMaxWidth().height(90.dp)) {
                    val h = size.height * n / maxV
                    val hp = size.height * pest / maxV
                    drawRect(Color(0xFF0F2A1E), Offset(0f, size.height - h), Size(size.width, max(h, 2f)))
                    if (pest > 0) drawRect(Color(0xFFFF4F87), Offset(0f, size.height - hp), Size(size.width, hp))
                }
                Text("$n", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                Text(label, fontSize = 11.sp, color = Color(0xFF607D8B))
            }
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Layar Pantau
// ---------------------------------------------------------------------------------------------

@Composable
private fun Tile(value: String, label: String, bg: Color, modifier: Modifier = Modifier) {
    Box(modifier.clip(RoundedCornerShape(18.dp)).background(bg).padding(12.dp)) {
        Column {
            Text(value, color = Color.White, fontSize = 28.sp, fontWeight = FontWeight.ExtraBold)
            Text(label, color = Color.White, fontSize = 13.sp)
        }
    }
}

@Composable
private fun Panel(title: String, content: @Composable ColumnScope.() -> Unit) {
    Card(
        Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(22.dp),
        colors = CardDefaults.cardColors(containerColor = Color.White),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(title, fontSize = 19.sp, fontWeight = FontWeight.ExtraBold, color = Color(0xFF0F2A1E))
            content()
        }
    }
}

@Composable
fun PantauScreen(store: MonitorStore, version: Int, onChanged: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val records = remember(version) { store.load() }
    var geo by remember { mutableStateOf(store.geoEnabled) }
    var weather by remember { mutableStateOf<Weather?>(null) }
    var wxStatus by remember { mutableStateOf<String?>(null) }
    var confirmClear by remember { mutableStateOf(false) }

    val askLocation = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        geo = ok; store.geoEnabled = ok
        if (!ok) wxStatus = "Izin lokasi ditolak. Temuan tetap dicatat tanpa lokasi."
    }

    fun loadWeather() {
        val loc = lastLocation(context) ?: (-6.178 to 106.63)
        val where = if (lastLocation(context) != null) "lokasimu" else "Tangerang (bawaan)"
        wxStatus = "Memuat cuaca untuk $where…"
        scope.launch {
            val res = withContext(Dispatchers.IO) { runCatching { fetchWeather(loc.first, loc.second) } }
            res.fold(
                onSuccess = { weather = it; wxStatus = "Lokasi: $where. Data cuaca Open-Meteo." },
                onFailure = { wxStatus = "Cuaca belum bisa dimuat (${it.message}). Periksa internet." },
            )
        }
    }
    LaunchedEffect(Unit) { loadWeather() }

    val pests = records.filter { it.pest }
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Panel("📊 Pantau Kebun & Lingkungan") {
            Text(
                "Setiap hewan yang berhasil dikenali tercatat di sini. Data hanya disimpan di HP ini.",
                fontSize = 14.sp, color = Color(0xFF455A64),
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                Switch(checked = geo, onCheckedChange = { on ->
                    if (on) askLocation.launch(Manifest.permission.ACCESS_COARSE_LOCATION)
                    else { geo = false; store.geoEnabled = false }
                })
                Spacer(Modifier.width(8.dp))
                Text("Catat lokasi temuan", fontWeight = FontWeight.SemiBold)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { store.addDemo(); onChanged() }) { Text("Isi data contoh") }
                OutlinedButton(onClick = { confirmClear = true }) { Text("Hapus data") }
            }
        }

        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Tile("${records.size}", "temuan", Color(0xFF0F2A1E), Modifier.weight(1f))
            Tile("${pests.size}", "hama / invasif", Color(0xFFB8164F), Modifier.weight(1f))
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Tile("${records.count { it.threat.isNotEmpty() }}", "satwa terancam", Color(0xFF8A5A00), Modifier.weight(1f))
            Tile("${records.count { it.danger }}", "satwa berbahaya", Color(0xFF6B2410), Modifier.weight(1f))
        }

        Panel("⚠️ Hama terdeteksi") {
            if (pests.isEmpty()) Text("✅ Belum ada hama atau spesies invasif terdeteksi.", fontSize = 14.sp)
            val fmt = SimpleDateFormat("d MMM yyyy, HH.mm", Locale("id", "ID"))
            pests.take(5).forEach { r ->
                Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Color(0xFFFFF0F5)).padding(10.dp)) {
                    Column {
                        Text("${r.name}${if (r.demo) " (contoh)" else ""}", fontWeight = FontWeight.Bold)
                        Text(r.pestType, fontSize = 13.sp)
                        Text(
                            fmt.format(Date(r.t)) + (r.lat?.let { " · $it, ${r.lon}" } ?: ""),
                            fontSize = 12.sp, color = Color(0xFF607D8B),
                        )
                    }
                }
            }
        }

        Panel("🗺️ Peta temuan") {
            FindingsMap(records)
            if (records.none { it.lat != null }) {
                Text("Belum ada temuan berlokasi. Nyalakan \"Catat lokasi temuan\", lalu pindai foto.", fontSize = 13.sp, color = Color(0xFF607D8B))
            }
            Text("● satwa   ● hama / invasif (merah muda)", fontSize = 12.sp, color = Color(0xFF607D8B))
        }

        Panel("📅 Temuan 7 hari terakhir") { WeekBars(records) }

        Panel("🌦️ Cuaca & risiko hama") {
            weather?.let { w ->
                Text(
                    "${w.temp.roundToInt()}°C · kelembapan ${w.rh.roundToInt()}% · hujan ${"%.1f".format(w.rain)} mm · angin ${w.wind.roundToInt()} km/j",
                    fontWeight = FontWeight.Bold,
                )
                pestRisks(w).forEach { r ->
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Box(Modifier.width(70.dp).clip(RoundedCornerShape(50)).background(levelColor(r.level)).padding(vertical = 4.dp), contentAlignment = Alignment.Center) {
                            Text(levelText(r.level), color = if (r.level == 2) Color.Black else Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        }
                        Column {
                            Text(r.name, fontWeight = FontWeight.SemiBold)
                            Text("${r.crop} · ${r.why}", fontSize = 12.sp, color = Color(0xFF607D8B))
                        }
                    }
                }
            }
            wxStatus?.let { Text(it, fontSize = 12.sp, color = Color(0xFF607D8B)) }
            Text("Risiko adalah perkiraan dari suhu, kelembapan, dan hujan; tetap cek langsung ke lahan.", fontSize = 12.sp, color = Color(0xFF607D8B))
            OutlinedButton(onClick = { loadWeather() }) { Text("Muat ulang cuaca") }
        }
    }

    if (confirmClear) {
        AlertDialog(
            onDismissRequest = { confirmClear = false },
            title = { Text("Hapus semua data pantau?") },
            text = { Text("Semua catatan temuan di HP ini akan dihapus dan tidak bisa dikembalikan.") },
            confirmButton = { TextButton(onClick = { store.clear(); confirmClear = false; onChanged() }) { Text("Hapus") } },
            dismissButton = { TextButton(onClick = { confirmClear = false }) { Text("Batal") } },
        )
    }
}
