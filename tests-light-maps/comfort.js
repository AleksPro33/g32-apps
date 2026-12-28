'use strict';
// Exercise the packaged monitor without opening a Comfort client or reading a vehicle.
const assert=require('assert'), fs=require('fs'), path=require('path'),net=require('net');
const stage=path.resolve(__dirname,'../dist/ambient_config/source/javascript');
const load=id=>require(path.join(stage,id));
const { Others, COMFORT_SOCK, COMFORT_DATA, COMFORT_STATUS }=load('others');
const { Parking }=load('parking');
const { Recorder,play }=load('kit/record'),{Canvas}=load('kit/canvas');
const colour=load('colour');
const eq=assert.strictEqual;
const version=require('../apps/ambient_config/app.json').version;
eq(load('kit/app-spec.json').version,version);
eq(require('../mgu-repo.json').components.find(c=>c.id==='ambient_config').version,version);
let ms=0, events=0;
const parking=new Parking(()=>{events++;},()=>ms);
const speed=n=>parking.speed({speedVehicleCentreOfGravity:n});
speed(0); parking.selector('stage',1,1);
eq(parking.cabin,true); eq(parking.uncertain(),false);
ms=5000; eq(parking.uncertain(),true);eq(events,1);
speed(0);eq(parking.uncertain(),false);
speed(65535);eq(parking.uncertain(),true);eq(events,1);
speed(1);eq(parking.cabin,false);eq(parking.uncertain(),false);eq(events,2);
const monitor=new Others({}),changes=[],labels=[];
monitor.on('change',()=>changes.push(monitor.comfort));
let socket=true, data='{"ambient":{"on":false}}',ticks,reads=0,attempts=0;
const fail=code=>{throw Object.assign(Error(),{code});};
const saved=[fs.readFileSync,fs.statSync,global.setInterval,global.clearInterval,net.createConnection,net.connect];
try {
    net.createConnection=net.connect=()=>{attempts++;throw Error('No socket allowed');};
    fs.statSync=p=>{eq(p,COMFORT_SOCK);return socket===null?fail('EACCES'):{isSocket:()=>socket};};
    let owner=null;
    fs.readFileSync=p=>{
        if(p===COMFORT_STATUS)return !owner?fail('ENOENT'):JSON.stringify(owner);
        eq(p,COMFORT_DATA);reads++;return data===null?fail('ENOENT'):data;
    };
    global.setInterval=(cb,delay)=>{eq(delay,1000);ticks=cb;return 77;};
    global.clearInterval=n=>eq(n,77);
    monitor.start();eq(monitor.status,'seats');
    const read=(str,status,on)=>{data=str;ticks();eq(monitor.status,status);eq(monitor.comfort,on);};
    read('{"ambient":{"on":false,"modes":{"on":true}}}','colours',true);
    read(null,'unreadable',true);
    read('{','unreadable',true);
    read('{"ambient":{"on":"false"}}','unreadable',true);
    read('{"ambient":{"on":false}}','seats',false);
    socket=null;read(null,'socket',true);
    socket=false;read(null,'absent',false);
    eq(reads,6);eq(attempts,0);monitor.stop();
    assert.deepStrictEqual(changes,[true,false,true,false]);
    socket=true;
    owner={v:1,at:Date.now(),configured:true,owns:false};monitor.check();
    eq(monitor.status,'profile');eq(monitor.comfort,false);
    owner.owns=true;monitor.check();eq(monitor.status,'owner');eq(monitor.comfort,true);
    owner.owns=false;owner.at-=3100;monitor.check();eq(monitor.status,'uncertain');eq(monitor.comfort,true);
    owner=null;monitor.check();eq(monitor.comfort,true);
    owner={v:1,at:Date.now(),configured:false,owns:false};monitor.check();eq(monitor.comfort,false);
    eq(attempts,0);eq(reads,6);
} finally {
    [fs.readFileSync,fs.statSync,global.setInterval,global.clearInterval,net.createConnection,net.connect]=saved;
}
for(const state of ['seats','unreadable','colours','socket','absent']){
    const cv=new Recorder(1600,520),text=cv.text.bind(cv);
    cv.text=(label,...args)=>{labels.push(String(label));return text(label,...args);};
    const held=['unreadable','colours','socket'].includes(state);
    colour.diagnostics(cv,{warn:'#ff9760'},{status:{count:0,busyCount:0},writes:0,lights:[],state:'none'},
        {comfort:held,status:state,checkedAt:Date.now()},()=>{});
    if(process.env.G32_PREVIEW){
        const bitmap=new Canvas(1600,520);play(cv.words(),bitmap);
        bitmap.text('СТЕНД',30,29,20,'#ffc177');
        fs.writeFileSync(path.join(process.env.G32_PREVIEW,'light-'+state+'.png'),bitmap.png());
    }
}
for(const message of ['цвета выключены','Не прочитаны цвета','В Comfort включены цвета','Статус Comfort недоступен','Сокет Comfort не найден'])
    assert(labels.some(label=>label.includes(message)),message);
console.log('Light '+version+': passive conflict guard, five status frames, zero socket calls, stale speed and recovery OK');
