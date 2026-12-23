#!/bin/bash
# Run from the repository root with Bash, Python 3 and node in PATH.
# All services are simulated. No Store connection and no installation.
set -eu
cd "$(dirname "$0")/.."
mkdir -p preview/mgu-090
for app in g32_comfort live_data dtc_scanner warmup; do python3 kit/tools/build.py "$app" --language ru --preview-only; done
python3 kits/dzooky/tools/build.py dpf --preview-only
export INPUT_PREVIEW="$PWD/preview/mgu-090/input.png"
export DTC_PREVIEW="$PWD/preview/mgu-090"
node --version
node tests-comfort/id7.js
node tests-comfort/transfer.js
TRANSFER_PREVIEW="$PWD/preview/mgu-090/transfer"
mkdir -p "$TRANSFER_PREVIEW"
TRANSFER_PREVIEW="$TRANSFER_PREVIEW" node tests-comfort/transfer-screen.js
for suite in tests-comfort/{monitor,climate,drive,drive-input,presets,capabilities,preview,climate-screen}.js kit/tools/test_{dtc_g32,dtc_idle,dtc_texts,dtc_driver_ru,dtc_plausibility_ru,blind_history,blind_monitor,blind_background,live_data,live_data_g32}.js tests-dpf/g32.js; do echo "$suite"; node "$suite"; done
node kit/tools/test_live_data_b57.js
node tests-dpf/g32.js --unknown
node tests-warmup/g32.js
if [[ "${1:-}" == "--ipc" ]]; then node tests-comfort/comfort.js; fi
