"""Rebuild only the client, from the pinned Tailscale 1.2.2 Store package."""
import gzip
import hashlib
import io
import json
from pathlib import Path
import struct
import tarfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
APP = ROOT / 'apps/iteriodev_tailscale'
OLD = 'iteriodev_tailscale@1.2.2'
NEW = 'iteriodev_tailscale@1.2.4'
PIN = 'beb8b7ab0b23e2108e5e9b97a7be4957c7d035b43f0ee7818356f7ffd41ca681'


def swap(text, before, after):
    if text.count(before) != 1:
        raise ValueError(before)
    return text.replace(before, after)


def client(text):
    text = text.replace('\r\n', '\n')
    shared = (ROOT / 'apps/g32_lab/link-state.js').read_text()
    decoder = shared.split('// BEGIN UPLINK DECODER\n')[1].split('// END UPLINK DECODER')[0]
    for start, end, source in (
            ('function readAll()', '// ---- screens', 'session.js'),
            ('const STATE =', '// ---- RHMI', 'view.js'),
            ("    screens.on('show'", '// ---- lifecycle', 'hooks.js')):
        section = text[text.index(start):text.index(end, text.index(start))]
        replacement = (HERE / source).read_text().rstrip() + '\n\n'
        if source == 'view.js':
            replacement = decoder + replacement
        text = swap(text, section, replacement)
    text = swap(text, 'let armedAt = 0;\n', '')
    text = swap(text, "const online = () => !!(uplink && uplink.state === 'online');", '')
    text = swap(text, '    states: STATES,', "    states: STATES,\n    onHidden: hide,\n    onShutdown: hide,")
    return text


def layout(doc):
    labels = dict(stateLabel='СТАТУС', stateText='ПРОВЕРКА', stateSub='Запрос статуса',
                  actionBtn='Обновить', logoutBtn='Выйти', renameBtn='Имя узла', panelTitle='ВХОД В СЕТЬ',
                  step1='Отсканируйте код телефоном', step2='Подтвердите вход в сеть',
                  step3='Проверьте статус на экране', linkHead='ИЛИ ОТКРОЙТЕ ССЫЛКУ', linkText='',
                  reach1='', reach2='', reach3='', renameBack='Назад', nameField='', cancelBtn='Отмена',
                  defaultBtn='Имя mgu', saveBtn='Сохранить')
    for screen in doc['screens']:
        for comp in screen['components']:
            key, opts = comp['name'], comp['opts']
            if key in labels:
                opts['text'] = labels.pop(key)
            if key == 'homeFrame':
                opts.update(title='Личная сеть', sub='BMW G32 · Tailscale 1.2.4', chips=[])
            if key == 'renameFrame':
                opts.update(title='Имя устройства', sub='', chips=[])
            if key == 'infoTable':
                opts['rows'] = 'Устройство | --\nАдрес | --\nАккаунт | --'
            if key == 'stateText':
                opts['size'] = 76
            if key == 'nameField':
                opts['label'] = 'Имя'
            if key == 'panelEmpty':
                opts.update(head='Проверка', line='Получаем статус службы')
    if labels:
        raise ValueError(labels)
    return doc


def encode(obj):
    return (json.dumps(obj, ensure_ascii=False, indent=2)+'\n').encode()


def patch(name, data):
    if name in ('package.json', 'npm-shrinkwrap.json', 'mgu-app.json'):
        doc = json.loads(data)
        doc['version'] = NEW.split('@')[1]
        if name == 'mgu-app.json':
            doc['tree'] = NEW
        return encode(doc)
    if name == 'src/main.js':
        return client(data.decode()).encode()
    if name == 'src/tsapi.js':
        # The HTTP idle timeout alone cannot finish an aborted or trickling response.
        text = data.decode().replace('\r\n','\n')
        text = swap(text, "            const chunks = [];", """            const chunks = [];
            res.on('aborted', () => reject(new Error('incomplete status')));
            res.on('error', reject);""")
        text = swap(text, '        req.setTimeout(o.timeoutMs || 5000, () => req.abort());',
                    """        const timer = setTimeout(() => {
            reject(Object.assign(new Error('timeout'), {code:'ETIMEDOUT'}));
            req.abort();
        }, o.timeoutMs || 5000);
        req.on('close', () => {
            clearTimeout(timer);
            reject(new Error('request closed before response'));
        });""")
        return text.encode()
    if name == 'renderer/screens.json':
        return encode(layout(json.loads(data)))
    if name in ('icon.png', 'rhmiData/resources/oap-tailscale_icon.png'):
        size = 114 if name == 'icon.png' else 140
        image = (APP / ('icon.png' if size == 114 else 'icon-rhmi.png')).read_bytes()
        if image[:8] != b'\x89PNG\r\n\x1a\n' or struct.unpack('>II',image[16:24]) != (size,size):
            raise ValueError(name)
        return image
    if name in ['renderer/kit/fonts/'+family+'.json' for family in ('label','bold','light','num')]:
        return (ROOT / 'kit/localization/fonts/cyrillic-ru.json').read_bytes()
    if name == 'renderer/kit/fonts.js':
        return swap(data.decode(), 'glyphs: s.glyphs,', 'cacheKey: j.cacheKey, glyphs: s.glyphs,').encode()
    if name == 'renderer/kit/record.js':
        return swap(data.decode(), "const k = family + '@' + f.size;",
                    "const k = family + '@' + f.size + (f.cacheKey ? '#' + f.cacheKey : '');").encode()
    return data


def build():
    source = (APP / (OLD+'.tgz')).read_bytes()
    if hashlib.sha256(source).hexdigest() != PIN:
        raise ValueError('Different source package')
    content = io.BytesIO()
    expected = {}
    with tarfile.open(fileobj=io.BytesIO(source)) as src, \
            gzip.GzipFile(fileobj=content,mode='wb',mtime=0) as gz, \
            tarfile.open(fileobj=gz,mode='w',format=tarfile.USTAR_FORMAT) as dst:
        for old in src:
            if not old.isfile():
                raise ValueError(old.name)
            data = patch(old.name.removeprefix(OLD+'/'),src.extractfile(old).read())
            info = tarfile.TarInfo(old.name.replace(OLD+'/',NEW+'/'))
            info.size,info.mode = len(data),old.mode
            expected[info.name] = data
            dst.addfile(info,io.BytesIO(data))
    with tarfile.open(fileobj=io.BytesIO(content.getvalue())) as check:
        if check.getnames()!=list(expected):
            raise ValueError('inventory')
        for member in check:
            if check.extractfile(member).read()!=expected[member.name]:
                raise ValueError(member.name)
    target=APP/(NEW+'.tgz')
    if target.is_symlink() or APP.resolve().parent!=ROOT/'apps':
        raise ValueError(target)
    target.write_bytes(content.getvalue())
    print(target.name,hashlib.sha256(target.read_bytes()).hexdigest())


if __name__ == '__main__':
    build()
