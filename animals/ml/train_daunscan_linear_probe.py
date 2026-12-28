"""Latih kepala klasifikasi DaunScan di atas backbone MobileNetV2 INT8 FaunaScan (linear probe)."""
import json, os, random, re, sys, time, glob
import numpy as np, onnx, onnxruntime as ort
from onnx import helper, numpy_helper, TensorProto
from PIL import Image
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, precision_recall_fscore_support, confusion_matrix
sys.path.insert(0, "/home/claude/animals-pedia/animals/ml")
from daun_labels_id import CLASSES, labels_json

BASE = "/home/claude/animals-pedia/animals/models/custom/faunascan_int8.onnx"
FEAT = "faunascan_mobilenetv2_1/global_average_pooling2d_1/Mean_Squeeze__653:0_DequantizeLinear_Output"
SRC = "/tmp/pv/repo/raw/color"
OUT = "/tmp/daun/out"; os.makedirs(OUT, exist_ok=True)
norm = lambda s: re.sub(r"[^a-z0-9]", "", re.sub(r"\(.*?\)", "", s).lower())

# 1. model fitur: potong graf setelah GAP
m = onnx.shape_inference.infer_shapes(onnx.load(BASE))
fm = onnx.utils.Extractor(m).extract_model(["image"], [FEAT])
onnx.save(fm, f"{OUT}/_feat.onnx")
so = ort.SessionOptions(); so.intra_op_num_threads = 2
sess = ort.InferenceSession(f"{OUT}/_feat.onnx", so, providers=["CPUExecutionProvider"])

def prep(path):
    return np.asarray(Image.open(path).convert("RGB").resize((224, 224), Image.BILINEAR), dtype=np.float32)[None]

folders = {norm(os.path.basename(d)): d for d in glob.glob(f"{SRC}/*")}
names = [c[0] for c in CLASSES]
rng = random.Random(7)
split = {"train": [], "val": [], "test": []}
per_class = []
# Split berbasis kelompok daun (leaf-map.json): beberapa foto PlantVillage adalah daun yang sama
# dari sudut berbeda, jadi satu daun tidak boleh muncul di latih dan uji sekaligus (mencegah kebocoran data).
LEAFMAP = json.load(open("/tmp/pv/leaf-map.json"))
def group_of(f):
    suf = os.path.basename(f).split("___")[-1].rsplit(".", 1)[0].lower()
    return LEAFMAP.get(suf, [f])[0]
n_groups = 0
for i, n in enumerate(names):
    fs = sorted(glob.glob(f"{folders[norm(n)]}/*"))
    groups = {}
    for f in fs: groups.setdefault(group_of(f), []).append(f)
    keys = sorted(groups); rng.shuffle(keys); n_groups += len(keys)
    total = len(fs); acc_n = 0
    for gk in keys:
        part = "train" if acc_n < total * .7 else ("val" if acc_n < total * .85 else "test")
        split[part] += [(f, i) for f in groups[gk]]; acc_n += len(groups[gk])
    per_class.append(total)
# kelas ke-39: bukan daun
NEG = len(names)
negs = sorted(glob.glob("/tmp/pv/negimg/*")); rng.shuffle(negs)
k = len(negs); a, b = int(k * .7), int(k * .85)
for part, sub in (("train", negs[:a]), ("val", negs[a:b]), ("test", negs[b:])):
    split[part] += [(f, NEG) for f in sub]
print("negatif (bukan daun):", k)
print("foto per kelas: min", min(per_class), "maks", max(per_class), "total", sum(per_class))

feats = {}
t0 = time.time()
for part, items in split.items():
    X = np.concatenate([sess.run(None, {"image": prep(f)})[0] for f, _ in items])
    y = np.array([l for _, l in items])
    feats[part] = (X, y)
    print(part, X.shape, f"{time.time()-t0:.0f}s")
np.savez(f"{OUT}/feats.npz", **{f"{p}_X": v[0] for p, v in feats.items()}, **{f"{p}_y": v[1] for p, v in feats.items()})

# 2. kepala klasifikasi: regresi logistik multinomial (pilih C terbaik dari validasi)
Xtr, ytr = feats["train"]; Xv, yv = feats["val"]; Xte, yte = feats["test"]
mu, sd = Xtr.mean(0), Xtr.std(0) + 1e-6
best = None
CW = {i: 1.0 for i in range(len(names))}; CW[NEG] = 105 / (ytr == NEG).sum() * 2.0
for C in (0.05, 0.1, 0.3, 1.0):
    clf = LogisticRegression(C=C, max_iter=3000, class_weight=CW)
    clf.fit((Xtr - mu) / sd, ytr)
    acc = accuracy_score(yv, clf.predict((Xv - mu) / sd))
    print("C", C, "val acc", round(acc * 100, 2))
    if not best or acc > best[0]: best = (acc, C, clf)
val_acc, C, clf = best
# latih ulang pada train+val dengan C terbaik
Xtv = np.concatenate([Xtr, Xv]); ytv = np.concatenate([ytr, yv])
mu, sd = Xtv.mean(0), Xtv.std(0) + 1e-6
clf = LogisticRegression(C=C, max_iter=4000, class_weight=CW).fit((Xtv - mu) / sd, ytv)

