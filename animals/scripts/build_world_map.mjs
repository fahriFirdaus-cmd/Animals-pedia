// Membangun data peta dunia satwa endemik -> animals/web/assets/world-map.json
//
// Pemakaian (sekali saja, hasilnya di-commit):
//   npm i world-atlas@2 topojson-client@3 topojson-simplify@3 d3-geo@3
//   node animals/scripts/build_world_map.mjs
//
// Sumber garis pantai: Natural Earth 1:50m (domain publik) lewat paket world-atlas.
// Koordinat satwa = perkiraan pusat sebaran alaminya (bukan titik observasi).

import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { feature } from "topojson-client";
import { presimplify, simplify, quantile } from "topojson-simplify";
import { geoNaturalEarth1, geoPath } from "d3-geo";

const require = createRequire(import.meta.url);
const OUT = new URL("../web/assets/world-map.json", import.meta.url);
const W = 1000;
const H = 520;

// id = id entri di ensiklopedia (encyclopedia.json), agar kartu bisa menampilkan data lengkap.
const ENDEMICS = [
  { id: "n01695060", region: "Pulau Komodo & Flores, Indonesia", lat: -8.55, lon: 119.49, area: "indonesia" },
  { id: "fauna_leucopsar_rothschildi", region: "Bali Barat, Indonesia", lat: -8.13, lon: 114.5, area: "indonesia" },
  { id: "fauna_nisaetus_bartelsi", region: "Pulau Jawa, Indonesia", lat: -7.3, lon: 110.4, area: "indonesia" },
  { id: "fauna_rhinoceros_sondaicus", region: "Ujung Kulon, Jawa Barat", lat: -6.75, lon: 105.35, area: "indonesia" },
  { id: "fauna_bubalus_depressicornis", region: "Sulawesi, Indonesia", lat: -2.2, lon: 121.0, area: "indonesia" },
  { id: "fauna_babyrousa_babyrussa", region: "Sulawesi & Kep. Togean", lat: 0.6, lon: 123.2, area: "indonesia" },
  { id: "fauna_tarsius_tarsier", region: "Sulawesi Utara", lat: 1.45, lon: 125.1, area: "indonesia" },
  { id: "n02489166", region: "Kalimantan (Borneo)", lat: 0.5, lon: 114.0, area: "indonesia" },
  { id: "n02480495", region: "Sumatra & Kalimantan", lat: 3.6, lon: 97.9, area: "indonesia" },
  { id: "fauna_paradisaea_apoda", region: "Papua & pulau sekitarnya", lat: -4.2, lon: 138.5, area: "indonesia" },
  { id: "n02510455", region: "Pegunungan Sichuan, Tiongkok", lat: 31.0, lon: 103.5, area: "asia" },
  { id: "n02509815", region: "Himalaya Timur", lat: 27.6, lon: 88.6, area: "asia" },
  { id: "n01882714", region: "Australia timur", lat: -27.5, lon: 152.3, area: "australia" },
  { id: "n01873310", region: "Australia timur & Tasmania", lat: -36.5, lon: 148.3, area: "australia" },
  { id: "fauna_osphranter_rufus", region: "Pedalaman Australia", lat: -25.0, lon: 133.0, area: "australia" },
  { id: "n02497673", region: "Madagaskar selatan", lat: -23.6, lon: 45.0, area: "afrika" },
  { id: "n02500267", region: "Madagaskar timur laut", lat: -17.0, lon: 49.0, area: "afrika" },
  { id: "n02480855", region: "Hutan Afrika Tengah", lat: -1.2, lon: 25.5, area: "afrika" },
  { id: "n01632777", region: "Xochimilco, Meksiko", lat: 19.26, lon: -99.1, area: "amerika" },
  { id: "n02056570", region: "Pulau subantarktika", lat: -54.3, lon: -36.5, area: "amerika" },
];

// Area zoom: [lonMin, latMin, lonMax, latMax]
const AREAS = {
  dunia: null,
  indonesia: [94, -11.5, 141.5, 6.5],
  asia: [70, 0, 140, 45],
  australia: [110, -45, 156, -9],
  afrika: [-20, -36, 55, 30],
  amerika: [-120, -58, -30, 32],
};

const enc = JSON.parse(readFileSync(new URL("../../netlify/functions/encyclopedia.json", import.meta.url)));
const byId = Object.fromEntries(enc.map((e) => [e.id, e]));

const topo = require("world-atlas/land-50m.json");
const simplified = simplify(presimplify(topo), quantile(presimplify(topo), 0.12));
const land = feature(simplified, simplified.objects.land);

const projection = geoNaturalEarth1().fitExtent([[6, 6], [W - 6, H - 6]], { type: "Sphere" });
const path = geoPath(projection).digits(1);

const markers = ENDEMICS.map((m) => {
  const e = byId[m.id];
  if (!e) throw new Error(`Entri ${m.id} tidak ada di ensiklopedia`);
  const [x, y] = projection([m.lon, m.lat]);
  return { id: m.id, name: e.name, latin: e.latin, group: e.group, iucn: e.iucn, region: m.region, area: m.area, x: +x.toFixed(1), y: +y.toFixed(1) };
});

const views = Object.fromEntries(
  Object.entries(AREAS).map(([k, b]) => {
    if (!b) return [k, [0, 0, W, H]];
    const [x0, y1] = projection([b[0], b[1]]);
    const [x1, y0] = projection([b[2], b[3]]);
    return [k, [+x0.toFixed(1), +y0.toFixed(1), +(x1 - x0).toFixed(1), +(y1 - y0).toFixed(1)]];
  })
);

const out = {
  width: W,
  height: H,
  sphere: path({ type: "Sphere" }),
  land: path(land),
  views,
  markers,
  source: "Natural Earth 1:50m via world-atlas (domain publik)",
};
writeFileSync(OUT, JSON.stringify(out));
console.log("OK", markers.length, "penanda,", Math.round(JSON.stringify(out).length / 1024), "KB");
