package com.faunascan.app

import android.content.Context
import android.graphics.Bitmap
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import org.tensorflow.lite.Interpreter
import java.io.FileInputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.MappedByteBuffer
import java.nio.channels.FileChannel
import kotlin.math.exp

data class AnimalLabel(
    val id: String,
    val group: String,
    val classLatin: String,
    val name: String,
    val nameEn: String,
    val latin: String,
    val iucn: String,
    val habitat: String,
    val diet: String,
    val fact: String,
    val advice: String,
    val sources: String,
)

data class Prediction(
    val label: AnimalLabel,
    /** false bila objek non-hewan atau keyakinan < ambang ("Bukan Hewan / Tidak Dikenali"). */
    val recognized: Boolean,
    val confidence: Float,
    val animalMass: Float,
    val top3: List<Triple<String, String, Float>>,
    val preprocessMs: Double,
    val inferenceMs: Double,
    /** Ambang keyakinan dari meta.json (model kustom: 0,43 hasil kalibrasi). */
    val threshold: Float = 0.5f,
    /** true bila memakai model kustom FaunaScan (36 spesies), false bila model ImageNet 398 kelas. */
    val customModel: Boolean = false,
)

/**
 * Klasifikasi satwa on-device dengan TensorFlow Lite (Mamalia, Unggas, Reptil, Amfibi, Ikan, Invertebrata).
 * Mendukung model pretrained ImageNet-1k (faunascan_imagenet.tflite, 398 kelas satwa) maupun model
 * kustom hasil training ulang (faunascan_int8.tflite) secara dinamis melalui assets/meta.json.
 */
class AnimalClassifier(context: Context) : AutoCloseable {

    private val interpreter: Interpreter
    val labels: List<AnimalLabel>
    val threshold: Float
    val minAnimalMass: Float
    private val mode: String
    private val preprocessMode: String
    private val animalMaxIndex: Int
    private val isNchw: Boolean
    private val numOutputs: Int

    private val input = ByteBuffer.allocateDirect(4 * SIZE * SIZE * 3).order(ByteOrder.nativeOrder())
    private val pixels = IntArray(SIZE * SIZE)

    init {
        val meta = runCatching {
            JSONObject(context.assets.open("meta.json").bufferedReader().readText())
        }.getOrElse { JSONObject() }

        val modelFile = meta.optString("model_tflite", "faunascan_imagenet.tflite")
        mode = meta.optString("mode", "imagenet_animal_398")
        preprocessMode = meta.optString("preprocess", "imagenet")
        threshold = meta.optDouble("threshold", 0.22).toFloat()
        minAnimalMass = meta.optDouble("min_animal_mass", 0.45).toFloat()

        val options = Interpreter.Options().setNumThreads(4)
        interpreter = Interpreter(loadModel(context, modelFile), options)

        val inShape = interpreter.getInputTensor(0).shape()
        isNchw = inShape.size == 4 && inShape[1] == 3
        val outShape = interpreter.getOutputTensor(0).shape()
        numOutputs = outShape.last()

        val json = JSONArray(context.assets.open("labels.json").bufferedReader().readText())
        labels = (0 until json.length()).map {
            val o = json.getJSONObject(it)
            AnimalLabel(
                id = o.getString("id"),
                group = o.optString("group", o.optString("crop", "-")),
                classLatin = o.optString("class_latin", "-"),
                name = o.getString("name"),
                nameEn = o.optString("name_en", o.getString("name")),
                latin = o.optString("latin", "-"),
                iucn = o.optString("iucn", "-"),
                habitat = o.optString("habitat", "-"),
                diet = o.optString("diet", "-"),
                fact = o.optString("fact", "-"),
                advice = o.optString("advice", "-"),
                sources = o.optString("sources", "National Geographic & Jurnal Zoologi"),
            )
        }
        animalMaxIndex = meta.optInt("animal_max_index", labels.size - 1)

        // Warm-up
        interpreter.run(input, Array(1) { FloatArray(numOutputs) })
    }

    private fun loadModel(context: Context, name: String): MappedByteBuffer {
        val fd = context.assets.openFd(name)
        FileInputStream(fd.fileDescriptor).use { stream ->
            return stream.channel.map(FileChannel.MapMode.READ_ONLY, fd.startOffset, fd.declaredLength)
        }
    }

