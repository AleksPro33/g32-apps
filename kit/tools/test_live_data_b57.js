'use strict';
// Exercise the actual built page with a simulated F150 scan and read-only link.
const assert = require('assert'), path = require('path'), fs = require('fs');
const stage = path.resolve(__dirname, '../../dist/live_data');
const load = name => require(path.join(stage, 'source/javascript', name));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const dataDir = fs.mkdtempSync(path.join(stage, 'b57-test-'));
const mock = require('./hu-stub').headUnit(stage, {
    dataDir, log: { info(){}, warn:console.warn, error:console.error, debug(){} }
});
Object.assign(mock.settings.values, {trips:false, demo:'off', autoScan:false, language:'ru'});
const warnings = [];
mock.log.warn = s => warnings.push(String(s));
let frame, index = '0F1FE8', requested = [], visible = true;
const frames = { 0x44BE:[1,78], 0x44BD:[1,57], 0x44BF:[0,6,75,84], 0x44EF:[21,103] };
const values = { 0:[8,27,0,1], 32:[0,0,0,1], 64:[64,0,0,0], 5:[115],
    12:[10,254], 13:[0], 15:[47], 16:[7,57], 66:[52,8] };
load('kit/readonly-diag').ReadOnlyDiag = class {
    async init() { this.stats = {}; }
    wake() {} cancel() {} silent() { return false; }
    async discover() { return new Map([[0x12,index]]); }
    async read(addr,did) {
        requested.push(did);
        assert.strictEqual(addr,0x12);
        assert(frames[did]);
        return [0x62,did>>8,did&255].concat(frames[did]);
    }
    async physical(addr,sid,args) {
        const pid = args[0];
        assert.strictEqual(addr,0x12);
        assert.strictEqual(sid,1);
        assert(values[pid]);
        return [0x41,pid].concat(values[pid]);
    }
};
mock.ctx.widget = null;
mock.ui.isVisible = () => visible;
mock.ui.text = () => {};
mock.ui.selected = () => {};
mock.ui.image = async (name,cv) => { frame = cv; };
mock.ctx.signals.hasNative = () => true;
mock.ctx.signals.watch = async (iface,inst,h) => {
    if (h.statusEngineTemperature) h.statusEngineTemperature({temperatureEngineOilDrive:124,temperatureEngineDrive:123});
    if (h.statusInjectionVolume) h.statusInjectionVolume({oilTemperature:95});
    return {iface,available:true};
};
let rendered;
const pages = load('pages'), render = pages.listPanel;
pages.listPanel = (cv,t,g,fit,o) => { rendered = o; return render(cv,t,g,fit,o); };
async function check() {
    mock.start();
    await wait(50);
    mock.display.onTab(2);
    mock.handlers.BTN_ACTION();
    mock.display.onTab(2);
    await wait(550);
    await mock.loopFn();
    assert(rendered && rendered.title.includes('B57'), JSON.stringify(rendered));
    assert.deepStrictEqual(requested.slice().sort(),Object.keys(frames).map(Number).sort());
    const row = s => rendered.rows.find(r => (r.name || '').includes(s)).text;
    assert.strictEqual(row('Масло двигателя'),'76 °C');
    assert(rendered.rows.some(r => r.source === 'BMW CDS' && r.text === '76 °C'));
    assert(rendered.rows.some(r => r.source === 'OBD 42' && r.text === '13.32 V'));
    assert(!rendered.rows.some(r => /CDS2/.test(r.name) || r.text === '47 °C'));
    assert(rendered.rows.some(r => /Запас хода/.test(r.name)));
    assert.strictEqual(row('Сажа'),'5.10 g');
    assert.strictEqual(row('Зола'),'4.78 g');
    assert.strictEqual(row('После регенерации'),'412.5 km');
    assert.strictEqual(row('перед DPF'),'121.4 °C');
    assert(rendered.rows.some(r => r.text === '13.32 V'));
    if (process.env.G32_PREVIEW) {
        const cv = new (load('kit/canvas').Canvas)(1600,520);
        load('kit/record').play(frame.words(),cv);
        cv.text('СТЕНД',1500,28,18,'#ffb060',{literal:true});
        fs.writeFileSync(path.join(process.env.G32_PREVIEW,'engine-b57.png'),cv.png());
    }
    index = '0F2678';
    mock.handlers.BTN_ACTION();
    await wait(200);
    await mock.loopFn();
    assert(!rendered.title.includes('B57'));
    assert(!rendered.rows.some(r => r.name === 'Сажа'));
    assert.strictEqual(requested.length,4);
    visible = false;
    assert.deepStrictEqual(warnings, []);
    console.log('B57 engine page: live signals, DDE + OBD, unknown profile fallback OK');
}
check().then(() => process.exit(0),e => { console.error(e); process.exit(1); });
