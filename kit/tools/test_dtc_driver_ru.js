'use strict';
// Run the staged Russian app, its actual pack, fonts, renderer and QR sheets.
// No vehicle or filesystem writes by the app. Preview output is optional.
const assert = require('assert'), fs = require('fs'), path = require('path'), Module = require('module');
const stage = path.resolve(process.argv[2] || 'dist/dtc_scanner/source/javascript');
const kit = (name) => require(path.join(stage, 'kit', name));
const { Recorder, play } = kit('record'), { Canvas } = kit('canvas'), { t, getLanguage } = kit('i18n');
const spec = kit('app-spec.json'), ru = require(path.join(stage, 'driver-ru'));
const sample = [
    ['E11598', 'набор 3'], ['E114D0', 'набор 2'], ['E115B9', 'стабилизации'],
    ['E11518', 'отображения'], ['E12C3B', 'Старт-стоп'], ['E12CA6', 'звукового сигнала'],
    ['80417C', 'нижнего датчика']
];
const ids = { '60': '0F2710', '40': '0F2680' };
const entry = (p) => ({code: p[0], status: p[0] === 'E12CA6' ? 4 : 9, mem: 'fault'});
const saved = {at: Date.UTC(2026, 11, 21, 15, 33, 12), mask: 12, ecus: [
    {addr: 0x60, faultOK: true, dtcs: sample.slice(0, 6).map(entry)},
    {addr: 0x40, faultOK: true, dtcs: sample.slice(6).map(entry)},
    {addr: 0x22, faultOK: true, dtcs: []},
    {addr: 0x28, faultOK: true, dtcs: []},
    {addr: 0x20, faultOK: true, dtcs: []},
    {addr: 0x2A, faultOK: true, dtcs: []},
    {addr: 0x08, faultOK: false, dtcs: []}
]};
const disk = { readFileSync(f) {
    if (f.endsWith('last_scan.json')) return JSON.stringify(saved);
    if (f.endsWith('ecu_ids.json')) return JSON.stringify(ids);
    throw Error('missing');
}};
const noop = () => {}, watches = {}, buttons = {}, settings = [], load = Module._load;
let impl, render, tab, latest, visibility, own = true, mirrorMode = false, calls = 0, scroll, demo = 'off', modeChanged;
let stub;
const archive = require(path.join(stage, 'blind-history')).create(null);
const real = kit('diag');
class Stub {
    async init() { stub=this; this.available = false; return this; }
    parked() { return false; }
    async physical(addr, service, bytes) {
        if (service===0x22) {
            assert(mirrorMode);
            assert.deepStrictEqual([addr,bytes],[64,[211,71]]);
            calls++;
            return [98,211,71,0,0];
        }
        assert.strictEqual(service, 0x19); return [0x7F, 0x19, 0x22];
    }
}
Module._load = function (name, parent, main) {
    if (name === './kit/mgu') return { run(obj) { impl = obj; } };
    if (name === './blind-history') return {create:()=>archive};
    if (name === './kit/diag') return Object.assign({}, real, {Diag: Stub});
    if (name === 'fs' && parent.filename === path.join(stage, 'app.js')) return disk;
    return load.call(this, name, parent, main);
};
const app = require(path.join(stage, 'app'));
Module._load = load;
const ctx = {
    spec, dataDir: '/virtual', log: {info: noop, warn: console.warn, error: console.error},
    settings: {get: (k) => k === 'demo' ? demo : false, onChange: f=>{modeChanged=f;}},
    signals: {watch: async (name, id, handlers) => { Object.assign(watches, handlers); return {shutdown: noop}; }},
    loop: (key, fps, fn) => { render = fn; return {kick: noop}; },
    onTab: (fn) => { tab = fn; }, onLayout: noop, onScroll: fn=>{scroll=fn;}, hideButton: noop,
    settingsRow: (r) => settings.push(r), theme: kit('themes').theme,
    ui: {isVisible: () => true, onVisible: fn=>{visibility=fn;}, onClick: (name, fn) => { buttons[name] = fn; },
        text: noop, image: async (name, cv) => { latest = cv; }},
    canvas(w, h) {
        const cv = new Recorder(w, h + (own ? 56 : 0)), draw = cv.text.bind(cv);
        cv.own = own;
        cv.extra = own ? 56 : 0;
        cv.labels = [];
        cv.text = (str, x, y, size, color, opt) => {
            const label = opt && opt.literal ? String(str) : t(str);
            const width = draw(str, x, y, size, color, opt);
            const left = x - (opt && opt.align === 'right' ? width : opt && opt.align === 'center' ? width / 2 : 0);
            if (label) cv.labels.push({label, left, right: left + width, y});
            return width;
        };
        return cv;
    }
};
function preview(name) {
    if (!process.env.DTC_PREVIEW) return;
    const c = new Canvas(1600, latest.h);
    play(latest.words(), c);
    c.text('СТЕНД', 1495, 26, 18, '#ffc078', {literal: true});
    fs.writeFileSync(path.join(process.env.DTC_PREVIEW, name + '.png'), c.png());
}
async function page(i, name) {
    if (i !== null) tab(i);
    await render();
    if (name) preview(name);
    const labels = latest.labels;
    const text = labels.map((a) => a.label).join('\n');
    assert(!/\b(?:message|receiver|transmitter|telegram|fault|check control|no answer|unknown|reading|settings|signal|invalid|missing|absent)\b/i.test(text), text);
    if (name !== 'bus') for (const a of labels) {
        assert(a.left >= 0 && a.right <= 1600, JSON.stringify(a));
        const other = labels.find((b) => b !== a && Math.abs(a.y - b.y) < 7 && a.right > b.left && b.right > a.left);
        assert(!other, JSON.stringify([a, other]));
    }
    return text;
}
(async () => {
    assert.strictEqual(getLanguage(), 'ru');
    // Start the foreground UI with the same monitor the headless hook provides.
    ctx.background = impl.background(ctx);
    await impl.start(ctx);
    const list = await page(0, 'errors');
    for (const [code, part] of sample) {
        const addr = code === '80417C' ? 0x40 : 0x60;
        const text = app.explanation(addr, code);
        assert(text.includes(part), code + ' ' + text);
        assert(list.includes(text), text + '\n' + list);
    }
    buttons.BTN_DETAIL(); await new Promise((resolve) => setImmediate(resolve));
    const details = await page(null, 'detail');
    assert(details.includes('не подтверждает поломку двигателя') && details.includes('набор 3') && details.includes('NRC 22'), details);
    await page(0);
    const cc = require(path.join(stage, 'demo')).cc.concat([{id: 910, name: 'Unknown car message'}, {id: 911}]);
    // The panel title is rendered into a cached layer; the outer recorder only sees its blit.
    const gauges = kit('gauges'), panel = gauges.panel;
    let titles = [];
    gauges.panel = function (cv, theme, x, y, w, h, title) {
        titles.push(title);
        return panel.apply(this, arguments);
    };
    try {
        watches.ccList([{cCListElement: {cCIdentifer: 0, cCShortName: 'Заглушка'}}]);
        watches.newCCMessage({cCMessageWithSymbol: {cCSymbol: {}, cCMessage: {cCIdentifier: 42, cCName: 'Данные приборки'}}});
        const eventView = await page(1);
        assert(titles.includes('Последнее сообщение приборки · активность неизвестна'), titles);
        assert(eventView.includes('Данные приборки') && !eventView.includes('Заглушка'), eventView);
        const healthReport = () => settings[0].open().contents().map(b => b.toString()).join('\n');
        assert(healthReport().includes('активность неизвестна') && healthReport().includes('42 · Данные приборки'));
        titles = [];
        watches.ccList([{cCListElement: {cCIdentifer: 33, cCShortName: 'Запись из списка'}}]);
        const listView = await page(1);
        assert(titles.includes('Список приборки · активность неизвестна'), titles);
        assert(listView.includes('Запись из списка') && !listView.includes('Данные приборки'), listView);
        assert(healthReport().includes('33 · Запись из списка'));
        watches.basicList([]);
        assert((await page(1)).includes('Активных предупреждений нет'));
        assert(healthReport().includes('Активные предупреждения — нет'));
    } finally { gauges.panel = panel; }
    watches.basicList(cc.map((m) => ({ccmId: m.id, activeState: 0, requestorDiagAddr: m.ecu})));
    watches.ccList(cc.map((m) => ({cCIdentifier: String(m.id), cCName: m.name, cCColor: m.color})));
    watches.cbsDataServiceList([{cBSIdentifier: 1, cBSServiceName: 'Engine oil', cBSServiceWay: '1200 km', cBSColor: 'GREEN'}]);
    const alerts = await page(1, 'warnings');
    assert(alerts.includes('Проверьте уровень масла') && alerts.includes('Сбой рулевого управления'), alerts);
    await page(2, 'units');
    await page(3, 'bus');
    for (const m of cc.slice(-2)) assert(app.warning(m).includes('на панели приборов'));
    assert(app.warning({id: 44, name: 'Engine malfunction! Check immediately'}).includes('Двигатель. См.'));
    assert(ru.fault('', 'Oil pressure sensor: Short to battery voltage', '').includes('давление масла'));
    assert(ru.fault('', 'Signal missing (wheel speed), receiver DSC', '').includes('скорость вращения колеса'));
    assert(ru.fault('', 'Coolant pump: Circuit open or short to ground', '').includes('обрыв или'));
    assert(ru.fault('', 'Signal not valid (oil level)', '').includes('недостоверные'));
    assert.strictEqual(app.warning({id: 101, name: 'Проверьте давление в шинах'}), '101 · Проверьте давление в шинах');
    assert(app.explanation(0x44, '440021').includes('другого типа блока'));
    assert.strictEqual(app.explanation(0x60, 'FADEAD'), ru.UNKNOWN);
    assert(app.explanation(0x12, '2E1400').includes('охлаждения поршней'));
    assert(!app.explanation(0x44, '80417C').includes('нижнего датчика'));
    const reports = settings.slice(0, 2).map((s) => s.open().contents().map((b) => b.toString()).join('\n'));
    for (const text of reports) {
        for (const [code, part] of sample) assert(text.includes(code) && text.includes(part), text);
        assert(!/Scan|Unit|Message|receiver|transmitter|ACTIVE|UNKNOWN|faults|more lines|km/i.test(text), text);
    }
    assert(reports[0].includes('Моторное масло') && reports[0].includes('1200 км') && reports[0].includes('910 · См.'), reports[0]);
    app.setIds({});
    assert(app.explanation(0x60, 'E114D0').includes('несколько значений'));
    own = false; await page(0); await page(1); await page(2);
    // Synthetic mirror events stay on the bench, outside the installed app.
    mirrorMode=true;
    Object.assign(stub,{available:true,stateSeen:true,ignitionUntil:Infinity});
    await page(5);
    assert((await page(null,'blind-empty')).includes('Срабатываний пока нет'));
    assert.strictEqual(calls,1);
    ctx.signals.hasNative=()=>true;
    const get=ctx.settings.get;
    ctx.settings.get=k=>k==='blindBackground'||get(k);
    ctx.background.backgroundAt=saved.at;
    assert((await page(5)).includes('Ответ в фоне'));
    for(let i=0;i<11;i++){
        const stamp=saved.at + (i+1)*77000;
        if(i===7) archive.gap(); else archive.sample(0,0,stamp-500);
        archive.sample(i%2?0:1,i%2?2+i%3:0,stamp);
    }
    archive.sample(0,0,saved.at+950000);
    const first=await page(5,'blind-hmi');
    assert(first.includes('Уже горел') && first.includes('Включился'));
    buttons.BTN_DETAIL();
    assert(!(await page(null)).includes('Уже горел'));
    own=true;
    const full=await page(5,'blind');
    assert(full.includes('Слева') && full.includes('Справа') && full.includes('Погашен'));
    assert(full.includes('Кодов 0') && full.includes('Активных 0') && full.includes('Нет данных'));
    for (const i of [1,2,0]) {
        latest.targets.find(r=>r.key==='blind-side-'+i).run();
        await page(null);
        const sides=latest.labels.filter(l=>l.y>150 && l.left>950).map(l=>l.label);
        assert.strictEqual(sides.includes('Слева'),i!==2);
        assert.strictEqual(sides.includes('Справа'),i!==1);
    }
    assert(scroll(200));
    visibility('MAIN',false);
    const before=calls;
    await render();
    assert.strictEqual(calls,before);
    mirrorMode=false;
    demo='on';modeChanged();visibility('MAIN',true);
    assert((await page(5)).includes('История скрыта'));
    assert.strictEqual(calls,before);
    assert.strictEqual(archive.rows.length,11);
    console.log('PASS mirror screen, D347 read, empty state, history, paging, scroll, hide and demo');
    console.log('PASS staged RU · 7 photo codes, saved scan, details, 11 warnings, variants, blocks, bus, both QR reports, two layouts');
})().catch((e) => { console.error(e); process.exitCode = 1; });
