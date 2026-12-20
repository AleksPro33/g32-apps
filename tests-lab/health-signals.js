'use strict';
const assert=require('assert'),eq=assert.strictEqual;
const {fields,createFields}=require('../apps/g32_lab/health-signals');
const source=['warmup','live_data','g32_comfort'].map(name=>require('../apps/'+name+'/app.json').signals);
eq(fields.length,15);
eq(new Set(fields.map(f=>f.key)).size,fields.length);
const dec={};
for(const f of createFields()){
    assert(source.some(s=>s[f.iface]&&s[f.iface][f.field]&&s[f.iface][f.field].includes('s')),f.key);
    dec[f.key]=f.decode;
    assert(f.step>0&&f.min<f.max);
    if(f.labels)for(let i=f.min;i<=f.max;i++)assert(f.labels[i]);
    for(const bad of [undefined,null,0,1,'',{},[],NaN])eq(f.decode(bad),null,f.key);
}
function cases(key,member,items){
    for(const pair of items)eq(dec[key]({[member]:pair[0]}),pair[1],key);
    for(const n of [null,undefined,NaN,Infinity,-1,1.5,'1',false,true,[1],{}])eq(dec[key]({[member]:n}),null,key);
    eq(dec[key](Object.create({[member]:1})),null,key);
}
cases('rpm','actualValueRPMEngineCrankshaft',[[0,0],[3201,800.25],[65534,16383.5],[65535,null]]);
cases('oil','temperatureEngineOilDrive',[[0,-48],[133,85],[255,null]]);
cases('coolant','temperatureEngineDrive',[[2,-46],[146,98],[255,null]]);
cases('odo','mileageKilometre',[[123456,123456],[16777215,null]]);
cases('outside','temperatureExterior',[[79,-0.5],[130,25],[255,null]]);
cases('soc12','conditionBatteryChargingCondition',[[0,0],[84,84],[100,100],[101,null],[151,null],[255,null]]);
const missingOil={temperatureEngineDrive:72,temperatureEngineOilDrive:255};
eq(dec.oil(missingOil),null);eq(dec.coolant(missingOil),24);
for(const [stage,gear,a,b] of [['D','G8',4,8],[4,3,4,1],['R',3,2,null],['N',2,3,null],
    ['P','G2',1,null],['D','G9',4,null],[4,11,4,null],[4,2,4,null],['4','G8',null,null],[null,'G1',null,null]]){
    const v={statusActualStageDrive:stage,statusActualGearDrive:gear};
    eq(dec.selector(v),a);eq(dec.gearNo(v),b);
}
const temp=n=>({valueTemperatureTransmissionOil:n});
for(const [n,answer] of [[85,null],[85,null],[86,38],[86,38],[255,null],[86,null],[87,39],[209,null],[7,null]])
    eq(dec.atf(temp(n)),answer);
eq(createFields().find(f=>f.key==='atf').decode(temp(87)),null);
const modes={statusModeAirConditioningDR:0,statusModeAirConditioningPS:1};
eq(dec.modeDR(modes),0);eq(dec.modePS(modes),1);
eq(dec.modeDR([modes,modes]),null);eq(dec.modeDR({statusModeAirConditioningDR:'1'}),null);
for(const [side,pos,other] of [['DR','FLH','PS'],['PS','FRH','DR']]){
    const active=dec['massage'+side],strength=dec['strength'+side];
    for(const [flag,level,a,b] of [['SIGNAL_UNBEFUELLT','STUFE_3',null,3],['SIGNAL_UNBEFUELLT','RESERVIERT',null,null],
        ['MASSAGE_INACTIVE','STUFE_3',0,null],[false,2,0,null],[1,1,null,null],[true,2,1,2],['MASSAGE_ACTIVE',4,1,null]]){
        const v={['statusMassage'+pos]:flag,['statusIntensityPneumaticSeat'+pos]:level,['statusProgramPneumaticSeat'+pos]:1};
        eq(active(v),a);eq(strength(v),b);eq(dec['massage'+other](v),null);eq(dec['strength'+other](v),null);
        eq(active([v,v]),null);eq(strength([v,v]),null);
    }
    const cyclic={['statusMassage'+pos]:true};cyclic.wrap=cyclic;
    eq(active(cyclic),null);
}
console.log('15 G32 history signals: physical scales, shared fields, ATF movement, SOC, modes, massage and invalid data OK');
