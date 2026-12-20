"""Rebuild 1.6.10 from the pinned 1.6.8 archive, preserving the SDK."""
from pathlib import Path
import gzip
import hashlib
import io
import json
import struct
import tarfile

HERE = Path(__file__).resolve().parent
APP = HERE.parent / "apps" / "iteriodev_seats"
OLD = "iteriodev_seats@1.6.8"
NEW = "iteriodev_seats@1.6.10"
SOURCE = "4ef6a05b400c63ab5a639439902d7e6175ffad1dadc46f1ee1110becb0e0135d"
VERSION = "1.6.10"


def icon(name, size):
    png = (APP / name).read_bytes()
    if png[:8] != b"\x89PNG\r\n\x1a\n" or struct.unpack(">II", png[16:24]) != (size, size):
        raise ValueError(name)
    return png


def javascript(data):
    src = data.decode()

    def change(a, b):
        nonlocal src
        if src.count(a) != 1:
            raise ValueError(a)
        src = src.replace(a, b)

    def section(start, end, filename):
        part = (HERE / filename).read_text(encoding="utf-8").rstrip()
        change(src[src.index(start):src.index(end, src.index(start))], part + "\n\n")

    section("function connect() {", "// ---- screens (the renderer)", "session.js")
    section("function onEvent(name) {", "// the seats page is", "events.js")
    section("    // another page: nothing keeps moving", "    connect();", "hooks.js")
    change("    onShutdown: () => jogEnd(true),", "    onHidden: hide,\n    onShutdown: hide,")
    change("    saveMode.driver = saveMode.passenger = false;\n    try", "    disarm();\n    try")
    change("SHV: ['Высота', 'HeightLbl']", "SHV: ['Height', 'HeightLbl']")
    change("'Mem2', 'Сохранить', 'Exit'", "'Mem2', 'Save', 'Exit'")
    change("'Служба Comfort не запущена'", "noData")
    change("'Установите службу Comfort в Store'", "'Нет свежего ответа службы'")
    change("screens.set(name, { hidden: !!t })", "screens.set(name, { hidden: !!t, head: noData, line: 'Управление недоступно до нового ответа Comfort' })")
    change("SLV: 'Seat'", "SLV: 'Сиденье'")
    change("'moving back', 'moving forward'", "'запрос назад', 'запрос вперёд'")
    change("'reclining', 'upright'", "'запрос назад', 'запрос вперёд'")
    src = src.replace("'down', 'up'", "'запрос вниз', 'запрос вверх'")
    change("refused by the seat module", "отказ блока сиденья")
    change("no answer · try again", "нет ответа блока")
    change("not taken by the car · try again", "нет подтверждения от автомобиля")
    change(": moving`", ": команда Comfort`")
    change("'Дверь открыта: назад · закрыта: возврат'", "'Выход общий · возврат зависит от условий Comfort'")
    change("'Сначала нажмите Сохранить → Лёгкий выход'", "'Сохранить → Лёгкий выход → Сохранить'")
    change("'Where the steering wheel is, easy exit, and how the Seats app works'", "'Сторона руля и общий переключатель лёгкого выхода'")
    change(r"'The driver\'s seat in the right half' : 'Right: the driver\'s seat in the right half'", "'Водитель справа' : 'Водитель слева'")
    change("!s.exit[seat] || !parked", "!s.exit[seat] || !parked || s.stationary === false")
    change("job === 'memory' && recall && recall.seat === seat", "job === 'memory' && s.jobSeat === seat && recall && recall.seat === seat")
    change("const status = going >= 0 ?", """const status = save && confirm ? [(confirm === 'Exit' ? 'Выход' : 'M' + (Number(confirm.slice(-1)) + 1)) + ' · нажмите Сохранить для записи', COL.warn]
        : save ? ['Выберите M1–M3 или Лёгкий выход', COL.accent]
        : note && !f && !job && !h ? [note,COL.warn]
        : going >= 0 ?""")
    change("Удерживайте кнопку — сиденье движется, пока держите", "Общая память Comfort · удерживайте для регулировки")
    change("Moving to M", "Память M")
    change(" · tap M", " · нажмите M")
    change(" to stop`", " для остановки`")
    change("parked = !!tool.parked;", "parked = guarded(tool);")
    change("!s.exit[seat] || !parked || s.stationary === false", "!parked || (s.pre[seat] ? tool.settings.easyExit : !s.exit[seat])")
    change("s.pre[seat] ? [driver ?", "s.pre[seat] && !tool.settings.easyExit ? ['Кнопка «Лёгкий выход» · вернуть кресло', COL.accent] : s.pre[seat] ? [driver ?")
    change("disabled: !save && !m && !job", "disabled: !save && (!m || !parked) && !job && !ownJob")
    change("sub: t.seats.exit.driver ||", "sub: !guarded(t) ? 'Автоматика требует Comfort 0.6.15, P и 0 км/ч' : t.seats.exit.driver ||")
    change("const status = save && confirm ?", """const status = s.stopUnconfirmed ? ['Остановка не подтверждена', COL.warn]
        : !job && !h && !save && !f && !note && !parked ?
          [s.g32Guard === 1 ? 'Для автоматики нужны P и 0 км/ч' : 'Для автоматики нужен Comfort 0.6.15', COL.warn]
        : h && mv && mv.phase==='pending' ? ['Запрос принят · ждём блок кресла',COL.accent]
        : mv && mv.phase==='stopping' ? ['Запрошена остановка',COL.warn]
        : save && confirm ?""")
    return src.encode()


