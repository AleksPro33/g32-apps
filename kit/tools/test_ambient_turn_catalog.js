'use strict';
const assert=require('assert');
const cat=require('../../apps/ambient_config/turn-catalog');
const report=require('../../apps/ambient_config/turn-report');
const qr=require('../runtime/qr');
let count=0;
const eq=(a,b)=>{assert.deepStrictEqual(a,b);count++;};
const [L,F]=cat.known[0],C=cat.known[3][0],V=cat.known[4][0];
const secret='PRIVATE_DATA_123';
const db={interfaces:{
    [L]:{fields:{[F]:{notifier:{},dataRef:'A'},[F+'2']:{getter:1,notifier:true},Indicators:{},
        extra:{getter:{},dataRef:'Extra'},quiet:{dataRef:'Loop'}},methods:{setTurnSignal:{}}},
    [C]:{fields:[{name:'statusIndicate',getter:{},dataRef:'Beat'}]},
    [V]:{fields:{statusLightStatus:{getter:1}}},
    Other:{events:{turnSignalDirection:{},warnblink:{},unrelated:{}},fields:{[secret]:{getter:true,dataRef:'Extra'}}}
},datatypes:{
    A:{extends:'B'},B:{members:[{name:'activeFunctionIndicateDirection'}]},
    Loop:{dataRef:'Loop'},Beat:{members:[{name:'statusIndicateDirection'}]},
    Extra:{elementDataRef:'X'},X:{baseType:'Y'},Y:{members:[{name:'pos',dataRef:'Z'}]},
    Z:{members:[{name:'controlIndicateDirection'}]}
}};
const d=cat.inspect(db);
eq(d.codes,[5,7,1,3,3]);eq(d.hints[0],1);eq(d.hints[3],2);
eq(d.limited,false);eq(d.candidates.length,4);
eq(d.candidates.find(c=>c.name==='extra').member,'controlIndicateDirection');
eq(d.candidates.some(c=>c.name==='setTurnSignal'),false);
eq(d.candidates.filter(c=>c.event).length,2);
// All twelve false matches photographed on the G32. Include a relevant
// sibling to ensure filtering one nested branch doesn't hide the whole field.
const falseHits=[
    ['statusTrailer','statusDirectionIndicatorDefectTrailer'],
    ['extendedCCMessage','statusIndicateDirectionFrequencyCheckControlMessageExtended'],
    ['standardCCMessage','statusIndicateDirectionFrequencyCheckControlMessageStandard'],
    ['statusConfigLM','statusLampQuantityIndicateDirectionFlickCKM'],
    ['configLM','setupLampQuantityIndicateDirectionFlickCKM'],
    ['dataDisplayGearboxSecure','DisplayIndicateDirectionGearbox'],
    ['navGraphExtendedSpeed2','iDHazardEvent1'],
    ['navGraphSpeedHazardEvent','navGraphSpeedHazardEvent'],
    ['statusMDriveThree','statusMDrive3HazardWarning'],
    ['operationModeButtons','operationHazardSwitchButton'],
    ['operationModeButtons','operationHazardSwitchButton'],
    ['navGraphMapData','iDHazardEvent23']
];
for(const [field,member] of falseHits){
    const fields={[field]:{members:[{name:member}]}};
    eq(cat.inspect({interfaces:{Example:{fields}}}).candidates,[]);
}
const mixed={members:[{name:'statusDirectionIndicatorDefectTrailer'},{name:'statusIndicateDirection'}]};
eq(cat.inspect({interfaces:{Example:{fields:{mixed}}}}).candidates[0].kind,2);
eq(cat.inspect({interfaces:{Example:{fields:{statusTrailer:{dataRef:'turnSignalDirection'}}}}}).candidates,[]);
eq(cat.inspect({interfaces:{Example:{fields:{actual:{dataRef:'DisplayIndicateDirectionGearbox'}}}}}).candidates,[]);
eq(cat.inspect({interfaces:[{name:L,fields:[{name:F,getter:true}]}]}).codes,[3,0,0,0,0]);
eq(cat.inspect({interfaces:{X:{fields:{status:{schema:{e:[{n:'turnSignalDirection'}]}}}}}}).candidates.length,1);
let loads=0;
const signals={loadConfig(iface){
    loads++;
    if(iface===C)throw Error('missing');
    return iface===L?{fields:{[F]:{},[F+'2']:{getter:true}}}:{fields:[{name:'statusLightStatus',notifier:1}]};
}};
eq(cat.profile(signals),[1,3,0,null,5]);eq(loads,3);
eq(cat.flags({getter:false,notifier:0}),1);
eq(cat.flags({getter:{id:39},event:{id:32807}}),7);
const io=(text,err,size)=>({
    stat(file,cb){
        assert.strictEqual(file,'/etc/oap/someip/someip-interfaces.json');
        cb(err,{isFile:()=>true,size:size||10});
    },
    readFile(file,enc,cb){assert.strictEqual(enc,'utf8');cb(null,text);}
});
let result;
function run(mock){cat.start(signals,v=>{result=v;},mock);return result;}
eq(run(io('',{code:'EACCES'})).status,'denied');
eq(run(io('',{code:'ENOENT'})).status,'missing');
eq(run(io('no')).status,'format');
eq(run(io('{}')).status,'format');
eq(run(io('{"interfaces":[null]}')).status,'format');
eq(run(io('{"interfaces":{"bad":null}}')).status,'format');
eq(run(io('{"interfaces":{"bad":{}}}')).status,'format');
eq(cat.inspect({interfaces:[{n:L,fields:[{n:F,getter:true}]}]}).codes,[3,0,0,0,0]);
eq(run(io('x',null,26000000)).status,'large');
let late,fire,hits=0;
const clock={now:()=>1,set(fn){fire=fn;return 1;},clear(){}};
const mock={stat(file,cb){late=cb;}};
const stop=cat.start(signals,()=>{hits++;},mock,clock);
stop();late(Error());fire();eq(hits,0);
cat.start(signals,v=>{hits++;eq(v.status,'timeout');},mock,clock);
fire();late(Error());eq(hits,1);
const access={events:0,reads:0};
const s={rows:[{access:{events:3,reads:1,service:'online',subscription:'ok',firstEvent:{side:'left',raw:secret}},left:{raw:secret},right:{}},
    {access:{failed:secret,service:'offline',subscription:'failed'}},
    {access},{access:{readError:'timed out '+secret}}],vehicle:{events:1,reads:10,sample:secret},
    fields:{all:[secret,secret],seen:1,changed:[secret]}};
