'use strict';
const assert=require('assert'),eq=assert.strictEqual;
const suite=require('../apps/g32_lab/suite'),catalog=require('../apps/g32_lab/suite-catalog');
const byId=id=>catalog.rows.find(x=>x.id===id);
const files={},queue=[];
let count=0,time=10000,frames=0;
const io={
    statSync(p){
        count++;
        if(!files[p])throw Object.assign(Error(),{code:'ENOENT'});
        return {size:files[p].size||64,isFile:()=>true,isSocket:()=>true};
    },
    readFileSync(p){
        if(files[p].denied)throw Object.assign(Error(),{code:'EACCES'});
        return JSON.stringify(files[p]);
    }
};
const registry=id=>'/var/opt/public/oap/oap_12201/data/apps/'+id+'.json';
const home=uid=>'/var/opt/public/oap/oap_'+uid+'/source/package.json';
const tool=id=>'/var/opt/'+id+'/current/component.json';
const amb='/run/iteriodev-comfort/ambient-status.json';
const a=byId('dpf'),b=byId('iteriodev-comfort');
eq(suite.read(io,a).error,'Нет файла');
files[registry(a.id)]={denied:true};
eq(suite.read(io,a).error,'Нет доступа');
for(const uid of ['../123',{},false,null,1.3,-1,'',[]]){
    files[registry(a.id)]={userId:uid};
    const n=count;
    eq(suite.read(io,a).error,'Не прочитан');eq(count,n+1);
}
files[registry(a.id)]={userId:'13000'};
files[home(13000)]={name:'other',version:'1.2.3'};
eq(suite.read(io,a).error,'Не прочитан');
for(const v of ['v1.0','1.2.3-beta',null,4,{},'99999.0.0']){
    files[tool(b.id)]={id:b.id,version:v};
    eq(suite.read(io,b).error,'Не прочитан');
}
files[tool(b.id)]={id:'other',version:b.version};eq(suite.read(io,b).error,'Не прочитан');
files[tool(b.id)]={id:b.id,version:b.version,size:65537};eq(suite.read(io,b).error,'Не прочитан');
assert(suite.compare('1.6.10','1.6.9')>0&&suite.compare('0.18.501','0.18.502')<0);
files[amb]={v:1,at:time,owns:true,configured:true};
eq(suite.ambient(io,time),'Свет занят');
eq(suite.ambient(io,time+3000),'Данные устарели');
eq(suite.ambient(io,time-1),'Данные устарели');
files[amb].owns=false;eq(suite.ambient(io,time),'Профиль в ожидании');
files[amb].configured=false;eq(suite.ambient(io,time),'Свет свободен');
const v=suite.create(()=>frames++,io,()=>time,fn=>queue.push(fn));
const flush=()=>{while(queue.length)queue.shift()();};
v.start();queue.shift()();v.stop();
const n=count;flush();v.poll();eq(count,n);eq(frames,0);eq(v.state.at,null);
for(const [i,r] of catalog.rows.entries()){
    if(r.kind==='app'){
        files[registry(r.id)]={userId:13000+i};
        files[home(13000+i)]={name:r.id,version:r.version};
    }else files[tool(r.id)]={id:r.id,version:r.version};
}
v.start();v.start();flush();eq(frames,1);eq(v.state.at,time);
assert(v.state.rows.every(r=>r.diff===0&&!r.low&&!r.unknown));
const entry=id=>v.state.rows.find(x=>x.id===id);
files[tool('bmrmodz-notification')].version='0.1.1';
files[tool('idrive7-renderd')].version='2.1.21';
files[tool('mgu-uplink')].denied=true;
files[tool('mgu-updater')].version='0.8.88';
files[home(13000+catalog.rows.indexOf(a))].version='0.1.78';
v.act('reload');eq(v.state.at,null);assert(!entry('dpf').current);
flush();eq(entry('dpf').low,'bmrmodz-notification');eq(entry('idrive7-renderd').status,'Новее');
assert(entry('iteriodev-tailscale').unknown);
assert(suite.evaluate({'iteriodev-comfort':{version:'0.6.13'},'mgu-deploy':{version:'0.8.48'}})
    .find(x=>x.id==='iteriodev_seats').dependency.includes('0.6.15'));
eq(entry('mgu-uplink').status,'Нет доступа');
const transferHint=version=>suite.evaluate({'iteriodev-comfort':{version},
    'idrive7-renderd':{version:'2.1.20'},'mgu-inputgate':{version:'1.3.0'}})
    .find(x=>x.id==='g32_comfort').dependency;
for(const old of ['0.6.13','0.6.15','0.6.16','0.7.2']) eq(transferHint(old),'Comfort от 0.7.3');
eq(transferHint('0.7.3'),'Минимум соблюдён');
const scanner = version=>suite.evaluate({'iteriodev-comfort':{version},
    'idrive7-renderd':{version:'2.1.20'},'mgu-inputgate':{version:'1.3.0'}}).find(r=>r.id==='dtc_scanner');
eq(scanner('0.6.16').low,'iteriodev-comfort');
eq(scanner('0.7.0').dependency,'Минимум соблюдён');
v.act('updates');assert.deepStrictEqual(v.list().map(r=>r.id),['bmrmodz-notification','dpf']);
v.act('next');eq(v.state.page,0);
assert(!JSON.stringify(v.state).includes('userId'));
console.log('Lab catalog fixture, denied, malformed, freshness, version floors, no downgrade, cancellation OK');

for(const id of ['live_data','jap_ridetube']){
    const uid=id==='live_data'?14000:14001;
    files[registry(id+'2')]={userId:uid};
    files[home(uid)]={name:id+'2',version:byId(id).version};
}
delete files[registry('live_data')];
v.act('reload');flush();
eq(entry('live_data'),undefined);
eq(entry('live_data2').diff,0);
assert(entry('jap_ridetube') && entry('jap_ridetube2'));
eq(v.state.rows.length,catalog.rows.length+1);
console.log('G32 installed suffix 2 and two RideTube packages OK');
