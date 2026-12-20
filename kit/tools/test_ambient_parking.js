'use strict';
const assert = require('assert');
const {Control, DEFAULT_LOOK} = require('../../apps/ambient_config/control');
const {Parking} = require('../../apps/ambient_config/parking');
const manifest = require('../../apps/ambient_config/app.json');
let count = 0, clock = 0;
function eq(value, want) { assert.deepStrictEqual(value, want); count++; }
const log = { info() {}, warn() {} };
const profile = rgb => Object.assign({}, DEFAULT_LOOK, { upper: {rgb, bright: 95} });
const data = {on:true, follow:true, sportPulse:true, mode_comfort:profile([0,0,255]),
    mode_sport:profile([255,0,0]), mode_eco:'original', look:Object.assign({},DEFAULT_LOOK,{kind:'wave'})};
const settings = {get:k=>data[k], set:(k,v)=>{data[k]=v;}};
let writes = 0;
const lights = {show(x){ this.scene=x; writes++; }, carColour(){this.scene=null;writes++;}};
const c = new Control({settings, lights, log});
c.parking.now = () => clock;
const send = raw => c.parking.speed({speedVehicleCentreOfGravity:raw});
let handlers, service;
c.parking.watch({watch(iface,id,fields,l,opts){
    eq(iface,'de.bmw.infrastructure.VehicleInformation');
    eq(id,'1'); eq(opts.pollMs,2000);
    for(const key of Object.keys(fields)) eq(manifest.signals[iface][key],'rs');
    handlers=fields;service=opts.onService;
    return Promise.resolve({});
}},log,()=>!c._away);
const stage = x => handlers.statusGearboxDrive({statusActualStageDrive:x});
const gear = x => handlers.DataPowerTrain2({statusGearSelectionDrive:x});
const why = reason => eq(c.target().why,reason);
c.mode('comfort');
const before = JSON.stringify(data);
send(0); why('mode');
for (const other of [2,3,4,'R','N','D',null,undefined,'NP']) {stage(other); why('mode');}
stage('P'); why('cabin'); eq(lights.scene.kind,'solid'); eq(data.look.kind,'wave');
eq(JSON.stringify(data),before);
const n=writes;
stage(1); gear(3); send(0); c.mode('sport'); gear('_1'); stage('D'); send(0);
eq(writes,n); why('cabin');
const green={rgb:[0,255,0],bright:75};
c.setLook({upper:green}); eq(lights.scene.upper,green); eq(lights.scene.lower,DEFAULT_LOOK.lower);
eq(data.mode_sport.upper.rgb,[255,0,0]);
clock+=10000;
for (const raw of [null,undefined,NaN,65535,-1,25600,0.5,'1',Infinity]) {send(raw); why('cabin');}
send(1); why('mode'); eq(lights.scene,data.mode_sport);
const atStart=writes;
send(64); send(0); stage(4); send(0); eq(writes,atStart); why('mode');
gear('P'); why('mode'); // fresh conflicting D
stage(1); why('cabin'); eq(lights.scene.upper,green);
stage('R'); send(0); why('cabin'); send(64); why('mode');
send(0); why('mode'); // old P cannot be reused
gear(4); why('mode'); gear(3); why('cabin');
c.mode('eco'); why('cabin'); send(64); why('mode'); eq(lights.scene,null);
stage('P'); clock+=5000; send(0); why('mode');
clock+=5000; stage('P'); why('mode'); send(65535); stage(1); why('mode');
service('offline'); send(0); why('mode');
gear('P'); why('cabin');
c.carColour(); why('car'); eq(lights.scene,null);
c.setLook({lower:green}); why('cabin'); eq(lights.scene.lower,green);
data.follow=false; c.apply(); why('own'); eq(lights.scene.kind,'wave');
send(1); why('own'); send(0); gear(3); why('own');
data.follow=true; c.apply(); why('cabin'); eq(lights.scene.kind,'solid');
c.signals=()=>{};
c.away(true); stage(1); c.mode('sport'); why('away'); eq(lights.scene,null);
c.away(false); why('mode'); send(0); why('mode');
stage('P'); why('cabin'); c.mode('adaptive'); send(2); why('own');
eq(lights.scene.kind,'wave');
const real = new Parking(()=>{});
real.selector('stage',1,1); real.speed(0); eq(real.cabin,false);
real.speed({speedVehicleCentreOfGravity:0}); real.selector('stage',1,1); eq(real.cabin,true);
console.log('PASS cabin until motion: '+count+' checks');
