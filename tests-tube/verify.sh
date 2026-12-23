#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
python3 - <<'PY'
from pathlib import Path
from subprocess import check_call
from tempfile import TemporaryDirectory
import shutil, os

with TemporaryDirectory(prefix='g32-tube-') as tmp:
    root = Path(tmp)
    for folder in ('apps/jap_ridetube', 'kits/ridetube'):
        shutil.copytree(folder, root / folder)
    # Packaging only. The test archive never leaves its temporary directory.
    sdk = root / 'oap-sdk'
    sdk.mkdir()
    (sdk/'index.js').write_text('throw Error("Not an SDK; packaging test only")\n')
    (sdk/'package.json').write_text('{"name":"oap-sdk","version":"0.0.0-test"}\n')
    check_call(['python3', 'kits/ridetube/tools/build.py', 'jap_ridetube'], cwd=root)
    for ext in ('tgz', 'mgu'):
        check_call(['gzip', '-t', 'dist/jap_ridetube@0.7.8.'+ext], cwd=root)
    stage = root / 'dist/jap_ridetube'
    check_call(['cmp', 'apps/jap_ridetube/icon.png', stage/'rhmiData/resources/jap_ridetube_icon.png'])
    js = stage/'source/javascript'
    node = os.environ.get('NODE', 'node')
    for source in js.glob('*.js'):
        check_call([node, '--check', source])
    check_call([node, 'tests-tube/check.js', js])
    check_call([node, 'tests-vehicle/first-frame.js', stage])
PY
