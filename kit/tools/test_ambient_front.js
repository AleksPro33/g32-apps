'use strict';
// Run after build.py ambient_config --language ru --preview-only.
// Optional G32_FRONT_FRAMES points to an empty folder for offline demo frames.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const stage = path.resolve(__dirname, '../../dist/ambient_config');
const load = name => require(path.join(stage, 'source/javascript', name));
const {Preview, program} = load('strobe-preview');
const opts = {pattern:'police', lights:'all', order:'lbr', burst:'2', every:0, flashMs:'60', seconds:5, rate:'normal'};
const make = changes => Object.assign({},opts,changes);
const preview = new Preview();
const at = ms => preview.frame(ms*3,opts,'fn',true,false);
assert.strictEqual(at(0).side,'left');
assert.strictEqual(at(59).lamp,'high');
assert.strictEqual(at(60).lamp,'');
assert.strictEqual(at(200).side,'left');
assert.strictEqual(at(400).lamp,'');
assert.strictEqual(at(600).side,'both');
assert.strictEqual(at(1200).side,'right');
assert.strictEqual(at(2400).side,'left');
assert.strictEqual(at(5000).lamp,'');
assert(preview.stopped);
assert.strictEqual(preview.frame(15001,make({burst:'3'}),'fn',true,false).side,'left');
const active = p => p.steps.filter(step=>step.lamp);
for (const burst of ['1','2','3','4']) for (const order of ['lr','lbr','lrb']) {
    for (const every of [0,250,333,500,1000]) for (const flashMs of ['50','60','80','100','150']) {
        const o = make({burst,order,every,flashMs});
        const masked = program(o,'fn',true,false), plain = program(o,'fn',false,false);
        assert.strictEqual(active(masked).length, +burst*({lr:2,lbr:4,lrb:6})[order]);
        assert.strictEqual(active(plain).length,+burst);
        assert(active(plain).every(q=>q.side==='both'));
        assert.strictEqual(plain.length, (+burst+1)*Math.max(200,every));
        assert.strictEqual(masked.steps[0].until,+flashMs);
    }
}
const sequence = (o,k,head) => program(make(o),k,false,head).steps.map(q=>q.lamp ? q.side+'-'+q.lamp : '-');
assert.deepStrictEqual(sequence({pattern:'both'},'fn'),['both-high','-','both-fog','-']);
assert.deepStrictEqual(sequence({pattern:'both',lights:'high'},'fn'),['both-high','-']);
assert.deepStrictEqual(sequence({pattern:'alternate'},'fn'),['left-corner','-','right-corner','-']);
assert.deepStrictEqual(sequence({},'flm',true),['left-unit','-','right-unit','-']);
assert.deepStrictEqual(sequence({},'legacy'),['left-high','right-high']);
assert.strictEqual(program(make({rate:'slow'}),'flm',false,true).length,2000);
const realTime = new Preview();
realTime.speed=1;
const quick = make({pattern:'both',flashMs:'50'});
assert.deepStrictEqual([0,125,250,375,500,625,1500].map(t=>realTime.frame(t,quick,'fn').lamp),
    ['high','','fog','','high','fog','']);

