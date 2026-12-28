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
    replace(6,256),replace(11,3),replace(11,0),frame.map((v,i)=>i===5||i===6?255:v),
    frame.map((v,i)=>i===5||i===6?0:v)]) {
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
const ambient = bytes => B.direct(0x33,bytes);
const noBaro=Object.assign({},unit,{obd:[112],res:{}});
assert.strictEqual(B.relativeBoost(noBaro,1000).why,'Атм. · Нет поддержки');
for(const bad of [null,[],[65,51],[65,51,0],[65,51,255],[65,51,99,0],[65,51,1.5],[65,52,99],[127,1,49]])
    assert(ambient(bad).why);
assert.strictEqual(B.relativeBoost(unit,1400).why,'Атм. · Ожидание');
unit.res['OBD 33']={t:1000,direct:ambient([65,51,99])};
assert.strictEqual(B.relativeBoost(unit,1400).n,51);
assert.strictEqual(B.relativeBoost(unit,4500).n,undefined);
assert.strictEqual(B.relativeBoost(Object.assign({},unit,{obd:[112]}),1400).n,undefined);
assert.strictEqual(B.relativeBoost(Object.assign({},unit,{obd:[51]}),1400).n,undefined);
// Real DDE 70 and 33 replies, 28 Dec 2026. Preserve precision until the UI.
for(const [hex,kPa] of [['0ce3',4.09375],['0ce6',4.1875],['0ce9',4.28125]]){
    const direct=read(Buffer.from('4170020000'+hex+'0000000000','hex'));
    unit.res['OBD 70']={t:10000,direct};
    assert.strictEqual(B.relativeBoost(unit,10999).n,kPa);
    assert.strictEqual(B.relativeBoost(unit,11000).why,'Атм. · Устарело');
    assert.strictEqual(B.reading(unit,112,10999).n,kPa+99);
}
unit.res['OBD 33']={t:11001,direct:ambient([65,51,97])};
assert.strictEqual(B.relativeBoost(unit,11000).n,undefined);
assert.strictEqual(B.relativeBoost(unit,11001).n,6.28125);
unit.res['OBD 33']={t:11002,direct:ambient([65,51,104])};
assert.strictEqual(B.relativeBoost(unit,11002).n,-0.71875);
unit.res['OBD 33']={t:11003,direct:ambient(null)};
assert.strictEqual(B.relativeBoost(unit,11003).n,undefined);
// D83BX7C0, 28 Dec 2026. A valid 4456 is independent of support for OBD 5E.
const car={addr:0x12,index:'0F1FE8',variant:'D83BX7C0',obd:[],b57:{}};
const fuel=hex=>car.b57['4456']=B.sample(B.fuelRow,hex && Buffer.from(hex,'hex'),1000);
assert(B.fuelRate(car,1000).why);
assert.strictEqual(B.fuelRow.e.sid,0x22);
assert(!B.summary([]).some(r=>r.key==='4456'));
const valid=fuel('624456000d');
assert.strictEqual(B.fuelRate(car,4499).n,0.65);
assert(!B.due(valid,1999,1000) && B.due(valid,2000,1000));
for(const t of [999,4500]) assert.strictEqual(B.fuelRate(car,t).n,undefined);
for(const change of [{demo:true},{index:'0F2678'},{variant:'DME8FF_R'},{silent:true},{addr:0x18}])
    assert.strictEqual(B.fuelRate(Object.assign({},car,change),1000).n,undefined);
fuel('6244560000');
assert.strictEqual(B.fuelRate(car,1000).n,0);
for(const hex of ['62482d8000','624456ff','624456ffff','624456000d00','414456000d','7f2231',null]) {
    fuel(hex);
    assert(B.fuelRate(car,1000).why && B.fuelRate(car,1000).n===undefined);
}
assert(!B.due(fuel('7f2231'),99999,1000));
console.log('DDE 4456 and OBD 70/33/5E: recorded frames, pressure difference, masks, command, status, expiry and profile OK');
