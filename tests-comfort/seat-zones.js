'use strict';
// Exercise a staged --language ru --preview-only build. No BMW connection.
// Optional REFERENCE_APP: compare every touch rectangle with a previous build.
// Optional SEAT_PREVIEWS: existing directory for the two contact sheets and screens.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const stage = process.env.TEST_APP || path.resolve(__dirname, '../dist/g32_comfort');
const root = path.join(stage, 'source/javascript');
const {Canvas} = require(root + '/kit/canvas');
const {Recorder, play, imageById} = require(root + '/kit/record');
const view = require(root + '/cockpit-view');
const assets = require(root + '/cockpit-assets');
const render = require(root + '/cockpit-render');
const prev = process.env.REFERENCE_APP && path.resolve(process.env.REFERENCE_APP, 'source/javascript');
const old = prev && require(prev + '/cockpit-view');
const out = process.env.SEAT_PREVIEWS;
const write = (name,cv) => fs.writeFileSync(path.join(out,name+'.png'),cv.png());
const order = [5,3,2,7,0,1,4,6];
const keys = ['headrest','shoulder','backrest','bolsters','position','height','tilt','length'];
const labels = ['Подголовник','Верх спинки','Спинка','Боковины','Вперёд / назад','Высота','Наклон подушки','Длина подушки'];
const axes = require(root + '/drive-control').AXES;
assert.deepStrictEqual(order.map(i=>axes[i]), ['KHV','LKV','LNV','LBV','SLV','SHV','SNV','STV']);
const sample = {headrest:[93,50], shoulder:[96,131], backrest:[103,229], bolsters:[68,241],
    position:[171,378], height:[117,228], tilt:[188,318], length:[221,331]};
function seat(side,key) {
    let image;
    assets.drawSeat34({image(id){image=imageById.get(id);}},side,key);
    assert.strictEqual(image.ver,1);
    return image.data;
}
assets.prewarm();
const neutral = seat(0,'');
for (const key of keys) {
    const a=seat(0,key), b=seat(1,key);
    const [x,y]=sample[key], j=4*(300*y+x);
    assert(a[j+2]>neutral[j+2]+20,key);
    for(let i=0;i<300*414;i++) {
        const flip=i+299-2*(i%300);
        if(a.readUInt32LE(4*i)!==b.readUInt32LE(4*flip))assert.fail(key+' not mirrored');
    }
}
const uploads = [];
const gpu = {native:true, sent:{image:new Map()}, _write(packet){
    assert.strictEqual(packet.readUInt32LE(0),10);
    assert.strictEqual(packet.length,20+4*packet.readUInt32LE(12)*packet.readUInt32LE(16));
    uploads.push(packet.readUInt32LE(8));
}};
let frames=0;
for (const side of [0,1]) {
    const grid=out && new Canvas(1728,956).clear('#02040a');
    order.forEach((zone,i)=>{
        for (const native of [true,false]) for (const direction of [0,-1,1,null]) {
            const enabled=direction!==null;
            const snap={manual:{index:side,zone,enabled,direction:direction||0}};
            const r=new Recorder(1600,520);
            if(native)r.chrome={};
            const hits=view.render(r,1,snap,{}).hits;
            if(old) {
                const before = new (require(prev+'/kit/record').Recorder)(1600,520);
                if(native)before.chrome={};
                assert.deepStrictEqual(hits,old.render(before,1,snap,{}).hits);
            }
            assert.deepStrictEqual(hits.filter(h=>/^axis-/.test(h.id)).map(h=>h.id),order.map(k=>'axis-'+k));
            const controls = hits.filter(h=>/^(hold|locked)-/.test(h.id));
            assert.deepStrictEqual(controls.map(h=>h.id),enabled?['hold-minus','hold-plus']:['locked-minus','locked-plus']);
            const id=9200+side*16+i+1;
            assert(r.images.has(id));
            if(native) {
                const original=r.words().slice();
                const frame=render.wire(gpu,r);
                assert.strictEqual(frame.images.size,0);
                assert.deepStrictEqual(r.words(),original);
                assert(gpu.sent.image.has(id));
            } else if(out && direction===(side?1:0)) {
                const cv=play(r.words(),new Canvas(1600,520));
                if(i===(side?3:1))write(side?'passenger-hold':'driver',cv);
                const x=(i%4)*432,y=Math.floor(i/4)*478;
                for(let row=0;row<440;row++){
                    const start=((row+49)*1600+514)*4;
                    grid.d.set(cv.d.subarray(start,start+432*4),((row+y)*grid.w+x)*4);
                }
                grid.text(labels[i],x+216,y+463,20,'#ccdef6',{align:'center',literal:true});
            }
            frames++;
        }
    });
    if(out)write(side?'zones-passenger':'zones-driver',grid);
}
assert.strictEqual(uploads.length,32); // 16 seats + 16 icons, once each
assert.strictEqual(new Set(uploads).size,32);
console.log(frames+' frames, 8 mirrored zones, 32 native uploads, '+(old?'all touch targets match reference':'touch targets OK'));