# lipat normalisasi ke bobot: logits = x @ (W/sd).T + (b - (mu/sd) @ W.T)
W = clf.coef_ / sd                      # [38,1280]
b = clf.intercept_ - (mu / sd) @ clf.coef_.T

# 3. graf final: backbone + Gemm + Softmax -> "probs"
g = fm.graph
Wt = numpy_helper.from_array(W.T.astype(np.float32), "daun_W")
bt = numpy_helper.from_array(b.astype(np.float32), "daun_b")
g.initializer.extend([Wt, bt])
g.node.extend([helper.make_node("Gemm", [FEAT, "daun_W", "daun_b"], ["daun_logits"], name="daun_head"),
               helper.make_node("Softmax", ["daun_logits"], ["probs"], name="daun_softmax", axis=1)])
del g.output[:]
g.output.extend([helper.make_tensor_value_info("probs", TensorProto.FLOAT, [None, len(names) + 1])])
fm.graph.name = "daunscan_mobilenetv2_int8"
onnx.checker.check_model(fm)
onnx.save(fm, f"{OUT}/daunscan_int8.onnx")

full = ort.InferenceSession(f"{OUT}/daunscan_int8.onnx", so, providers=["CPUExecutionProvider"])
# evaluasi end-to-end pada data uji (melalui model ONNX final)
P = np.concatenate([full.run(None, {"image": prep(f)})[0] for f, _ in split["test"]])
pred = P.argmax(1)
pr, rc, f1, _ = precision_recall_fscore_support(yte, pred, average="macro", zero_division=0)
acc = accuracy_score(yte, pred)
lat = []
for f, _ in split["test"][:80]:
    x = prep(f); t = time.perf_counter(); full.run(None, {"image": x}); lat.append((time.perf_counter() - t) * 1000)
# ambang dari validasi
Pv = np.concatenate([full.run(None, {"image": prep(f)})[0] for f, _ in split["val"]])
ok = (Pv.argmax(1) == yv) & (yv != NEG)
thr = float(np.clip(np.quantile(Pv.max(1)[ok], 0.05), 0.3, 0.7))
cover = float((P.max(1) >= thr).mean()); acc_conf = float((pred[P.max(1) >= thr] == yte[P.max(1) >= thr]).mean())
leaf = yte != NEG
leaf_acc = accuracy_score(yte[leaf], pred[leaf]); leaf_rej = float((pred[leaf] == NEG).mean())
neg_rec = float((pred[~leaf] == NEG).mean())
prl, rcl, f1l, _ = precision_recall_fscore_support(yte[leaf], pred[leaf], labels=range(len(names)), average="macro", zero_division=0)
cm = confusion_matrix(yte, pred, labels=range(len(names) + 1))
per_cls = (cm.diagonal() / cm.sum(1)).round(3).tolist()
res = {"dataset": "PlantVillage (GitHub spMohanty/PlantVillage-Dataset, raw/color)", "per_kelas": per_class[0],
       "n_train": int(len(ytr)), "n_val": int(len(yv)), "n_test": int(len(yte)),
       "metode": "linear probe: fitur backbone MobileNetV2 INT8 FaunaScan + regresi logistik multinomial",
       "C": C, "val_acc": round(val_acc * 100, 2), "test_acc": round(acc * 100, 2), "precision": round(pr * 100, 2),
       "recall": round(rc * 100, 2), "f1": round(f1 * 100, 2), "latency_ms_median": round(float(np.median(lat[5:])), 2),
       "size_mb": round(os.path.getsize(f"{OUT}/daunscan_int8.onnx") / 1e6, 2), "threshold": round(thr, 2),
       "coverage_at_threshold": round(cover * 100, 1), "acc_at_threshold": round(acc_conf * 100, 2),
       "leaf_test_acc": round(leaf_acc * 100, 2), "leaf_precision": round(prl * 100, 2), "leaf_recall": round(rcl * 100, 2),
       "leaf_f1": round(f1l * 100, 2), "leaf_wrongly_rejected_pct": round(leaf_rej * 100, 2), "notleaf_rejected_pct": round(neg_rec * 100, 2),
       "n_negatif": int(k), "split": "per kelompok daun (leaf-map.json), 70/15/15", "n_kelompok_daun": n_groups, "per_class_recall": dict(zip([f"{c[1]} – {c[2]}" for c in CLASSES], per_cls))}
json.dump(res, open(f"{OUT}/ringkasan.json", "w"), indent=2, ensure_ascii=False)
np.save(f"{OUT}/cm.npy", cm)
json.dump(labels_json(include_not_leaf=True), open(f"{OUT}/labels.json", "w"), indent=2, ensure_ascii=False)
json.dump({"app": "DaunScan", "mode": "custom_daun", "model_onnx": "daunscan_int8.onnx", "input_layout": "NHWC",
           "preprocess": "raw255", "num_total_outputs": len(names) + 1, "not_leaf_index": len(names), "threshold": round(thr, 2), "img_size": 224,
           "dataset": res["dataset"], "metode": res["metode"]}, open(f"{OUT}/meta.json", "w"), indent=2)
print(json.dumps({k: v for k, v in res.items() if k != "per_class_recall"}, indent=2))
