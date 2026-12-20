"""Build the ID7 client locally. Requires Python 3.13, macOS sips, patch and Node."""
import gzip
import hashlib
import io
import json
from pathlib import Path
import struct
import subprocess
import sys
import tarfile
import tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
APP = ROOT / 'apps/bimmervision'
DIST = ROOT / 'dist'
VERSION = '0.2.153'
ORIGINAL = APP / 'bimmervision@0.2.151.tgz'
TARGET = APP / ('bimmervision@' + VERSION + '.tgz')
SOURCE_HASH = '5273650b614a13bb15e14bce285293a6588b1bdd84edd23c170bf787f57546e1'
ICONS = {'package/icon.png': 114,
         'package/rhmiData/variantGroups/Common/images/bimmervision2.png': 140,
         'package/rhmiDataStartWidget/variantGroups/Common/images/bimmervision2.png': 512}


def check(condition, message):
    if not condition:
        raise ValueError(message)


def png(path, size):
    data = path.read_bytes()
    check(data[:8] == b'\x89PNG\r\n\x1a\n' and struct.unpack('>II', data[16:24]) == (size, size),
          'Unexpected PNG size: ' + str(path))
    return data


def package_files(stage):
    check(hashlib.sha256(ORIGINAL.read_bytes()).hexdigest() == SOURCE_HASH, 'Unexpected source package')
    meta = json.loads((APP / 'app.json').read_bytes())
    check(meta['version'] == VERSION and meta['id'] == 'bimmervision', 'Check app.json')
    modes = {}
    with tarfile.open(ORIGINAL, 'r:gz') as archive:
        for member in archive:
            dest = stage / member.name
            check(member.isfile() and member.name not in modes and member.name.startswith('package/')
                  and dest.resolve().is_relative_to(stage / 'package'), 'Invalid source member')
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(archive.extractfile(member).read())
            modes[member.name] = member.mode
    subprocess.run(['patch', '-s', '-p1', '-F', '0', '-i', str(HERE / 'client.patch')],
                   cwd=stage, stdin=subprocess.DEVNULL, check=True)
    subprocess.run(['patch', '-s', '-p1', '-F', '0', '-i', str(HERE / 'diagnostics.patch')],
                   cwd=stage, stdin=subprocess.DEVNULL, check=True)
    (stage / 'package/src/setup-state.js').write_bytes((HERE / 'setup-state.js').read_bytes())
    state = 'package/src/recorder-state.js'
    (stage / state).write_bytes((HERE / 'recorder-state.js').read_bytes())
    modes[state] = 0o644
    for name in ['package/package.json', 'package/npm-shrinkwrap.json', 'package/rhmiData/application.json']:
        path = stage / name
        raw = path.read_bytes()
        previous = b'0.2.151' if name == 'package/package.json' else b'0.2.149'
        check(raw.count(previous) == 1, 'Unexpected version ' + name)
        path.write_bytes(raw.replace(previous, VERSION.encode()))
    source = APP / 'icon.png'
    icon = png(source, 512)
    for name, size in ICONS.items():
        dest = stage / name
        if size == 512:
            dest.write_bytes(icon)
        else:
            subprocess.run(['sips', '-z', str(size), str(size), str(source), '--out', str(dest)],
                           check=True, stdout=subprocess.DEVNULL)
        png(dest, size)
    return modes


def build(stage):
    modes = package_files(stage)
    content = io.BytesIO()
    with gzip.GzipFile(filename='', mode='wb', fileobj=content, mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode='w', format=tarfile.USTAR_FORMAT) as tar:
            for name, mode in sorted(modes.items()):
                data = (stage / name).read_bytes()
                info = tarfile.TarInfo(name)
                info.mode, info.size = mode, len(data)
                tar.addfile(info, io.BytesIO(data))
    with tarfile.open(fileobj=io.BytesIO(content.getvalue()), mode='r:gz') as archive:
        check(set(archive.getnames()) == set(modes), 'Archive inventory mismatch')
        for member in archive:
            check(archive.extractfile(member).read() == (stage / member.name).read_bytes(), member.name)
    return content.getvalue()


if __name__ == '__main__':
    check(DIST.resolve().parent == ROOT and APP.resolve().parent == ROOT / 'apps', 'Unexpected paths')
    DIST.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=DIST, prefix='recorder-') as name:
        work = Path(name)
        data = build(work)
        for runtime in sys.argv[1:] or ['node']:
            subprocess.run([runtime, str(HERE / 'test.js'), str(work / 'package')], cwd=ROOT, check=True)
        target = work / TARGET.name
        target.write_bytes(data)
        target.replace(TARGET)
        print(TARGET.relative_to(ROOT), hashlib.sha256(data).hexdigest())
