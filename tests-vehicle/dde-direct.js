'use strict';
const assert = require('assert');
const B = require('../apps/live_data/b57');
const unit = {addr:0x12,index:'0F1FE8',variant:'D83BX7C0',obd:[0x33,0x70],res:{}};
const frame = [0x41,0x70,7,0x1f,0x40,0x12,0xc0,0,0,0,0,2];
const read = bytes => B.direct(0x70,bytes);
const replace = (i,x) => frame.map((v,k)=>k===i?x:v);
assert.strictEqual(read(frame).n,150); // command 250 kPa, actual 150 kPa
assert.strictEqual(read(Buffer.from(frame)).n,150);
assert.strictEqual(read(replace(2,2)).n,150); // no status supported
for (const bytes of [null,[],[0x7f,1,0x31],frame.slice(0,-1),frame.concat(0),replace(0,0x62),
    replace(1,0x33),replace(2,1),replace(2,0x10),replace(2,255),replace(5,-1),
    replace(6,256),replace(11,3),replace(11,0),frame.map((v,i)=>i===5||i===6?255:v)]) {
    assert(read(bytes).why && read(bytes).n===undefined);
}
assert.strictEqual(B.direct(0x5e,[0x41,0x5e,0,100]).n,5);
assert.strictEqual(B.direct(0x5e,[0x41,0x5e,0,0]).n,0);
for(const bytes of [[0x41,0x5e,0],[0x41,0x5e,255,255],[0x41,0x10,0,100],null])
    assert(B.direct(0x5e,bytes).why);
unit.res['OBD 70']={t:1000,direct:read(frame)};
assert.strictEqual(B.reading(unit,0x70,4499).n,150);
assert.strictEqual(B.reading(unit,0x70,4500).n,undefined);
assert.strictEqual(B.reading(unit,0x70,999).n,undefined);
assert.strictEqual(B.reading(unit,0x5e,1000).why,'Нет поддержки');
unit.obd.push(0x5e);
unit.res['OBD 5E']={t:1000,direct:B.direct(0x5e,[0x41,0x5e,0,100])};
assert.strictEqual(B.reading(unit,0x5e,2499).n,5);
assert.strictEqual(B.reading(unit,0x5e,2500).n,undefined);
for(const change of [{demo:true},{index:'0F2678'},{variant:'DME8FF_R'},{silent:true},{addr:0x18},{obd:[]}])
    assert.strictEqual(B.reading(Object.assign({},unit,change),0x70,1050).n,undefined);
console.log('DDE 70/5E: masks, actual vs command, status, units, expiry and profile OK');
