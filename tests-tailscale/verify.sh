#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
python3 tests-tailscale/build.py
mkdir -p dist
stage=$(mktemp -d "$PWD/dist/test-ts.XXXXXX")
if [[ -n "${G32_PREVIEW:-}" ]]; then mkdir -p "$G32_PREVIEW"; fi
tar -xzf apps/iteriodev_tailscale/iteriodev_tailscale@1.2.4.tgz -C "$stage"
node tests-tailscale/transport.js "$stage"
node tests-tailscale/check.js "$stage"
