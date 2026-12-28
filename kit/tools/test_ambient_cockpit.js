'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const repoDir = path.resolve(__dirname, '../..');
const stage = path.join(repoDir, 'dist/ambient_config');

const { headUnit } = require(path.join(repoDir, 'kit/tools/hu-stub'));
const load = name => require(path.join(stage, 'source/javascript', name));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'g32-light-v3-'));
let frame = null, fixture = null, now = 100000;
const hu = headUnit(stage, { fresh: true, dataDir: dir, image: async (n, cv) => { frame = cv; } });
const d = hu.display, s = hu.settings;
// Feed the existing Vehicle subscription in the offline display stub.
let dayNight;
const watchSignal=hu.ctx.signals.watch;
hu.ctx.signals.watch=async (iface,instance,handlers,log,opts)=>{
    if (iface==='de.bmw.infotainment.vehicle.Vehicle' && handlers.statusDayNightChangeOver)
        dayNight=handlers.statusDayNightChangeOver;
    return watchSignal(iface,instance,handlers,log,opts);
};
const buildCanvas = hu.ctx.canvas;
hu.ctx.canvas = (w, h) => {
    const cv = buildCanvas(w, h);
    cv.own = true;
    return cv;
};

const sync = load('turn-sync').TurnSync.prototype, watch = sync.watch;
sync.watch = function () { this.clock.now = () => now; return watch.apply(this, arguments); };
load('lights').Lights.prototype._kick = function () {};
load('lights').Lights.prototype.find = async function () {
    this.lights = [
        { bus: 0, addr: 1, name: 'Dash top', part: 'upper' },
        { bus: 0, addr: 2, name: 'Driver front door top', part: 'upper' },
        { bus: 0, addr: 3, name: 'Passenger front door top', part: 'upper' },
        { bus: 0, addr: 4, name: 'Driver rear door top', part: 'upper' },
        { bus: 0, addr: 5, name: 'Passenger rear door top', part: 'upper' },
        { bus: 1, addr: 1, name: 'Footwell driver front', part: 'lower' },
        { bus: 1, addr: 2, name: 'Footwell passenger front', part: 'lower' },
        { bus: 1, addr: 3, name: 'Footwell driver rear', part: 'lower' },
        { bus: 1, addr: 4, name: 'Footwell passenger rear', part: 'lower' }
    ];
    this.state = 'ours';
    this.writes = 148;
    return this.lights;
};
load('others').Others.prototype.start = function () { return this; };
load('lamps').Lamps = class extends require('events').EventEmitter {
    constructor(o) { super(); fixture = this; this.allowed=o.allowed; } stop(){this.running=null;} async find(){} async findHeads(){}
};

const assert = require('assert');
const C = load('control').Control.prototype, oldStart=C.start;
let ctrl;
C.start=function(){ctrl=this;return oldStart.apply(this,arguments)};
const key=k=>d.pageTargets.find(t=>t.key===k);
const list=()=>d.pageTargets.map(t=>t.key);
const press=async k=>{const t=key(k);assert(t,k+' missing '+list());await t.run();await hu.loopFn()};
const tab=async i=>{await d.onTab(i);await hu.loopFn()};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function touch(x,y){
  const was=d.own,place=d.place,bar=d.barH;
  d.own=()=>true;d.place={scale:1,ox:0,oy:0,x:0,w:1600,h:520,full:true};d.barH=()=>0;
  try {d._touch(1,x,y);const taken=d.touchTaken;d._touch(3,x,y);await wait(30);await hu.loopFn();return taken;}
  finally {d.own=was;d.place=place;d.barH=bar;}
}