def rebuild():
    original = (APP / (OLD + ".tgz")).read_bytes()
    if hashlib.sha256(original).hexdigest() != SOURCE or json.loads((APP / "app.json").read_bytes())["version"] != VERSION:
        raise ValueError("unexpected source or app version")
    output = io.BytesIO()
    contents = {
        "icon.png": icon("icon.png", 114),
        "rhmiData/resources/iteriodev_seats_icon.png": icon("icon-rhmi.png", 140),
    }
    with tarfile.open(fileobj=io.BytesIO(original), mode="r:gz") as src, \
            gzip.GzipFile(fileobj=output, mode="wb", mtime=0, compresslevel=9) as gz, \
            tarfile.open(fileobj=gz, mode="w", format=tarfile.USTAR_FORMAT) as dst:
        for old in src:
            if not old.isfile():
                raise ValueError(old.name)
            rel = old.name.removeprefix(OLD + "/")
            data = src.extractfile(old).read()
            if rel in contents:
                data = contents.pop(rel)
            elif rel == "src/main.js":
                data = javascript(data)
            elif rel in ("mgu-app.json", "package.json", "npm-shrinkwrap.json"):
                doc = json.loads(data)
                doc["version"] = VERSION
                if "mguRequires" in doc:
                    doc["mguRequires"] = json.loads((APP/"app.json").read_bytes())["requires"]
                if rel == "mgu-app.json":
                    doc["tree"] = NEW
                data = json.dumps(doc, ensure_ascii=False, indent=2).encode() + b"\n"
            info = tarfile.TarInfo(old.name.replace(OLD + "/", NEW + "/"))
            info.size, info.mode = len(data), old.mode
            dst.addfile(info, io.BytesIO(data))
    if contents:
        raise ValueError("missing icon entry")
    return output.getvalue()


if __name__ == "__main__":
    data = rebuild()
    with tarfile.open(APP / (OLD + ".tgz")) as before, tarfile.open(fileobj=io.BytesIO(data)) as after:
        expected = [n.replace(OLD + "/", NEW + "/") for n in before.getnames()]
        if after.getnames() != expected:
            raise ValueError("archive layout changed")
        for a, b in zip(before, after):
            if a.name.removeprefix(OLD + "/") in ("mgu-app.json", "package.json", "npm-shrinkwrap.json",
                                                    "icon.png", "rhmiData/resources/iteriodev_seats_icon.png", "src/main.js"):
                continue
            if before.extractfile(a).read() != after.extractfile(b).read() or a.mode != b.mode:
                raise ValueError(a.name)
    path = APP / (NEW + ".tgz")
    if path.is_symlink() or path.resolve().parent != APP.resolve():
        raise ValueError(path)
    path.write_bytes(data)
    print(path, hashlib.sha256(path.read_bytes()).hexdigest())