const {headUnit} = require('./hu-stub');
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'g32-strobe-'));
let frame, fixture, now = 100000, index = 0;
const hu = headUnit(stage,{fresh:true,dataDir:dir,image:async (n,cv)=>{frame=cv;}});
const d = hu.display, s = hu.settings, folder = process.env.G32_FRONT_FRAMES;
const buildCanvas = hu.ctx.canvas;
hu.ctx.canvas = (w,h) => {const cv=buildCanvas(w,h); cv.own=true; return cv;};
const sync = load('turn-sync').TurnSync.prototype, watch = sync.watch;
sync.watch = function() {this.clock.now=()=>now;return watch.apply(this,arguments);};
load('lights').Lights.prototype._kick = function(){};
load('lights').Lights.prototype.find = async function(){return this.lights;};
load('others').Others.prototype.start = function(){return this;};
// No lamp output methods. Any accidental call to start, learn or show fails the test.
load('lamps').Lamps = class extends require('events').EventEmitter {
    constructor(){super();fixture=this;}
};
const target = k => d.pageTargets.find(t=>t.key===k);
const tap = async key => {assert(target(key),key);await target(key).run();};
const snap = id => {if(folder)fs.writeFileSync(path.join(folder,id+'.png'),frame.png());};
async function film(n) {
    if (!folder) return;
    for (let i=0;i<n;i++) {
        await hu.loopFn();
        snap('tick-'+('000'+index++).slice(-3));
        now+=125;
    }
}
async function test(){
    s.values.strobe=true;
    await d.onTab(3);await tap('sub-strobe');
    assert(!target('strobe-go') && !target('front-park') && !target('front-toggle'));
    Object.assign(fixture,{kind:'fn',patterns:true,mask:true});
    await hu.loopFn();
    const saved=JSON.stringify(s.values);
    snap('series');
    const first=frame.png();
    now+=180;await hu.loopFn();
    assert(!first.equals(frame.png()));
    await tap('front-toggle');await tap('front-car');
    assert(first.equals(frame.png()));
    await film(58);
    await tap('front-speed-1');
    now+=60;await hu.loopFn();
    const dark=frame.png();
    now+=140;await hu.loopFn();
    assert(!dark.equals(frame.png()));
    await tap('front-speed-3');
    await tap('every-500');
    await film(15);
    await tap('every-0');
    for (const lamp of ['park','low','high','fog','turn']) {
        await tap('front-'+lamp);
        snap(lamp);
        const still=frame.png();
        await film(8);
        now+=900;await hu.loopFn();assert(still.equals(frame.png()));
    }
    assert.strictEqual(JSON.stringify(s.values),saved);
    await tap('front-car');
    await tap('pulse-options');snap('presets');
    assert(!target('tune-policeOrder'));
    await tap('pulse-options');
    assert.strictEqual(JSON.stringify(s.values),saved);
    for (const ms of ['150','100','60']){
        await tap('pulse-options');await tap('look-'+ms);
        assert.strictEqual(s.get('strobeFlashMs'),ms);
        assert.strictEqual(s.get('policeBurst'),'2');
        assert.strictEqual(s.get('policeOrder'),'lbr');
    }
    for (const order of ['lrb','lr','lbr']){
        await tap('tune-policeOrder');assert.strictEqual(s.get('policeOrder'),order);
    }
    for(const period of ['1000','500','333','250','0']){
        await tap('every-'+period);assert.strictEqual(s.get('strobeEvery'),period);
    }
    await tap('pat-both');snap('both');await film(20);
    await tap('lights-high');assert.strictEqual(s.get('strobeLights'),'high');
    await tap('lights-all');assert.strictEqual(s.get('strobeLights'),'all');
    await tap('pat-alternate');snap('alternate');await film(20);
    assert(!target('lights-high') && !target('lights-all'));
    for(const ms of ['80','100','150','50','60']){
        await tap('tune-strobeFlashMs');assert.strictEqual(s.get('strobeFlashMs'),ms);
    }
    fixture.mask=false;await tap('pat-police');
    assert(!target('pulse-options') && !target('lights-high'));
    Object.assign(fixture,{kind:'flm',head:true});await hu.loopFn();
    assert(target('lights-high')&&target('strobe-learn')&&target('rate-slow'));
    Object.assign(fixture,{kind:'fn',head:false,mask:true});await hu.loopFn();
    await tap('srate-fast');assert.strictEqual(s.get('showRate'),'fast');
    await tap('srate-normal');assert.strictEqual(s.get('showRate'),'normal');
    await tap('strobe-lever');assert(!target('front-car'));
    await tap('lever-cancel');assert(target('front-car'));
    fixture.running='show';await hu.loopFn();
    assert(!target('front-car') && !target('front-turn'));
    fixture.running=null;await d.onTab(0);assert(!target('front-car'));
    const {Canvas}=load('kit/canvas'), {Recorder,play}=load('kit/record');
    const front=load('front-view');
    for (const side of ['left','right']) {
        const rec=new Recorder(660,275), soft=new Canvas(660,275), replay=new Canvas(660,275);
        for(const cv of [rec,soft]){
            cv.clear('#000000');
            front.car(cv,{lamp:'high',side},78);
        }
        play(rec.words(),replay);
        for(const cv of [soft,replay]){
            const light=x=>cv.d[(142*660+x)*4];
            assert(light(side==='left'?484:176)>225 && light(side==='left'?176:484)<110);
            assert(cv.png().length>35000);
        }
    }
    // Front view: left of the car is right of the screen. Only turn signals
    // have mirror strips. Compare both software and MGU command playback.
    function amber(cv,x,y){
        for(let row=y-3;row<=y+3;row++)for(let col=x-3;col<=x+3;col++){
            const offset=(row*cv.w+col)*4;
            if(cv.d[offset]>200&&cv.d[offset+1]>70&&cv.d[offset+2]<115)return true;
        }
        return false;
    }
    for(const lamp of ['turn','','fog','high','low','park','corner','unit']){
        for(const side of (lamp==='turn'?['left','right','both']:['both'])){
            const rec=new Recorder(660,275), soft=new Canvas(660,275), replay=new Canvas(660,275);
            for(const cv of [rec,soft]){
                cv.clear('#000000');
                front.car(cv,{lamp,side},78);
            }
            play(rec.words(),replay);
            for(const cv of [soft,replay]){
                for(const [sign,key] of [[1,'left'],[-1,'right']]){
                    const on=lamp==='turn'&&(side===key||side==='both');
                    assert.strictEqual(amber(cv,330+sign*268,95),on,'mirror '+key+' '+side+' '+lamp);
                    assert.strictEqual(amber(cv,330+sign*178,126),on,'front '+key+' '+side+' '+lamp);
                }
            }
        }
    }
    for(const key of ['indL','indR','high']){
        const cv=new Canvas(600,415);
        cv.clear('#000000');
        load('exterior').car(cv,12,100,.716,new Set([key]));
        assert.strictEqual(amber(cv,188,297),key==='indL','near mirror');
        assert.strictEqual(amber(cv,210,114),key==='indR','far mirror');
    }
    console.log('PASS front: mirror direction, 300 series configurations, direction, timing, samples, controls, isolation, two renderers');
}
hu.start();
setTimeout(()=>test().then(()=>process.exit(0),e=>{console.error(e);process.exit(1);}),550);