    private fun softmax(logits: FloatArray): FloatArray {
        val maxVal = logits.maxOrNull() ?: 0f
        var sum = 0f
        val out = FloatArray(logits.size)
        for (i in logits.indices) {
            val e = exp((logits[i] - maxVal).toDouble()).toFloat()
            out[i] = e
            sum += e
        }
        if (sum > 0f) {
            for (i in out.indices) out[i] /= sum
        }
        return out
    }

    fun classify(bitmap: Bitmap): Prediction {
        val t0 = SystemClock.elapsedRealtimeNanos()
        val scaled = Bitmap.createScaledBitmap(bitmap, SIZE, SIZE, true)
        scaled.getPixels(pixels, 0, SIZE, 0, 0, SIZE, SIZE)
        input.rewind()

        val useImagenet = preprocessMode == "imagenet"
        if (isNchw) {
            val hw = SIZE * SIZE
            for (c in 0 until 3) {
                val shift = when (c) {
                    0 -> 16
                    1 -> 8
                    else -> 0
                }
                val mean = MEAN[c]
                val std = STD[c]
                for (idx in 0 until hw) {
                    val v = ((pixels[idx] shr shift) and 0xFF).toFloat()
                    input.putFloat(if (useImagenet) (v / 255f - mean) / std else v)
                }
            }
        } else {
            for (p in pixels) {
                val r = ((p shr 16) and 0xFF).toFloat()
                val g = ((p shr 8) and 0xFF).toFloat()
                val b = (p and 0xFF).toFloat()
                if (useImagenet) {
                    input.putFloat((r / 255f - MEAN[0]) / STD[0])
                    input.putFloat((g / 255f - MEAN[1]) / STD[1])
                    input.putFloat((b / 255f - MEAN[2]) / STD[2])
                } else {
                    input.putFloat(r)
                    input.putFloat(g)
                    input.putFloat(b)
                }
            }
        }

        val t1 = SystemClock.elapsedRealtimeNanos()
        val output = Array(1) { FloatArray(numOutputs) }
        interpreter.run(input, output)
        val t2 = SystemClock.elapsedRealtimeNanos()

        val raw = output[0]
        // Keluaran softmax INT8 sudah berupa probabilitas tetapi terkuantisasi, jadi jumlahnya bisa sedikit
        // meleset dari 1. Jangan di-softmax ulang (meratakan keyakinan); cukup dinormalisasi.
        val rawSum = raw.sum()
        val probsAll = if (raw.all { it >= 0f && it <= 1.0001f } && rawSum > 0f) {
            FloatArray(raw.size) { raw[it] / rawSum }
        } else softmax(raw)

        val animalProbs = if (mode == "imagenet_animal_398" && probsAll.size > labels.size) {
            probsAll.copyOfRange(0, labels.size)
        } else {
            probsAll
        }
        val animalMass = animalProbs.sum()
        val topOverall = probsAll.indices.maxByOrNull { probsAll[it] } ?: 0
        val order = animalProbs.indices.sortedByDescending { animalProbs[it] }
        val bestIdx = order[0]
        val conf = animalProbs[bestIdx]

        val recognized = if (mode == "imagenet_animal_398" && probsAll.size > labels.size) {
            topOverall <= animalMaxIndex && conf >= threshold && animalMass >= minAnimalMass
        } else {
            conf >= threshold
        }

        return Prediction(
            label = labels[bestIdx],
            recognized = recognized,
            confidence = conf,
            animalMass = animalMass,
            top3 = order.take(3).map { Triple(labels[it].name, labels[it].group, animalProbs[it]) },
            preprocessMs = (t1 - t0) / 1e6,
            inferenceMs = (t2 - t1) / 1e6,
            threshold = threshold,
            customModel = isCustomModel,
        )
    }

    /** true bila assets/meta.json menunjuk model kustom FaunaScan (bukan ImageNet 398 kelas). */
    val isCustomModel: Boolean get() = mode != "imagenet_animal_398"

    override fun close() = interpreter.close()

    companion object {
        const val SIZE = 224
        private val MEAN = floatArrayOf(0.485f, 0.456f, 0.406f)
        private val STD = floatArrayOf(0.229f, 0.224f, 0.225f)
    }
}

