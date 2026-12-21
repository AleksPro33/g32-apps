'use strict';
// Exercise the service protocol with a synthetic clock, no sockets, timers or vehicle hardware.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const vm = require('vm');
const EventEmitter = require('events');
const restore = require('./restore');
const schema = require('./transfer-schema');
const clone = x => JSON.parse(JSON.stringify(x));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'comfort-restore-'));
const file = path.join(dir, 'data.json');
const req = {op:'restoreG32', id:'aBcD0123456789ef', data:{}};
const empty = restore.emptyProfile();
for (const k of ['ambient','exit','memories']) req.data[k] = clone(empty[k]);
req.data.exit.driver = {SLV:8192, wheel:{HGT:1,LEN:65534}};
req.data.memories.passenger[2] = {LNV:57344};
req.data.ambient.on = true;
req.data.ambient.modes.on = true;
req.data.ambient.zones['dash.line'] = {off:true};
req.data.ambient.modes.rgb['1'] = null;

function simulator() {
    let now = 100000;
    const server = new EventEmitter();
    server.listen = () => {};
    class Uds { constructor() { this.q = []; } }
    class Mover {
        constructor() { this.probing = {}; }
        axes() { return []; }
    }
    const helper = new EventEmitter();
    helper.stdout = new EventEmitter();
    helper.stdin = new EventEmitter();
    const lines = [];
    helper.stdin.write = line => { lines.push(line.trim()); };
    const imports = {fs, path, net:{createServer:() => server}, child_process:{spawn:() => helper},
        './restore':restore, './transfer-schema':require('./transfer-schema'), './ambient':require('./ambient'), './seat':{Mover}, './uds':{Uds}};
    const context = { module:{exports:{}}, require:k => {
        if (!imports[k]) throw Error('unexpected import ' + k);
        return imports[k];
    }, __dirname, Buffer, Date:class extends Date { static now() { return now; } },
        console:{log:() => {}}, setInterval:() => 1, setTimeout:() => 1, clearTimeout:() => {},
        process:{argv:[],env:{COMFORT_DATA:file, COMFORT_CTL:path.join(dir,'ctl'), COMFORT_RESET:path.join(dir,'reset')}} };
    const marker = '    subscribe();\n    setInterval';
    const src = fs.readFileSync(path.join(__dirname, 'comfort.js'), 'utf8');
    assert(src.includes(marker));
    vm.runInNewContext(src.replace(marker, '    module.exports = {request, speed, selectGear, mover, diag, data, status, trackSnapshot, pollSpeed, setLit:value => { lit=value; }};return;\n    setInterval'), context);
    const h = context.module.exports;
    return { h, lines, answer:line => helper.stdout.emit('data', line + '\n'), parked:() => {h.speed('0000'); h.selectGear('P ' + now);}, advance:n => {now += n;},
        send:q => {
            let response;
            h.request({write:line => {response = JSON.parse(line);}}, q);
            return response.restoreG32;
        }};
}

