"""Single-app MGU Store checkout. The unit supplies its own oap-sdk."""
import json
import sys
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
APP = 'getproger_eq_config'
PREFIX = 'mgu-repo/g32-sound/'
catalog = json.loads((ROOT / 'mgu-repo.json').read_text())
entry, = [item for item in catalog['components'] if item['id'] == APP]
catalog['components'] = [entry]
spec = json.loads((ROOT / entry['path'] / entry['manifest']).read_text())
assert all(entry[k] == spec[k] for k in ('id', 'version', 'description', 'title'))
assert entry['mguHmi'] == ['ID7'] and entry['build']['sdk'] == 'oap-sdk'
inputs = [entry['path'], 'LICENSE', 'tests-sound'] + [
    p for p in entry['build']['shared'] if p != 'oap-sdk']
files = []
for name in inputs:
    root = ROOT / name
    assert root.exists(), name
    for p in root.rglob('*') if root.is_dir() else [root]:
        rel = p.relative_to(ROOT)
        assert not p.is_symlink() and p.resolve().is_relative_to(ROOT)
        if p.is_file() and not any(s.startswith('.') or s=='__pycache__' for s in rel.parts):
            files.append(rel.as_posix())
assert len(files) == len(set(files))
dest = Path(sys.argv[1]).resolve()
with ZipFile(dest, 'w', compression=ZIP_DEFLATED) as z:
    for name in sorted(files):
        z.write(ROOT / name, PREFIX + name)
    z.writestr(PREFIX + 'mgu-repo.json', json.dumps(catalog, indent=2, ensure_ascii=False)+'\n')
with ZipFile(dest) as z:
    assert z.testzip() is None
    assert all(n.startswith(PREFIX) and 'oap-sdk/' not in n for n in z.namelist())
    assert all(z.read(PREFIX+n) == (ROOT / n).read_bytes() for n in files)
    assert json.loads(z.read(PREFIX+'mgu-repo.json')) == catalog
    print('ID7', APP, spec['version'], len(z.namelist()), 'files, only one component')
