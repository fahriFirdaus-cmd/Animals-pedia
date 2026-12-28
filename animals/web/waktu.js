/* Latar sabana mengikuti waktu setempat: pagi (05–10), siang (10–15), sore (15–18), malam (18–05).
   Dimuat di <head> agar tema terpasang sebelum halaman tampil (tanpa kedip). */
(function () {
  "use strict";
  var KEY = "faunascan_waktu";
  var LABEL = { pagi: "🌅 Pagi", siang: "☀️ Siang", sore: "🌇 Sore", malam: "🌙 Malam" };

  function fromClock(d) {
    var h = (d || new Date()).getHours();
    if (h >= 5 && h < 10) return "pagi";
    if (h >= 10 && h < 15) return "siang";
    if (h >= 15 && h < 18) return "sore";
    return "malam";
  }
  function choice() { try { return localStorage.getItem(KEY) || "auto"; } catch (e) { return "auto"; } }
  function apply() {
    var c = choice();
    var w = c === "auto" ? fromClock() : c;
    document.documentElement.setAttribute("data-waktu", w);
    var sel = document.getElementById("waktu-select");
    if (sel) {
      sel.value = c;
      var autoOpt = sel.querySelector('option[value="auto"]');
      if (autoOpt) autoOpt.textContent = "🕒 Otomatis (" + LABEL[fromClock()].split(" ")[1] + ")";
    }
    return w;
  }
  apply();

  document.addEventListener("DOMContentLoaded", function () {
    var sel = document.getElementById("waktu-select");
    if (sel) {
      sel.addEventListener("change", function () {
        try { localStorage.setItem(KEY, sel.value); } catch (e) { /* abaikan */ }
        apply();
      });
    }
    apply();
    // periksa ulang tiap 5 menit, supaya tema berganti sendiri saat jam berganti
    setInterval(apply, 5 * 60 * 1000);
  });

  window.FaunaWaktu = { fromClock: fromClock, apply: apply };
})();
