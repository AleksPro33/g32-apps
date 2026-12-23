'use strict';
// Installed app, synthetic services, real kit set() dispatch and native canvas.
const assert=require('assert'),path=require('path'),fs=require('fs');
process.env.MGU_RENDERER='software';
const {headUnit}=require('../kit/tools/hu-stub');
const stage=process.env.TEST_APP||path.resolve(__dirname,'../dist/g32_comfort');
const app=name=>require(path.join(stage,'source/javascript',name));
const {FIELDS,MODE}=app('monitor'),control=app('climate-control'),parking=app('parking');
let now=1000, capture='';
Date.now=parking.time=()=>now;
const fields={[MODE]:{},[control.FIELD]:{setter:{}},seatMassageFL:{setter:{}},seatMassageFR:{setter:{}},
    statusGearboxDrive:{},DataPowerTrain2:{}},events={},writes=[];
for(const f of FIELDS.concat(app('monitor').REAR))fields[f.name]={};
const db=()=>require('./command-fixture')(FIELDS,control.FIELD);
const inspect=app('command-schema').inspect;
const meta=process.env.COMFORT_SCHEMA?JSON.parse(fs.readFileSync(process.env.COMFORT_SCHEMA,'utf8')):db();
assert(control.ALL.every(i=>inspect(meta)[i]));
for(const [i,change] of [[0,d=>d.datatypes.climate.members.pop()],[1,d=>delete d.datatypes.step.items.KEINE_AKTION],
    [2,d=>d.datatypes.FLH.members.push({name:'unexpected',dataRef:'step'})],
    [2,d=>delete d.datatypes.flag.items.MASSAGE_INACTIVE],[5,d=>d.datatypes.FRH.extends='FRH']]){
    const bad=db();change(bad);assert(!inspect(bad)[i]);
}
const partial=db();delete partial.datatypes.program.items.PROGRAMM_8;
assert(!inspect(partial)[5].programs.includes(8));
const caps=app('capabilities');
caps.catalog=(done,alive,io,parse)=>{if(alive())done('ok',parse(meta));};
const out=path.resolve(__dirname,'../preview/mgu-090');
if(!fs.existsSync(out))fs.mkdirSync(out);
const hu=headUnit(stage,{fresh:true,dataDir:out,image(name,cv){
    if(capture){
        cv.roundRect(787,2,292,32,10,'#412c17');
        cv.text('Тестовые данные',933,26,22,'#ffc078',{align:'center',font:'label'});
        fs.writeFileSync(path.join(out,capture+'.png'),cv.png());
    }
}});
hu.ctx.signals={
    loadConfig:()=>({fields}),
    async watch(iface,id,handlers){
        Object.assign(events,handlers);
        return {available:true,shutdown(){},proxy:{setValue(key,value,timeout){
            assert.strictEqual(timeout,3000);
            writes.push({key,value,iface});return Promise.resolve();
        }}};
    },
    set:app('kit/signals').set
};
let recorder,visible,focused=true;
const focus=[],panic=[],canvas=hu.ctx.canvas;
hu.ctx.canvas=(w,h)=>recorder=canvas(w,h);
hu.ui.isVisible=()=>true;
hu.ui.hasFocus=()=>focused;
hu.ui.onFocus=fn=>focus.push(fn);
hu.ui.onVisible=fn=>{visible=fn;};
hu.ctx.onPanic=fn=>panic.push(fn);
const target=id=>recorder.targets.find(t=>t.key===id);
const render=async(name)=>{
    now+=125;
    await new Promise(resolve=>setImmediate(resolve));
    await Promise.resolve();
    capture=name;
    await hu.loopFn();
    capture='';
};
function independentOfGear(){
    assert(!events.statusGearboxDrive&&!events.statusCarSpeed2&&!events.DataPowerTrain2);
}
async function arm(){
    assert(target('live-switch'));
    target('live-switch').run();await render();
    for(let i=0;i<4;i++){independentOfGear();now+=370;await render();}
}
function massage(side,n,program,known=true){
    const f=FIELDS[side*3+2],p=f.pos;
    events[f.name]({['statusMassage'+p]:known?(n?'MASSAGE_ACTIVE':'MASSAGE_INACTIVE'):'SIGNAL_UNBEFUELLT',
        ['statusIntensityPneumaticSeat'+p]:n?'STUFE_'+n:'RESERVIERT',
        ['statusProgramPneumaticSeat'+p]:'PROGRAMM_'+program});
}
async function run(){
    hu.start();await Promise.resolve();
    for(const i of control.CHANNELS)events[FIELDS[i].name](0);
    const mode=n=>events[MODE]({statusModeAirConditioningDR:n,statusModeAirConditioningPS:0});
    mode(0);
    hu.handlers.BTN_SEATS();await render();
    target('climate').run();await render('climate-read');
    assert(!target('temp-0-1'));
    await arm();await render('climate-ready');
    assert.strictEqual(writes.length,0);
    for(const i of control.CHANNELS)for(const n of [3,2,1,0]){
        independentOfGear();mode(0);
        const button=target('temp-'+i+'-'+n);assert(button,[i,n,now,recorder.targets.map(t=>t.key)].join(' '));
        const before=writes.length;
        button.run();button.run();await render();
        assert.strictEqual(writes.length,before+1);
        assert.deepStrictEqual(writes[before],{key:control.FIELD,iface:FIELDS[0].iface,value:control.encode(i,n)});
        assert(!target('temp-'+i+'-'+n));
        events[FIELDS[i].name](n);await render(i===0&&n===2?'climate-confirmed':'');
        assert(target('temp-'+i+'-'+n));
    }
    const previous=target('temp-0-3');
    mode(1);await render();assert(!target('temp-0-3') && target('temp-3-3'));
    previous.run();mode(0);await render();
    independentOfGear();await render();assert(target('temp-3-1'));
    assert.strictEqual(writes.length,16);
    hu.handlers.BTN_MASSAGE();massage(0,0,1,false);massage(1,0,8,false);
    await render('massage-read');assert(!target('massage-0-1'));await arm();await render('massage-ready');
    const previousStrength=target('massage-0-1');
    massage(0,2,99,false);await render('massage-unknown');
    assert(!target('massage-0-1')&&!target('massage-0-0'));
    previousStrength.run();await render();
    assert.strictEqual(writes.length,16);
    assert(target('pick-0-8'));target('pick-0-1').run();await render();
    assert(target('massage-0-1'));assert.strictEqual(writes.length,16);
    for(const side of [0,1]){
        const p=side?'FRH':'FLH',i=side*3+2;
        for(let prog=1;prog<=8;prog++){
            independentOfGear();massage(1-side,0,8,false);
            const before=writes.length;
            if(side||prog>1){target('pick-'+side+'-'+prog).run();await render();}
            assert.strictEqual(before,writes.length);
            for(const n of [1,2,3,0]){
                independentOfGear();massage(1-side,0,8,false);
                const button=target('massage-'+side+'-'+n);
                assert(button,'side='+side+' prog='+prog+' n='+n);
                const count=writes.length;
                button.run();button.run();await render();
                assert.strictEqual(writes.length,count+1);
                const write=writes[count];
                assert.strictEqual(write.key,side?'seatMassageFR':'seatMassageFL');
                assert.strictEqual(write.iface,FIELDS[i].iface);
                const extra={};
                if(process.env.COMFORT_SCHEMA){
                    extra['operationPopUp'+p]='KEINE_AKTION';
                    extra['operationAdjustmentLumbar'+p]='KEINE_AKTION';
                    extra['operationVelocityPneumaticSeat'+p]='SIGNAL_UNBEFUELLT';
                    extra['operationIndividualDuration'+p]='SIGNAL_UNBEFUELLT';
                    for(let j=1;j<=5;j++){
                        extra['operationActivationIndividualStep'+j+p]='NO_CHANGE';
                        extra['operationAdjustmentIndividualStep'+j+p]='NO_CHANGE';
                    }
                }
                assert.deepStrictEqual(write.value,Object.assign(extra,{['operationMassage'+p]:n?'MASSAGE_ACTIVE':'MASSAGE_INACTIVE',
                    ['operationPneumaticSeat'+p+'Intensity']:'STUFE_'+(n||3),
                    ['operationPneumaticSeat'+p+'Program']:'PROGRAMM_'+prog}));
                massage(side,n,prog,side===1);await render(side===0&&prog===3&&n===2?'massage-feedback':'');
                assert(target('massage-'+side+'-1'));
            }
        }
    }
    assert.strictEqual(writes.length,80);
    independentOfGear();await render();assert(target('massage-1-2'));
    massage(0,0,1,false);independentOfGear();await render();
    const old=target('massage-0-2');assert(old);
    hu.handlers.BTN_SEATS();await render();
    target('all-seats').run();await render();
    assert(!target('rear-6-3'));
    target('rear-arm').run();await render();
    assert(!target('rear-6-3'));
    function freshFront(){for(const i of control.CHANNELS)events[FIELDS[i].name](0);}
    freshFront();events.statusSeatHeatingDRR(0);events.statusSeatHeatingPSR(0);await render('rear-ready');
    for(const i of [6,7])for(const n of [3,2,1,0]){
        freshFront();
        const key='rear-'+i+'-'+n,b=target(key);assert(b,key);
        const count=writes.length;
        b.run();b.run();await render();
        assert.strictEqual(writes.length,count+1);
        const entry=writes[count],zone=i===6?'DriverRear':'PassengerRear';
        assert.strictEqual(entry.key,control.FIELD);
        assert.strictEqual(Object.keys(entry.value).length,17);
        for(const k of Object.keys(entry.value))
            assert.strictEqual(entry.value[k],k==='oPFunctionStageSeatHeaterAIC'+zone?'STUFE_'+n:
                k.startsWith('oPStratification')?31:'KEINE_AKTION');
        assert(!target(key));
        events[i===6?'statusSeatHeatingDRR':'statusSeatHeatingPSR'](n);
        await render(n===2&&i===7?'rear-feedback':'');
    }
    const stale=target('rear-6-2');assert(stale);
    now+=6200;stale.run();await render();assert(!target('rear-6-2'));
    freshFront();events.statusSeatHeatingDRR(0);events.statusSeatHeatingPSR(0);await render();
    const late=target('rear-6-3');assert(late);late.run();
    focused=false;focus.forEach(fn=>fn('MAIN',false));
    old.run();panic.forEach(fn=>fn(true));visible('MAIN',false);await render();
    assert.strictEqual(writes.length,88);
    console.log('Staged screens: 16 front climate + 8 rear heat + 64 massage requests, duplicate taps, stale data and cancellation OK');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
