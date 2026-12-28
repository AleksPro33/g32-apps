# SPDX-License-Identifier: GPL-3.0-or-later
"""Build a G32 ID7 catalog from the pinned release and a locally built renderer."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile

ORIGINAL = "563f30ad64ef3329301bcf4412c9c2e82f7d7e23fe958072c5bb29353ad79904"
RENDERER = "files/waze-on-cluster"


def check(ok, label):
    if not ok:
        raise ValueError(label)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def unpack(path):
    files, modes = {}, {}
    with tarfile.open(path, 'r:gz') as archive:
        for member in archive:
            name = member.name
            check(member.isfile() and name not in files and not Path(name).is_absolute()
                  and '..' not in Path(name).parts and Path(name).as_posix() == name, name)
            files[name] = archive.extractfile(member).read()
            modes[name] = member.mode
    check(len(files) == 70, 'member count')
    manifest = json.loads(files.pop('component.json'))
    for entry in manifest['files']:
        name = 'files/' + entry['path']
        check(digest(files[name]) == entry['sha256'] and
              modes[name] == int(entry['mode'], 8), name)
    return manifest, files, modes


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def build(tree, original, out):
    check(digest(original.read_bytes()) == ORIGINAL, 'original package hash')
    src = tree / 'native/waze-on-cluster'
    config = json.loads((src / 'component.json').read_text())
    check(config['version'] == '0.18.503' and config['mguHmi'] == ['ID7'], 'target')
    manifest, files, modes = unpack(original)
    check(manifest['id'] == config['id'] == 'waze-on-cluster' and manifest['version'] == '0.18.5', 'base')
    renderer = (src / 'build/target/waze-on-cluster').read_bytes()
    check(renderer.startswith(b'\x7fELF\x02\x01') and renderer[18:20] == b'\x3e\x00', 'ELF amd64')
    files[RENDERER] = renderer
    for field in ('version', 'mguHmi', 'title', 'description'):
        manifest[field] = config[field]
    for entry in manifest['files']:
        if 'files/' + entry['path'] == RENDERER:
            entry['sha256'] = digest(renderer)
    with tempfile.TemporaryDirectory() as work:
        stage = Path(work)
        for name, data in files.items():
            dest = stage / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)
        kit = json.loads(json.dumps(manifest))
        for field in ('requires', 'uninstallable'):
            kit[field] = config[field]
        for f in kit['files']:
            f['from'] = 'files/' + f['path']
            del f['sha256']
        for u in kit['units']:
            u['from'] = 'units/' + u['name']
        for d in kit['dropins']:
            d['from'] = 'dropins/' + d['unit'] + '.d/' + d['name']
        write_json(stage / 'component.json', kit)
        subprocess.run(['node', tree / 'release/tool_artifact.js', stage, '--out', out, '--catalog'], check=True)
    index = out / 'catalog.json'
    catalog = json.loads(index.read_text())
    entry, = catalog['components']
    artifact = entry['artifact']
    path = out / artifact['name']
    check(unpack(path) == (manifest, files, modes), 'unexpected package change')
    check(path.stat().st_size == artifact['size'] and digest(path.read_bytes()) == artifact['sha256'], 'artifact')
    entry['optional'] = True
    entry['texts'] = {'ru': {'title': config['title'], 'description':
        'ID7. Восстановление явно сохранённого окна G32 при совместимой раскладке HUD. Выключение окна отменяет восстановление. Экспериментальная замена «Карт на приборах».'}}
    artifact['url'] = path.name
    write_json(index, catalog)
    print('Verified 70 members and modes, 68 unchanged payloads, renderer SHA256', digest(renderer))
    print(artifact)


if __name__ == '__main__':
    build(*(Path(p).resolve() for p in sys.argv[1:]))
