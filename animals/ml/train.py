"""Pelatihan model klasifikasi satwa 36 spesies / 6 kelompok taksonomi (MobileNetV2 + transfer learning).

Tahap 1: backbone dibekukan, hanya kepala klasifikasi yang dilatih.
Tahap 2: fine-tuning N lapisan teratas backbone dengan learning rate kecil.

Catatan domain hewan: augmentasi flip hanya horizontal (bukan vertikal) karena orientasi
gravitasi hewan berdiri/terbang/berenang penting untuk membedakan takson.

Contoh:
  python ml/train.py --epochs-head 6 --epochs-ft 10 --ft-layers 60
"""
import argparse
import json
import time

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import tensorflow as tf
from tensorflow import keras

from config import (BATCH_SIZE, CLASS_NAMES, FIG_DIR, IMG_SIZE, MODEL_DIR,
                    RESULT_DIR, SEED, SPLIT_DIR)


def load_split(name, shuffle):
    return keras.utils.image_dataset_from_directory(
        SPLIT_DIR / name, labels="inferred", label_mode="categorical",
        class_names=CLASS_NAMES, image_size=(IMG_SIZE, IMG_SIZE),
        batch_size=BATCH_SIZE, shuffle=shuffle, seed=SEED)


def build_model(weights, dropout=0.3):
    inputs = keras.Input(shape=(IMG_SIZE, IMG_SIZE, 3), name="image")  # piksel RGB 0..255
    x = keras.layers.Rescaling(1.0 / 127.5, offset=-1.0, name="preprocess")(inputs)
    base = keras.applications.MobileNetV2(
        input_shape=(IMG_SIZE, IMG_SIZE, 3), include_top=False, weights=weights)
    base.trainable = False
    x = base(x, training=False)
    x = keras.layers.GlobalAveragePooling2D()(x)
    x = keras.layers.Dropout(dropout)(x)
    outputs = keras.layers.Dense(len(CLASS_NAMES), activation="softmax", name="probs")(x)
    return keras.Model(inputs, outputs, name="faunascan_mobilenetv2"), base


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--weights", default="imagenet")
    ap.add_argument("--epochs-head", type=int, default=8)
    ap.add_argument("--epochs-ft", type=int, default=10)
    ap.add_argument("--ft-layers", type=int, default=60, help="jumlah lapisan teratas backbone yang di-unfreeze")
    ap.add_argument("--resume", action="store_true",
                    help="lanjutkan fine-tuning dari models/faunascan.keras (lewati tahap 1)")
    args = ap.parse_args()

    tf.keras.utils.set_random_seed(SEED)
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    FIG_DIR.mkdir(parents=True, exist_ok=True)
    RESULT_DIR.mkdir(parents=True, exist_ok=True)

    augment = keras.Sequential([
        keras.layers.RandomFlip("horizontal"),         # hanya horizontal agar orientasi anatomi satwa wajar
        keras.layers.RandomRotation(0.12),
        keras.layers.RandomZoom((-0.25, 0.2)),         # variasi jarak foto satwa liar
        keras.layers.RandomTranslation(0.1, 0.1),
        keras.layers.RandomContrast(0.25),
        keras.layers.RandomBrightness(0.2, value_range=(0, 255)),
    ], name="augment")

    AUTOTUNE = tf.data.AUTOTUNE
    train_ds = load_split("train", True).map(
        lambda x, y: (augment(x, training=True), y), num_parallel_calls=AUTOTUNE).prefetch(AUTOTUNE)
    val_ds = load_split("val", False).cache().prefetch(AUTOTUNE)

    loss = keras.losses.CategoricalCrossentropy(label_smoothing=0.1)
    metrics = ["accuracy"]
    prev = None
    if args.resume:
        model = keras.models.load_model(MODEL_DIR / "faunascan.keras")
        base = next(l for l in model.layers if l.name.startswith("mobilenetv2"))
        prev = json.loads((RESULT_DIR / "history.json").read_text())
    else:
        model, base = build_model(None if args.weights.lower() == "none" else args.weights)

    def callbacks():
        return [
            keras.callbacks.EarlyStopping(monitor="val_loss", patience=3, restore_best_weights=True),
            keras.callbacks.ReduceLROnPlateau(monitor="val_loss", factor=0.3, patience=2, min_lr=1e-6),
        ]

    t0 = time.time()
    if not args.resume:
        model.compile(optimizer=keras.optimizers.Adam(1e-3), loss=loss, metrics=metrics)
        h1 = model.fit(train_ds, validation_data=val_ds, epochs=args.epochs_head, callbacks=callbacks())

    # Tahap 2: fine-tuning lapisan atas (BatchNorm tetap beku agar statistik stabil)
    base.trainable = True
    for layer in base.layers[:-args.ft_layers]:
        layer.trainable = False
    for layer in base.layers:
        if isinstance(layer, keras.layers.BatchNormalization):
            layer.trainable = False
    model.compile(optimizer=keras.optimizers.Adam(1e-4), loss=loss, metrics=metrics)
    h2 = model.fit(train_ds, validation_data=val_ds, epochs=args.epochs_ft, callbacks=callbacks())
    train_time = time.time() - t0

    model.save(MODEL_DIR / "faunascan.keras")

    keys = ("accuracy", "val_accuracy", "loss", "val_loss")
    if prev:
        hist = {k: prev[k] + h2.history[k] for k in keys}
        hist["head_epochs"] = prev["head_epochs"]
        hist["train_time_s"] = round(prev["train_time_s"] + train_time, 1)
    else:
        hist = {k: h1.history[k] + h2.history[k] for k in keys}
        hist["head_epochs"] = len(h1.history["loss"])
        hist["train_time_s"] = round(train_time, 1)
    (RESULT_DIR / "history.json").write_text(json.dumps(hist, indent=2))

    fig, axes = plt.subplots(1, 2, figsize=(10, 3.6))
    ep = range(1, len(hist["loss"]) + 1)
    for ax, key, title in [(axes[0], "accuracy", "Akurasi"), (axes[1], "loss", "Loss")]:
        ax.plot(ep, hist[key], "o-", label="train")
        ax.plot(ep, hist["val_" + key], "s-", label="validasi")
        ax.axvline(hist["head_epochs"] + 0.5, ls="--", c="gray", lw=1)
        ax.set_title(title); ax.set_xlabel("Epoch"); ax.legend(); ax.grid(alpha=0.3)
    fig.tight_layout()
    fig.savefig(FIG_DIR / "training_curve.png", dpi=150)
    print(f"Selesai. Waktu latih {train_time/60:.1f} menit. Model: {MODEL_DIR/'faunascan.keras'}")


if __name__ == "__main__":
    main()
