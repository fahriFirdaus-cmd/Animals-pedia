#!/usr/bin/env bash
# Mengunduh subset citra satwa liar berlisensi terbuka dari iNaturalist API (36 spesies, 6 kelompok)
# Pemakaian: bash scripts/download_subset.sh 120
set -euo pipefail
N=${1:-120}
python3 scripts/download_animals.py --max-per-class "$N"
echo "Lanjutkan: python3 ml/prepare_data.py --src data/animals_raw --max-per-class $N"
