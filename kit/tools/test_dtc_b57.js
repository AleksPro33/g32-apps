'use strict';
const assert = require('assert');
const path = require('path');
const Module = require('module');
const ROOT = path.resolve(__dirname, '..', '..');
const APP = path.join(ROOT, 'apps', 'dtc_scanner');
const load = Module._load;
Module._load = function (req, parent, isMain) {
    if (req === './kit/mgu') return { run: () => {} };
    if (req.startsWith('./kit/')) return load.call(this, path.join(ROOT, 'kit', 'runtime', req.slice(6)), parent, isMain);
    return load.call(this, req, parent, isMain);
};

const { DevReport } = require(path.join(APP, 'devreport'));
const app = require(path.join(APP, 'main'));
const RU = require(path.join(APP, 'driver-ru'));
const b57 = require(path.join(ROOT, 'apps', 'live_data', 'b57'));
const profile = require(path.join(APP, 'dme_ids'));
const data = b57.summary([]).filter((row) => row.kind === 'b57');
const scans = (demo, faultOK = true) => ({ at: Date.now(), demo, ecus: [{ addr: 0x12, faultOK, dtcs: [] }] });
const rows = (report) => report.lines().map(JSON.parse);
const head = (report) => rows(report).slice(-1)[0];
const settle = () => new Promise((resolve) => setImmediate(resolve));

(async () => {
    assert.deepStrictEqual(profile.channels, data.map(({key, bytes}) => ({id: key, bytes})));
    const sent = [];
    let response, getLinkCalls = 0;
    const link = {
        cancel() {},
        async read(addr, id) {
            sent.push([addr, id]);
            if (response) return response(id);
            const row = data.find((r) => r.e.id === id);
            return [0x62, id >> 8, id & 255].concat(Array(row ? row.bytes : 1).fill(0));
        },
    };
    const opts = { ids: {'12': '0F1FE8'}, variant: () => 'D83BX7C0', name: () => 'DDE', open: () => true,
        async getLink() { getLinkCalls++; return link; } };
    const report = new DevReport(opts);
    report.start(scans(false));
    await settle();
    assert.deepStrictEqual(sent.map(([, id]) => id), [0xF189].concat(data.map((r) => r.e.id)));
    assert.strictEqual(head(report).complete, true);

    opts.ids['12'] = '0F26E8';
    report.start(scans(false));
    await settle();
    opts.ids['12'] = '0F1FE8';
    opts.variant = () => 'DME8FF_R';
    report.start(scans(false));
    await settle();
    opts.variant = () => 'D83BX7C0';
    report.start(scans(false, false));
    await settle();
    assert.strictEqual(sent.length, 5, 'unknown or unread engine is never queried');
    assert.strictEqual(head(report).complete, false);

    let release;
    response = () => new Promise((resolve) => { release = resolve; });
    report.start(scans(false));
    await settle();
    const calls = getLinkCalls;
    report.start(scans(true));
    release([0x62, 0xF1, 0x89, 1]);
    await settle();
    assert.strictEqual(getLinkCalls, calls);
    assert.strictEqual(head(report).demo, true);
    assert.strictEqual(head(report).complete, false);
    assert(!rows(report).some((r) => r.sw || r.t === 'did'));
    assert(rows(report).filter((r) => r.t === 'unit').every((r) => !r.idx && !r.var && r.name !== 'DDE'));

    report.start(scans(false));
    await settle();
    report.reset(null);
    release([0x62, 0xF1, 0x89, 1]);
    await settle();
    assert.strictEqual(head(report).note, 'no scan yet');

    response = (id) => {
        if (id === 0xF189) return [0x62, 0xF1, 0x89];
        if (id === data[0].e.id) return [0x62, id >> 8, id & 255, 0xFF, 0xFF];
        if (id === data[1].e.id) return [0x7F, 0x22];
        if (id === data[2].e.id) return [0x62, id >> 8, ((id & 255) + 1) & 255, 1, 2, 3, 4];
        return [0x7F, 0x22, 0x22];
    };
    report.start(scans(false));
    await settle();
    assert.strictEqual(head(report).complete, false);
    assert.strictEqual(head(report).invalid, 4);
    assert.strictEqual(head(report).refused, 1);
    assert(!rows(report).some((r) => r.sw || r.ans));

    response = () => { throw new Error('transport failed'); };
    report.start(scans(false));
    await settle();
    assert.strictEqual(head(report).complete, false);
    assert.strictEqual(head(report).done, false);
    assert.strictEqual(head(report).note, 'transport failed');
    response = () => undefined;
    report.start(scans(false));
    await settle();
    assert.strictEqual(head(report).complete, false);
    assert.strictEqual(report.busy, false);
    assert(report.stopped);
    link.available = false;
    const beforeUnavailable = sent.length;
    report.start(scans(false));
    await settle();
    assert.strictEqual(head(report).complete, false);
    assert.strictEqual(sent.length, beforeUnavailable);
    assert.strictEqual(head(report).note, 'diagnostic link unavailable');

    for (const ids of [{ '63': '0F25B0' }, {}]) {
        app.setIds(ids);
        const key = '63:B7F87B';
        const text = RU.fault(key, app.describe(0x63, 'B7F87B'), 'Несовпадение между оперативной памятью и головным устройством');
        assert(text.includes('аудиомодуля RAM') && text.includes('головного устройства') && !text.includes('оперативной памяти'));
    }
    assert(RU.fault('63:B7F87B', 'Malfunction, Personal Profile', '').indexOf('аудиомодул') < 0);
    assert(RU.fault('37:B7F500', 'Microphone: Microphone driver is not calibrated', 'Микрофон: драйвер микрофона не откалиброван').includes('Калибровка микрофона'));
    assert(RU.fault('78:E71449', 'Signal (MSA function status, 0x30B) not valid, sender DME / DDE', 'Недостоверные данные — статус пуска двигателя').includes('Старт-стоп'));
    assert(RU.fault('40:8042C4', 'Ground light output has a short circuit', 'На выходе, короткое замыкание подсветки пространства перед дверями').includes('подсветки зоны у дверей'));
    assert(RU.fault('40:8041A5', 'The approved number of short-circuit cycles ( encodable) has been exceeded by one or several outputs', '').startsWith('На одном или нескольких выходах'));
    app.setIds({'61': '0F2760'});
    const ipsec = app.describe(0x61, '026172');
    assert.strictEqual(RU.fault('61:026172', ipsec, ''), 'Ошибка защищённого соединения IPsec');
    app.setIds({'61': '0F2A70'});
    assert.strictEqual(app.describe(0x61, '026172'), 'TCB: Error in secure ethernet communication');
    app.setIds({});
    assert(/possible texts/.test(app.describe(0x61, '026172')));
    console.log('DTC B57: exact engine profile, report state and observed Russian fault descriptions');
})().catch((err) => { console.error(err); process.exitCode = 1; });
