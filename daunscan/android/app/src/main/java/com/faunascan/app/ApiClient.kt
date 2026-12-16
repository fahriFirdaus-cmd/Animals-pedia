package com.faunascan.app

import android.graphics.Bitmap
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

data class ApiResult(
    val scanId: String,
    val classId: String,
    val label: String,
    val group: String,
    val confidence: Float,
    val serverMs: Double,
    val roundTripMs: Double,
    val autoSearchSummary: String? = null,
)

data class SearchHit(
    val name: String,
    val latin: String,
    val group: String,
    val iucn: String,
    val summary: String,
    val source: String,
)

/** Mode online: mengirim gambar & kueri pencarian satwa ke FaunaScan Cloud API. */
class ApiClient(private val baseUrl: String) {
    private val http = OkHttpClient.Builder()
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build()

    /** Dipanggil dari thread IO (bukan main thread). */
    fun predict(bitmap: Bitmap): ApiResult {
        val bytes = ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.JPEG, 95, it) }.toByteArray()
        val body = MultipartBody.Builder().setType(MultipartBody.FORM)
            .addFormDataPart("file", "android.jpg", bytes.toRequestBody("image/jpeg".toMediaType()))
            .build()
        val req = Request.Builder().url("${baseUrl.trimEnd('/')}/api/predict").post(body).build()
        val t0 = System.nanoTime()
        http.newCall(req).execute().use { res ->
            val text = res.body?.string().orEmpty()
            if (!res.isSuccessful) error("HTTP ${res.code}: $text")
            val rt = (System.nanoTime() - t0) / 1e6
            val o = JSONObject(text)
            val autoObj = o.optJSONObject("auto_search")
            val extArr = autoObj?.optJSONArray("external_results")
            val autoText = if (extArr != null && extArr.length() > 0) {
                val first = extArr.getJSONObject(0)
                "Auto-search: ${first.optString("name")} (${first.optString("latin")}) — ${first.optString("summary")}"
            } else {
                null
            }
            return ApiResult(
                scanId = o.optString("scan_id", ""),
                classId = o.getString("class_id"),
                label = o.getString("label"),
                group = o.optString("group", "-"),
                confidence = o.getDouble("confidence").toFloat(),
                serverMs = o.getDouble("total_ms"),
                roundTripMs = rt,
                autoSearchSummary = autoText,
            )
        }
    }

    /** Memverifikasi satwa hasil pemindaian dan menyimpannya ke memori visual BioCLIP-2 di server. */
    fun verify(scanId: String, name: String, latin: String = "", group: String = "", summary: String = ""): ApiResult {
        val json = JSONObject().apply {
            put("scan_id", scanId)
            put("name", name)
            put("latin", latin)
            put("group", group)
            put("summary", summary)
        }.toString()
        val req = Request.Builder()
            .url("${baseUrl.trimEnd('/')}/api/verify")
            .post(json.toRequestBody("application/json; charset=utf-8".toMediaType()))
            .build()
        val t0 = System.nanoTime()
        http.newCall(req).execute().use { res ->
            val text = res.body?.string().orEmpty()
            if (!res.isSuccessful) error("HTTP ${res.code}: $text")
            val rt = (System.nanoTime() - t0) / 1e6
            val o = JSONObject(text)
            return ApiResult(
                scanId = o.optString("scan_id", scanId),
                classId = o.getString("class_id"),
                label = o.getString("label"),
                group = o.optString("group", "-"),
                confidence = o.getDouble("confidence").toFloat(),
                serverMs = o.getDouble("total_ms"),
                roundTripMs = rt,
            )
        }
    }

    /** Pencarian DeepSearch lokal + iNaturalist + Wikipedia ID/EN + GBIF melalui Cloud API. */
    fun search(query: String): List<SearchHit> {
        val enc = URLEncoder.encode(query.trim(), "UTF-8")
        val req = Request.Builder().url("${baseUrl.trimEnd('/')}/api/deepsearch?q=$enc&limit=6").get().build()
        http.newCall(req).execute().use { res ->
            val text = res.body?.string().orEmpty()
            if (!res.isSuccessful) error("HTTP ${res.code}: $text")
            val o = JSONObject(text)
            val out = mutableListOf<SearchHit>()
            val loc = o.optJSONArray("local")
            if (loc != null) {
                for (i in 0 until loc.length()) {
                    val item = loc.getJSONObject(i)
                    val pestTag = if (item.optBoolean("is_pest", false)) "⚠️ ${item.optString("pest_type")} | " else ""
                    out.add(
                        SearchHit(
                            name = item.getString("name"),
                            latin = item.getString("latin"),
                            group = item.optString("group", "-"),
                            iucn = item.optString("iucn", "-"),
                            summary = pestTag + item.optString("fact", "-"),
                            source = "Basis Lokal",
                        )
                    )
                }
            }
            val ext = o.optJSONArray("external")
            if (ext != null) {
                for (i in 0 until ext.length()) {
                    val item = ext.getJSONObject(i)
                    out.add(
                        SearchHit(
                            name = item.getString("name"),
                            latin = item.getString("latin"),
                            group = item.optString("group", "-"),
                            iucn = item.optString("iucn", "-"),
                            summary = item.optString("summary", "-"),
                            source = item.optString("source", "iNaturalist"),
                        )
                    )
                }
            }
            return out
        }
    }
}
