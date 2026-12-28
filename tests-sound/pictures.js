'use strict';
// In-memory test of native image transfer and the fallback. No socket or vehicle.
const assert=require('assert'),path=require('path'),fs=require('fs');
const app=path.resolve(__dirname,'../dist/getproger_eq_config/source/javascript');
const P=require(path.join(app,'pictures')), view=require(path.join(app,'view'));
const {Recorder,play,OP,imageById}=require(path.join(app,'kit/record'));
const {Canvas}=require(path.join(app,'kit/canvas'));
const {RenderClient}=require(path.join(app,'kit/renderd'));
const {Display}=require(path.join(app,'kit/display'));
const {theme}=require(path.join(app,'kit/themes'));
const spec=require(path.join(app,'kit/app-spec.json'));
const S=require(path.join(app,'studio'));
const catalog=require('../mgu-repo.json').components.filter(e=>e.id===spec.id);
assert.strictEqual(catalog.length,1);assert.strictEqual(catalog[0].version,spec.version);
const icon=fs.readFileSync(path.join(__dirname,'../apps/getproger_eq_config/icon.png'));
assert.strictEqual(icon.readUInt32BE(16),140);assert.strictEqual(icon.readUInt32BE(20),140);
const ticks=Object.assign({},S.genres[1].values,S.seats[1].values,S.scenes[3].values);
const gpu=new RenderClient(spec.id,{info(){},warn(){}},{native:true}),sent=[];
gpu._write=b=>{sent.push(b);return true;};
const type=b=>b.readUInt32LE(0);
const ready=Buffer.alloc(44);
ready.writeUInt32LE(0x4d520101,0);ready.writeUInt32LE(12,4);ready.writeUInt32LE(1,8);
ready.writeUInt32LE(3,16);ready.writeUInt32LE(101,20);ready.writeUInt32LE(16,24);
ready.writeUInt32LE(4,28);ready.writeUInt32LE(1920,32);ready.writeUInt32LE(720,36);ready.writeUInt32LE(1,40);
gpu._data(ready);assert(gpu.native&&gpu.touch&&gpu.ready);
const place={x:0,y:0,w:1920,h:720,scale:1.13,ox:91,oy:95,full:true};
gpu.place(place);
const display=Object.create(Display.prototype);
P.quietPress(display);
const pressed=display._press;
P.quietPress(display);assert.strictEqual(display._press,pressed);
for(const key of ['tgt:bmw-0','tgt:bmw-undo-2-1','tgt:hk-0']){
    display._press(key);assert(!display.pressTimer);assert(!display.pressed);
}
display._press('tgt:refresh');assert.strictEqual(display.pressed,'tgt:refresh');
clearInterval(display.pressTimer);display.pressed=null;
Object.assign(display,{gpu,place,spec,screen:spec.screens[0],theme:()=>view.palette(theme()),
    own:()=>true,buttons:()=>[],barH:()=>0,_reach(){},pressedT:0,headMax:0,barOff:0});
assert(P.prepare(display));const wrapped=gpu.frame;assert(P.prepare(display));assert.strictEqual(gpu.frame,wrapped);
function make(tab,photos,bmw){
    const r=new Recorder(1600,520);
    r.chrome={};r.own=true;
    const s={tab, ticks, bmw,history:true,current:{},draft:{},page:0,audioType:'extended',profiles:true,names:[],enabled:true,
             slots:{1:ticks,2:ticks,3:ticks,before:ticks},age:0,photos};
    view.draw(r,theme(),s,{});
    display.pageTargets=r.targets;
    display.app={words:r.words(),w:r.w,h:r.h,atlases:r.atlases,ramps:r.ramps,images:r.images,
        layersUsed:new Set(),tabs:r.chrome.tabs,reaches:false};
    display.tabInfo=r.chrome.tabs;
    return display._compose();
}
function transmit(r,n){
    const raw=new Uint32Array(r.words());
    sent.length=0;assert(gpu.frame(r));
    const uploads=sent.filter(b=>type(b)===10);
    assert.strictEqual(uploads.length,n);
    for(const b of uploads){
        const id=b.readUInt32LE(8), w=b.readUInt32LE(12), h=b.readUInt32LE(16);
        assert(w<=1024&&h<=1024);assert.strictEqual(b.length,20+w*h*4);
        assert.strictEqual(b.readUInt32LE(4),b.length-8);
        assert(b.slice(20).equals(imageById.get(id).data));
        for(let i=23;i<b.length;i+=4)if(b[i]!==255)throw Error('Non-opaque GPU image');
    }
    const last=sent[sent.length-1];assert.strictEqual(type(last),7);
    if(gpu.native)for(let i=2;raw[i]===OP.IMAGE;i+=7){
        assert.strictEqual(last.readUInt32LE(8+i*4),18);
        for(let j=1;j<=4;j++)assert.strictEqual(last.readUInt32LE(8+(i+j)*4),raw[i+j+2]);
        assert.strictEqual(last.readUInt32LE(8+(i+6)*4),raw[i+1]);
    }
    assert.deepStrictEqual(r.words(),raw);
}
let r=make('Studio',true);transmit(r,6);transmit(r,0);
gpu.claim([{x:35,y:139,w:240,h:258}]);assert.strictEqual(type(sent[sent.length-1]),9);
gpu.place(Object.assign({},place,{w:1919}));transmit(r,6);
gpu._reset();transmit(r,6);
const native=make('Studio',true,{id:0,guard:'values'});
assert.strictEqual(native.images.size,2);transmit(native,2);transmit(native,0);
assert.strictEqual(display.pageTargets.filter(q=>q.key.indexOf('bmw-')===0).length,4);
assert.deepStrictEqual(display.tabInfo.tabs,['Сцены','Тембр','Салон','Диагностика']);
transmit(make('Tone',true),0);transmit(make('Cabin',true),1);transmit(make('Health',true),0);
const soft=new Canvas(1600,520);play(r.words(),soft);assert(soft.png().length>100000);
transmit(make('Scene',true),1);transmit(make('Memory',true),0);
transmit(make('Surround',true),1);transmit(make('Settings',true),0);transmit(make('Profiles',true),0);
r=make('Studio',true);gpu.native=false;assert.strictEqual(P.prepare(display),false);
transmit(r,0);assert.strictEqual(sent[sent.length-1].length,8+r.words().byteLength-6*7*4);
r=make('Studio',false,{id:0,guard:'values'});transmit(r,0);assert.strictEqual(r.images.size,0);
assert.strictEqual(display.pageTargets.filter(q=>q.key.startsWith('bmw-')).length,4);
r=make('Studio',false);assert.strictEqual(r.images.size,0);transmit(r,0);
assert.strictEqual(display.pageTargets.filter(q=>q.key.indexOf('scene-')===0).length,6);
console.log('Graphics · native header, touch claim, 11 opaque textures, cache, resize, reconnect, software and legacy fallback passed');