const data=run(io(JSON.stringify(db)));
eq(data.status,'ok');
const text=report.encode(data,s),parsed=report.decode(text);
eq(text.includes(secret),false);eq(text.includes('activeFunction'),false);
eq(parsed.sources[0].left,true);eq(parsed.sources[0].right,true);
eq(parsed.sources[1].error,'subscription');eq(parsed.sources[3].error,'timeout');
eq(parsed.sources[3].installed,null);eq(parsed.sources[2].installed.described,false);
eq(parsed.alternatives.direction,3);eq(parsed.sources[4].event,true);
eq(parsed.sources[0].catalog.notifier,true);eq(parsed.sources[0].installed.notifier,false);
eq(report.decode(report.encode(run(io('',{code:'EPERM'})),s)).catalog,'denied');
eq(qr.encode(Buffer.from(text),{ecl:'M'}).size<=37,true);
eq(text.startsWith('G32L/299/'),true);
eq(report.decode(text.replace('/299/','/298/')),parsed);
eq(report.decode(text.replace('/299/','/297/')),parsed);
eq(parsed.sources[0].delivery,{service:'online',subscription:'ok',firstEvent:'left',events:3,eventLimit:false});
eq(parsed.sources[1].delivery,{service:'offline',subscription:'failed',firstEvent:'none',events:0,eventLimit:false});
eq(parsed.sources[2].delivery,null);
const prev=text.slice(0,-5).replace('299','296');
eq(report.decode(prev).stalks,null);
eq(report.decode(prev).sources[0].delivery.events,3);
const old=prev.slice(0,-13).replace('296','295');
eq(report.decode(old).sources[0].delivery,null);
eq(report.decode(old).sources[0].event,true);
s.stalks=[{subscription:'ok',events:4,left:true,right:true,active:true,raw:secret},{subscription:'skipped'}];
const withStalk=report.encode(data,s);
eq(withStalk.includes(secret),false);
eq(report.decode(withStalk).stalks[0],{field:'IndicatorSteeringColumn',subscription:'ok',event:true,left:true,right:true,active:true,invalid:false});
eq(report.decode(withStalk).stalks[1].subscription,'skipped');
for(const invalid of [text+'A',text.replace('299','294'),text.replace('/57133/','/99999/'),secret,
    text.replace('299','295'),text.replace('299','296'),text.slice(0,-5),text.slice(0,-13),text.replace('131003','131000'),text.replace('131003','171003')]){
    assert.throws(()=>report.decode(invalid));count++;
}
for(const state of ['unknown','online','offline','error']){
    for(const subscription of ['unknown','skipped','pending','ok','failed']){
        s.rows[0].access={service:state,subscription,events:0,reads:10};
        const info=report.decode(report.encode(data,s)).sources[0];
        eq([info.delivery.service,info.delivery.subscription,info.delivery.firstEvent,info.event],[state,subscription,'none',false]);
    }
}
s.rows[0].access={events:5000,firstEvent:{reason:'off'}};
eq(report.decode(report.encode(data,s)).sources[0].delivery,
    {service:'unknown',subscription:'unknown',events:4095,eventLimit:true,firstEvent:'off'});
console.log('PASS turn catalog and QR: '+count+' checks');