async function test() {
    assert(schema.validData(req.data));
    for (const edit of [
        d => { d.foo = true; }, d => { d.ambient.extra = {}; }, d => { delete d.ambient.modes.rgb['2']; },
        d => { d.ambient.zones.foo = {off:true}; }, d => { d.ambient.zones.dash = {off:false}; },
        d => { d.ambient.rgb = [0,0,256]; }, d => { d.ambient.bright = 4; },
        d => { d.memories.driver.pop(); }, d => { d.exit.driver.SLV = 8191; },
        d => { d.exit.driver.wheel.LEN = 65535; }, d => { d.exit.driver.wheel.HGT = 0; },
        d => { d.exit.passenger = d.exit.driver; }, d => { d.exit.driver = {}; }
    ]) {
        const d = clone(req.data); edit(d); assert.strictEqual(schema.validData(d), false);
    }
    const f = simulator();
    assert.strictEqual(f.h.status().state.seats.g32Restore, 1);
    assert.strictEqual(f.send(req).error, 'parking');
    f.parked(); f.advance(510); assert.strictEqual(f.send(req).error, 'parking');
    f.parked(); f.h.speed('0001'); assert.strictEqual(f.send(req).error, 'parking');
    f.parked();
    for (const prop of ['busy','next','motion','stopUnconfirmed','failed']) {
        f.h.mover[prop] = true; assert.strictEqual(f.send(req).error,'busy'); f.h.mover[prop] = null;
    }
    f.h.pollSpeed();
    assert.deepStrictEqual(f.lines, ['call 0xb519 1 8 1']);
    assert.strictEqual(f.send(req).error, 'busy'); f.answer('ok 0000'); await Promise.resolve();
    f.h.diag.q.push({}); assert.strictEqual(f.send(req).error,'busy'); f.h.diag.q.pop();
    f.h.mover.probing.driver = true; assert.strictEqual(f.send(req).error,'busy'); f.h.mover.probing.driver = false;
    let resolve;
    const reading = f.h.trackSnapshot(new Promise(r => {resolve = r;}));
    assert.strictEqual(f.send(req).error, 'busy'); resolve(); await reading;
    assert.strictEqual(f.send(Object.assign({},req,{extra:1})).error,'invalid');
    fs.writeFileSync(file, '{'); assert.strictEqual(f.send(req).error,'storage');
    assert.strictEqual(fs.readFileSync(file,'utf8'), '{');
    const before = clone(empty); before.pre.driver = {SLV:33000};
    fs.writeFileSync(file, JSON.stringify(before)); assert.strictEqual(f.send(req).error,'occupied');
    fs.writeFileSync(file, JSON.stringify(empty));
    const yes = {id:req.id,ok:true};
    assert.deepStrictEqual(f.send(req), yes);
    const saved = fs.readFileSync(file,'utf8');
    assert.deepStrictEqual(JSON.parse(saved).exit, req.data.exit);
    assert.strictEqual(JSON.parse(saved).settings.easyExit, false);
    assert.deepStrictEqual(clone(f.h.status().state.seats.exitPositions), req.data.exit);
    assert.deepStrictEqual(JSON.parse(saved).ambient, req.data.ambient);
    assert.deepStrictEqual(f.lines, ['call 0xb519 1 8 1']);
    f.h.setLit(true); // passive previously lit output is not an in-flight write
    const inode = fs.statSync(file).ino;
    assert.deepStrictEqual(f.send(req), yes);
    assert.strictEqual(fs.statSync(file).ino, inode);
    const other = clone(req); other.data.ambient.on = false;
    assert.strictEqual(f.send(other).error, 'occupied'); assert.strictEqual(fs.readFileSync(file,'utf8'),saved);
    const restarted = simulator(); restarted.parked(); assert.deepStrictEqual(restarted.send(req),yes);

    fs.unlinkSync(file);
    const blank = clone(empty);
    let checks = 0;
    assert.strictEqual(restore.apply(req, blank, file, () => ++checks === 2 ? 'parking' : null,
        () => assert.fail('no commit')), 'parking'); assert(!fs.existsSync(file));
    const sync = fs.fsyncSync;
    let writes = 0, uncertain = false;
    fs.fsyncSync = fd => { if (++writes === 2) throw Error('directory IO'); return sync(fd); };
    try { assert.strictEqual(restore.apply(req, blank, file, () => null, () => {uncertain = true;}), 'storage'); }
    finally { fs.fsyncSync = sync; }
    assert(uncertain); assert.deepStrictEqual(blank,empty);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file,'utf8')).exit, req.data.exit);
}
test().then(() => console.log('Comfort restore: schema, protocol, parking, concurrency and storage OK'))
    .catch(e => { console.error(e); process.exitCode = 1; })
    .then(() => { fs.readdirSync(dir).forEach(name => fs.unlinkSync(path.join(dir,name))); fs.rmdirSync(dir); });
