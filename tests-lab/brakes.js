'use strict';
const assert=require('assert'),eq=assert.deepStrictEqual;
const {fields}=require('../apps/g32_lab/brakes');
const passive=require('../apps/g32_lab/passive');
const {iface,field}=fields[0];
eq(fields.map(f=>f.key),['brakeFront','brakeFrontKm','brakeRear','brakeRearKm']);
const item=(id,name,km,colour)=>({cBSIdentifier:id,cBSServiceName:name,cBSServiceWay:km,cBSColor:colour});
const f=item(2,'Передние тормозные колодки','12\u202f300 км','GREEN');
const r=item('0x06','Rear brake pads','− 1,000 mi',1);
const fluid=item(3,'Тормозная жидкость','500 км',2);
const list=[fluid,{cBSDataServiceListEntry:f},r];
function read(v){return fields.map(q=>q.decode(v));}
eq(read(list),[3,12300,7,-1609]);
eq(read({value:list}),read({cbsDataServiceList:list}));
eq(read([fluid]),[5,null,5,null]);
eq(read([item('02','Brake pads front','20 miles','YELLOW')]),[2,32,5,null]);
eq(read([item(6,'Колодки зад.','2 000 миль',0)]),[5,null,0,3219]);
eq(read([{cBSServcieName:'Тормозные колодки сзади',cBSIdentifier:6,cBSColor:'RED'}]),[5,null,1,null]);
eq(read([item(6,'Задние колодки','0 км',2)]),[5,null,1,0]);
eq(read([item(6,'Задние колодки','-232 км',3)]),[5,null,8,-232]);
eq(read([item(2,'Front pads','850 km','orange')]),[4,850,5,null]);
eq(read([item(2,'Front pads','850 km','ok')]),[0,850,5,null]);
eq(read([item(2,'Rear pads','200 km',3)]),[6,null,6,null]);
eq(read([item(2,'Brake fluid','200 km',3)]),[6,null,5,null]);
eq(read([item(2,'','200 km',3)]),[6,null,5,null]);
eq(read([f,f,r]),[6,null,7,-1609]);
eq(read([Object.assign({},f,{cBSServcieName:'Rear brake pads'})]),[6,null,6,null]);
for(const raw of [null,undefined,1234,'',false,'12.5 km','1.500 km','0,500 miles','20','1 00 км','3,40 miles','10 м','---','655350 km','12\nkm','1000 km / 500 mi']){
    eq(read([item(2,'Front brake pads',raw,3)]),[3,null,5,null]);
}
for(const bad of [null,{},[],[null],[{}],[Object.create(f)],[{cBSIdentifier:true}],new Array(65).fill(f),
    {value:list,[field]:list},Object.create({value:list}),[{cBSIdentifier:3,cBSDataServiceListEntry:f}]]){
    eq(read(bad),[null,null,null,null]);
}
// Four measurements must share one watch, and all must stop on disconnect.
(async()=>{
    let watched=0,stopped=0,feed,service;
    const values={},states={};
    const loadConfig=i=>({fields:i===iface?{[field]:{notifier:1}}:{}});
    const rx=passive.create({loadConfig,watch:async(i,n,h,log,options)=>{
        if(i!==iface)return {};
        watched++;feed=h[field];service=options.onService;
        return {shutdown:()=>{stopped++;}};
    }},(key,value)=>{values[key]=value;},(key,state)=>{states[key]=state;},()=>fields);
    await rx.start();
    eq(watched,1);
    feed(list);
    eq(values,{brakeFront:3,brakeFrontKm:12300,brakeRear:7,brakeRearKm:-1609});
    feed([fluid]);
    eq(states.brakeFrontKm,'invalid');
    eq(states.brakeRearKm,'invalid');
    service('offline');feed(list);
    eq(states.brakeRear,'offline');eq(values.brakeRear,5);
    service('online');feed(list);eq(values.brakeRear,7);
    await rx.stop();feed([fluid]);eq(values.brakeRear,7);eq(stopped,1);
    console.log('Lab brakes: axle identity, CBS colours, km, mi, overdue, invalid lists and shared passive watch OK');
})().catch(err=>{console.error(err);process.exitCode=1;});
