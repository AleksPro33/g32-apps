'use strict';
// Run on an offline preview-only build. No SDK, connection or diagnostic outputs.
const fs=require('fs'), os=require('os'), path=require('path'), assert=require('assert');
const stage=path.resolve(__dirname,'../../dist/ambient_config');
const load=name=>require(path.join(stage,'source/javascript',name));
const Programs=load('front-programs'), Presets=load('presets');
for(const file of ['car.js','sim.js'])assert(!fs.existsSync(path.join(stage,'source/javascript/kit',file)),file+' must stay out of Light');
assert.strictEqual(load('lin').sample,undefined);
assert.strictEqual(load('lever-view').demo,undefined);
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'g32-programs-'));
const custom=path.join(dir,'presets.json'), speedFile=path.join(dir,'front-tempos.json');
const emptySlots=()=>assert(Presets.load(custom).every(p=>p.beats.every(b=>!b.length)));
emptySlots();
for(const bad of ["null","{}","["]) {fs.writeFileSync(custom,bad);emptySlots();}
const defaults=Presets.DEFAULTS.map(d=>Presets.clean(null,d));
defaults[0].name='Мой сценарий';
defaults[0].beats[0]=['parkR'];
const saved=JSON.stringify(defaults);
fs.writeFileSync(custom,saved);
fs.writeFileSync(speedFile,'{"wink":88,"boost":250}');
const list=Programs.load(speedFile);
for(const [ms] of Programs.speeds){
    for(let n=0;n<18;n++){
        for(const offset of [0,16*ms-1]){
            const tour=Programs.tourAt(list,ms,n*16*ms+offset);
            assert.strictEqual(tour.preset.id,list[Math.floor(n/3)].id);
            assert.strictEqual(tour.preset.beatMs,ms);
            assert.strictEqual(tour.repeat,n%3+1);
        }
    }
    assert.strictEqual(Programs.tourAt(list,ms,18*16*ms),null);
}
assert.strictEqual(list[1].beatMs,400);
assert.strictEqual(list[5].beatMs,250);
assert.strictEqual(list.length,6);
assert.deepStrictEqual(Programs.speeds.map(v=>v[0]),[500,400,300,250,200]);
for(const p of list){
    assert.strictEqual(p.beats.length,16);
    assert.deepStrictEqual(Presets.clean(p,defaults[0]).beats,p.beats);
    p.beats.forEach((v,i)=>{
        assert.strictEqual(!!Programs.frame(p,i,0).lamp,!!v.length);
        assert.strictEqual(Programs.frame(p,i,150).lamp,'');
    });
}
assert.strictEqual(Programs.save(dir,list),false);
const {headUnit}=require('./hu-stub');
const folder=process.env.G32_PROGRAM_FRAMES;
let now=10000, frame, fixture, speedSample, index=0;
const calls=[];
const hu=headUnit(stage,{fresh:true,dataDir:dir,image:async(n,cv)=>{frame=cv;}});
const d=hu.display, canvas=hu.ctx.canvas;
hu.ctx.canvas=(w,h)=>{const cv=canvas(w,h);cv.own=true;return cv;};
const sync=load('turn-sync').TurnSync.prototype,watch=sync.watch;
sync.watch=function(){this.clock.now=()=>now;return watch.apply(this,arguments);};
const parking=load('lever-speed'), original=parking.watch;
parking.watch=(ctx,log,cb)=>original({signals:{watch:async(i,id,handlers)=>{
    speedSample=handlers.statusCarSpeed2;return {};
}}},log,cb);
load('lights').Lights.prototype._kick=function(){};
load('lights').Lights.prototype.find=async function(){return this.lights;};
load('others').Others.prototype.start=function(){return this;};
load('lamps').Lamps=class extends require('events').EventEmitter{
    constructor(o){super();fixture=this;this.allowed=o.allowed;}
    async play(beats,opts){calls.push({beats,opts});this.running='sequence';this.beat=0;}
    stop(){this.running=null;}
};
const target=key=>d.pageTargets.find(t=>key.startsWith('program-play-')?t.key.startsWith(key+'-'):t.key===key);
const tap=async key=>{assert(target(key),key);await target(key).run();};
const snap=name=>{if(folder)fs.writeFileSync(path.join(folder,name+'.png'),frame.png());};
function checkLayout(){
    d.pageTargets.forEach((a,i)=>{
        assert(a.x>=0&&a.y>=0&&a.x+a.w<=1600&&a.y+a.h<=520,a.key);
        for(const b of d.pageTargets.slice(i+1))assert(!(a.x<b.x+b.w&&a.x+a.w>b.x&&a.y<b.y+b.h&&a.y+a.h>b.y),a.key+' overlaps '+b.key);
    });
}
async function test(){
    hu.settings.values.strobe=true;
    await d.onTab(3);checkLayout();assert(target('program-tour'));
    await tap('seq-custom');checkLayout();snap('editor');
    await tap('seq-ready');checkLayout();snap('offline');
    assert(!target('program-play-signature-400'));
    // Exercise both sides while disconnected. Preview must never call play.
    await tap('program-echo');
    const mirrorFrames=process.env.G32_MIRROR_FRAMES;
    const frameCount=mirrorFrames?128:48;
    for(let i=0;i<frameCount;i++){
        await hu.loopFn();
        if(mirrorFrames)fs.writeFileSync(path.join(mirrorFrames,('000'+i).slice(-3)+'.png'),frame.png());
        const amber=x=>{
            for(let y=119;y<=127;y++){
                const offset=(y*1600+x)*4;
                if(frame.d[offset]>190 && frame.d[offset+2]<160)return true;
            }
            return false;
        };
        const position=i%64;
        assert.strictEqual(amber(598),position>=8&&position<11,'left mirror on viewer right, frame '+i);
        assert.strictEqual(amber(62),position>=40&&position<43,'right mirror on viewer left, frame '+i);
        now+=50;
    }
    assert.strictEqual(calls.length,0);
    await tap('program-signature');
    fixture.kind='fn';await hu.loopFn();
    for(const mode of ['strobe','show','sequence'])assert(fixture.allowed(mode),'unknown speed '+mode);
    assert(!target('program-play-signature-400'));
    speedSample({speedVehicleCentreOfGravity:640});await hu.loopFn();
    assert(!target('program-play-signature-400'));
    speedSample({speedVehicleCentreOfGravity:0});await hu.loopFn();
    assert(target('program-play-signature-400'));checkLayout();
    assert.strictEqual(fixture.allowed('sequence'),null);
    const realNow=Date.now;
    try {
        Date.now=()=>realNow()+5100;
        for(const mode of ['strobe','show','sequence'])assert(fixture.allowed(mode),'expired speed '+mode);
    } finally {Date.now=realNow;}
    for(const k of [1,64,192,65535]){
        speedSample({speedVehicleCentreOfGravity:k});
        assert(fixture.allowed('sequence'),'lost standstill');
    }
    speedSample({speedVehicleCentreOfGravity:0});
    const initial=fs.readFileSync(speedFile,'utf8');
    await tap('program-play-signature-400');
    await tap('program-tour');checkLayout();snap('tour');
    assert(!target('program-play-signature-400'));
    await tap('program-speed-250');
    now+=4000;await hu.loopFn();snap('tour-second');
    now+=8000;await hu.loopFn();snap('tour-next');
    assert(!d.pageTargets.some(t=>t.key.startsWith('program-play-')));
    now+=60000;await hu.loopFn();
    assert(target('program-tour')&&!target('program-tour-stop'));
    speedSample({speedVehicleCentreOfGravity:0});await hu.loopFn();
    await tap('program-play-signature-400');assert.strictEqual(calls.length,0);
    await tap('program-tour');await tap('program-tour-stop');
    await tap('program-tour');await tap('program-wink');
    assert(target('program-play-wink-400'));
    await tap('program-tour');await tap('sub-strobe');await tap('sub-show');
    assert(target('program-tour')&&!target('program-tour-stop'));
    assert.strictEqual(fs.readFileSync(speedFile,'utf8'),initial);
    // Export the exact screen sequence, including the counter and automatic transitions.
    const film=process.env.G32_TOUR_FRAMES;
    if(film){
        await tap('program-tour');
        await tap('program-speed-250');
        for(let i=0;i<18*16*5;i++){
            await hu.loopFn();
            assert(target('program-tour-stop'));
            fs.writeFileSync(path.join(film,('0000'+i).slice(-4)+'.png'),frame.png());
            now+=50;
        }
        await hu.loopFn();
        assert(target('program-tour'));
        assert.strictEqual(fs.readFileSync(speedFile,'utf8'),initial);
    }
    for(const p of list){
        speedSample({speedVehicleCentreOfGravity:0});
        await tap('program-'+p.id);
        for(const [ms] of Programs.speeds){
            await tap('program-speed-'+ms);
            assert.strictEqual(Programs.load(speedFile).find(q=>q.id===p.id).beatMs,ms);
            assert(target('program-play-'+p.id+'-'+ms));
            const first=frame.png();
            now+=150;await hu.loopFn();assert(!first.equals(frame.png()));
            now+=16*ms-150;await hu.loopFn();assert(first.equals(frame.png()));
        }
        await tap('program-speed-400');snap(p.id);
    }
    assert.strictEqual(fs.readFileSync(custom,'utf8'),saved);
    assert.strictEqual(calls.length,0);
    if(folder){
        // Compare the same program in five tempos. Render one complete cycle at each speed.
        await tap('program-signature');
        for(const [ms] of Programs.speeds){
            await tap('program-speed-'+ms);snap('speed-'+ms);
            for(let t=0;t<ms*16;t+=50){
                if(t%2000===0)speedSample({speedVehicleCentreOfGravity:0});
                await hu.loopFn();snap('tick-'+('000'+index++).slice(-3));now+=50;
            }
        }
    }
    speedSample({speedVehicleCentreOfGravity:0});
    await tap('program-boost');await tap('program-speed-250');
    await tap('program-play-boost-250');assert.strictEqual(calls.length,0);
    await tap('program-speed-300');await tap('program-play-boost-300');
    assert.strictEqual(calls.length,0);
    await tap('program-play-boost-300');
    assert.strictEqual(calls.length,1);assert.strictEqual(calls[0].opts.beatMs,300);
    assert.deepStrictEqual(calls[0].beats,list[5].beats);
    assert(!target('program-speed-200')&&!target('seq-custom')&&!target('program-wink'));
    await tap('program-play-boost-300');assert(!fixture.running);
    await tap('seq-custom');assert(target('seq-slot0'));
    assert(d.pageTargets.some(q=>q.key.startsWith('seq-play-')),'saved personal sequence is usable');
    await tap('seq-slot1');
    assert(!d.pageTargets.some(q=>q.key.startsWith('seq-play-')),'empty slot cannot start');
    await tap('seq-slot0');
    assert.strictEqual(fs.readFileSync(custom,'utf8'),saved);
    const tempos=fs.readFileSync(speedFile,'utf8');
    await tap('seq-beat');assert.strictEqual(Presets.load(custom)[0].beatMs,200);
    assert.strictEqual(fs.readFileSync(speedFile,'utf8'),tempos);
    assert.strictEqual(Programs.load(speedFile)[5].beatMs,300);
    assert.strictEqual(Programs.load(speedFile)[2].beatMs,400);
    console.log('PASS 6 programs × 5 speeds, 18-cycle tours, no tour writes, editor isolation, fresh standstill, confirmation, mock play/stop');
}
hu.start();
setTimeout(()=>test().then(()=>process.exit(0),e=>{console.error(e);process.exit(1);}),550);