let speedSample;
const parking=load('lever-speed'), watchSpeed=parking.watch;
parking.watch=(ctx,log,cb)=>watchSpeed({signals:{watch:async(i,id,handlers)=>{
    speedSample=handlers.statusCarSpeed2; return {};
}}},log,cb);
async function checkNight(){
    const seat=()=>frame.d[(329*frame.w+477)*4];
    const day=seat(), look=ctrl.look();
    assert(day>120 && !ctrl.isNight(),'day until first valid signal');
    dayNight({dayNightChangeOver:'NACHT'});
    await hu.loopFn();
    const night=seat();
    assert(night<day*.4 && ctrl.isNight() && ctrl.lights._dim===.5,'automatic night on static screen');
    for (const sample of [0,3,'SIGNAL_UNGUELTIG','KEINE_AENDERUNG',null]) {
        dayNight(sample); await hu.loopFn();
        assert.strictEqual(seat(),night,'ignore invalid / unchanged signal');
    }
    dayNight(1); await hu.loopFn(); assert.strictEqual(seat(),day);
    s.set('nightDim',false); await hu.loopFn();
    dayNight(2); await hu.loopFn();
    assert.strictEqual(seat(),night,'preview independent of nightDim');
    assert.strictEqual(ctrl.lights._dim,1);
    assert.deepStrictEqual(ctrl.look(),look);
    await tab(1); assert(seat()<90,'colour');
    await press('sub-effects'); assert(seat()<90,'effects');
    await tab(2); assert(seat()<90,'modes');
    await press('sub-signals'); assert(seat()<90,'signals');
    await press('sub-night'); assert(seat()<90,'night settings');
    await press('night-dim'); assert(seat()<90 && ctrl.lights._dim===.5);
    dayNight({dayNightChangeOver:'TAG'}); await hu.loopFn();
    assert(seat()>120 && ctrl.lights._dim===1,'day returns on open screen');
    await press('sub-modes'); await tab(1); await press('sub-colour'); await tab(0);
    assert.strictEqual(seat(),day);
    console.log('PASS automatic cabin night / day on all six views');
}
async function run(){
    await tab(0);
    await checkNight();
    await press('home-service');
    const before = ctrl.look();
    await touch(1100,196);
    assert.deepStrictEqual(ctrl.look(),before);
    assert(!ctrl.on());
    await press('srv-strobe');
    assert(s.get('strobe') && !s.get('stealth'));
    await press('service-back');
    await tab(1);
    for(const id of list().filter(k=>k.indexOf('pal-')===0)){
        const a=key(id);
        await press(id);
        const expected=ctrl.look().upper.rgb;
        for(const x of [a.x+3,a.x+a.w/2,a.x+a.w-3]){
            await press(id==='pal-alpina'?'pal-emerald':'pal-alpina');
            await touch(x,a.y+a.h/2);
            assert.deepStrictEqual(ctrl.look().upper.rgb,expected,id+' '+x);
        }
    }
    await touch(1158,203);
    assert.deepStrictEqual(ctrl.look().upper.rgb,[0,212,148]);
    await press('view-toggle');
    assert(key('reset'));
    assert(d.onTouch(1,210,210));
    d.onTouch(2,285,240);
    d.onTouch(3,350,240);
    await press('reset');
    await press('view-toggle');
    assert(!key('reset'));
    await press('pal-alpina');
    await tab(0);
    await press('home-fav-empty-5');
    assert(ctrl.favs()[5] && !ctrl.favs()[0]);
    for(const name of ['emerald','champ','amber','ruby','ice']){
        await tab(1); await press('pal-'+name); await tab(0); await press('home-fav-save');
    }
    const first=ctrl.favs();
    assert.strictEqual(first.filter(Boolean).length,6);
    await press('home-fav-save');
    assert.deepStrictEqual(ctrl.favs(),first);
    await press('fav-card-2'); await press('fav-replace'); await press('fav-cancel');
    assert.deepStrictEqual(ctrl.favs(),first);
    await press('fav-replace'); await press('fav-confirm');
    assert.deepStrictEqual(ctrl.favs()[2],ctrl.look());
    await press('fav-delete'); await press('fav-confirm');
    first[2]=null;
    assert.deepStrictEqual(ctrl.favs(),first);
    await press('fav-back');
    assert(key('home-fav-empty-2'));
    await tab(1); await press('save');
    assert.deepStrictEqual(ctrl.favs()[2],ctrl.look());
    await press('save'); await press('fav-back');
    await press('home-fav-manage'); await press('fav-card-2');
    await press('fav-delete'); await press('fav-confirm'); await press('fav-back');
    await tab(1); await press('sub-effects'); await press('k-rainbow');
    const pic=frame.png(); await wait(420); await hu.loopFn();
    assert(!pic.equals(frame.png()),'animated preview');
    await press('sp-3'); await press('fx-apply');
    assert.strictEqual(ctrl.look().kind,'rainbow');
    await press('fx-alerts'); await press('fx-back');
    ctrl.ambient._mode='comfort'; ctrl.mode('comfort'); s.set('follow',true);
    await tab(2); await press('mode-sport'); await press('mode-preset');
    const stale=key('mode-apply'), old=s.get('mode_comfort');
    await press('sub-night');
    await press('foot-white'); assert.strictEqual(s.get('footwellDoor'),false);
    await press('foot-white'); assert.strictEqual(s.get('footwellDoor'),true);
    await press('sub-modes');
    assert(!key('mode-apply'));
    await stale.run();
    assert.deepStrictEqual(s.get('mode_comfort'),old);
    await press('mode-sport'); await press('mode-preset'); await press('mode-apply');
    assert.deepStrictEqual(s.get('mode_sport'),load('modes').preset('sport'));
    assert.deepStrictEqual(s.get('mode_comfort'),old);
    await press('mode-comfort'); await press('mode-preset'); await press('mode-apply');
    assert.strictEqual(ctrl.target().why,'mode');
    s.set('turnGlow',true); s.set('turnRgb',[255,157,46]);
    await press('sub-signals');
    const periodBefore=s.get('turnPeriod');
    await press('turn-right');await press('turn-rhythm');
    assert.strictEqual(ctrl.sync.reader.open,false);
    assert(!ctrl.sync.rhythm && !ctrl._turn);
    await press('rhythm-probe');assert(key('probe-back'));
    await press('probe-back');assert(key('rhythm-back'));
    await press('rhythm-back');assert(key('turn-save'));
    await press('turn-slower');await press('turn-earlier');await press('turn-cancel');
    assert.strictEqual(s.get('turnPeriod'),periodBefore);
    await tab(2);await press('turn-slower');await press('turn-earlier');
    await press('turn-save');
    assert.strictEqual(s.get('turnPeriod'),643);assert.strictEqual(s.get('turnShift'),-25);
    await tab(2);await press('turn-auto');await press('turn-later');
    await touch(990,229); await press('turn-save');
    assert.strictEqual(s.get('turnPeriod'),0);assert.strictEqual(s.get('turnShift'),0);
    assert.strictEqual(s.get('turnGlow'),false);
    assert.deepStrictEqual(s.get('turnRgb'),[255,157,46]);
    s.set('turnGlow',true); ctrl.turn('left');
    await tab(0); await press('home-service'); await press('srv-stop');
    assert.strictEqual(ctrl.target().look,null);
    assert(!ctrl.lights.scene && !s.get('strobe'));
    ctrl.mode('sport'); assert.strictEqual(ctrl.target().why,'factory');
    const saved=new s.constructor(hu.spec.settings);
    for(const k of ['favs','mode_comfort','mode_sport','factoryOnly','footwellDoor']){
        assert.deepStrictEqual(saved.get(k),s.get(k),k);
    }
    await tab(0); await press('home-original'); assert(!ctrl.factoryOnly());
    await tab(3); await press('front-enable');
    assert(s.get('strobe') && !s.get('stealth'));
    Object.assign(fixture,{kind:'fn',patterns:true,mask:true});
    await press('sub-strobe');
    assert(!key('strobe-go'));
    speedSample({speedVehicleCentreOfGravity:640}); await hu.loopFn();
    assert(!key('strobe-go') && !key('show-go'));
    await press('sub-stealth'); assert(!key('stealth-permit'));
    speedSample({speedVehicleCentreOfGravity:0}); await tab(3);
    await press('stealth-permit'); assert(s.get('stealth'));
    await press('stealth-permit'); assert(!s.get('stealth') && s.get('strobe'));
    await press('sub-strobe'); assert(key('strobe-go') && key('show-go'));
    speedSample({speedVehicleCentreOfGravity:65535}); await tab(3);
    assert(!key('strobe-go') && !key('show-go'));
    await tab(0);
    fixture.restoreWarning='Возврат управления не подтверждён';
    fixture.emit('change'); await hu.loopFn();
    assert(!s.get('strobe') && key('restore-ack'));
    await tab(3); assert(key('restore-ack') && !key('front-enable'));
    await press('restore-ack'); assert(key('home-service') && !s.get('strobe'));
    let allowed=true,calls=0,stopped=false;
    const link=new (load('light-diag').LightDiag)({call:async p=>p.callMethod()},console);
    link.p={callMethod(){calls++; allowed=false; return 'BUSY';}};
    try{await link.send(1,1,[],{current:()=>allowed,maxRetries:1,retryBaseMs:1});}
    catch(e){stopped=/cancelled/.test(e.message);}
    assert(stopped && calls===1 && link.busy===1,'retry after cancellation');
    console.log('test_ambient_cockpit: all scenarios pass');
}
hu.start();
setTimeout(()=>run().then(()=>process.exit(0),e=>{console.error(e);process.exit(1)}),650);
