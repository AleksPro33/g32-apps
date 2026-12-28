// Exercise the staged app and real settings callbacks without a diagnostic socket.
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const stage = path.resolve(__dirname, '../dist/live_data');
const dataDir = fs.mkdtempSync(path.join(stage, 'auto-scan-'));
const timers = new Set(), warnings = [], answers = [], calls = [];
let now = 100000, visible = true, onVisible, individual = 0, available = false;
const hu = require('../kit/tools/hu-stub').headUnit(stage, {
    fresh:true, dataDir, sets:{demo:'off',trips:false,language:'ru',hunter:true,advanced:true},
    log:{info(){},debug(){},warn:s=>warnings.push(s),error:console.error}
});
const ok = new Map([[0x12,'0F1FE8'],[0x18,'0F21D0']]);
const saved = path.join(dataDir,'units.json');
require(path.join(hu.kitDir,'readonly-diag')).ReadOnlyDiag = class {
    async init(){this.stats={};}
    get available(){return available;}
    cancel(){} wake(){} silent(){return false;}
    async discover() {
        calls.push(now);
        const reply = answers.shift();
        if (reply instanceof Error) throw reply;
        return reply;
    }
    async read(addr,did){if(did===0xf150) individual++;}
    async physical(){return null;}
};
hu.ctx.widget=null;
hu.ui.isVisible = name => visible && name==='MAIN';
hu.ui.onVisible = f => {onVisible=f;};
hu.ui.text = hu.ui.selected = hu.ui.image = () => {};
hu.ctx.signals.hasNative = () => true;
hu.ctx.signals.watch = async () => ({shutdown(){}});
Date.now = () => now;
global.setInterval = () => ({unref(){}});
global.setTimeout = (cb,ms) => {
    const timer={cb,at:now+ms};
    timers.add(timer);
    return timer;
};
global.clearTimeout = t => timers.delete(t);
const flush = () => new Promise(resolve=>setImmediate(resolve));
async function advance(ms) {
    const until=now+ms;
    for (;;) {
        const t=Array.from(timers).sort((a,b)=>a.at-b.at)[0];
        if (!t || t.at>until) break;
        timers.delete(t); now=t.at; t.cb(); await flush();
    }
    now=until;
}
function show(value) { visible=value; onVisible('MAIN',value); }
async function run(){
    assert.strictEqual(hu.settings.get('autoScan'),true);
    hu.start(); await flush();
    await advance(1499); show(false); await advance(2000);
    assert.strictEqual(calls.length,0);
    show(true); hu.settings.set('autoScan',false); await advance(2000);
    assert.strictEqual(calls.length,0);
    hu.settings.set('autoScan',true);
    await advance(15000);
    assert.strictEqual(calls.length,0);
    assert(warnings.includes('auto scan: TASU unavailable'));
    show(false); show(true);
    await advance(6000);
    assert.strictEqual(calls.length,0);
    available=true;
    answers.push(new Error('G32_QUEUE_TIMEOUT'),new Map(),new Error('G32_QUEUE_BUSY'));
    const start=now;
    await advance(20000);
    assert.deepStrictEqual(calls.map(t=>t-start),[500,3500,9500]);
    assert.strictEqual(individual,0);
    assert(!fs.existsSync(saved));
    let finish;
    answers.push(new Promise(resolve=>{finish=resolve;}));
    show(false); show(true); await advance(1500);
    show(false); show(true); finish(ok); await flush();
    assert(!fs.existsSync(saved),'stale reply after hide');
    answers.push(new Error('G32_QUEUE_TIMEOUT'),ok);
    await advance(4499);
    assert.strictEqual(calls.length,5);
    await advance(1);
    assert.strictEqual(calls.length,6);
    assert.strictEqual(JSON.parse(fs.readFileSync(saved,'utf8')).units[0].variant,'D83BX7C0');
    show(false); show(true); await advance(10000);
    assert.strictEqual(calls.length,6);
    hu.settings.set('demo','on'); hu.settings.set('demo','off');
    answers.push(new Error('G32_QUEUE_BUSY'),ok);
    await advance(1500); hu.display.onTab(4); hu.handlers.BTN_ACTION(); await flush();
    await advance(10000);
    assert.strictEqual(calls.length,8,'manual scan must replace delayed retry');
    assert.strictEqual(answers.length,0);
    assert.deepStrictEqual(warnings.filter(s=>!/scan units: Error: G32_QUEUE_(TIMEOUT|BUSY)|auto scan: (no units|TASU unavailable)/.test(s)),[]);
    console.log('auto scan: delay, hide, disable, bounded retries, stale result, DDE recovery, reuse and manual override OK');
}
run().then(()=>process.exit(0),e=>{console.error(e);process.exit(1);});
