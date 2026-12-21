'use strict';
// A synthetic 0.6.13 profile is read via a fragmented socket, saved, then
// restored through the real service persistence code in an empty directory.
const fs=require('fs'),path=require('path'),os=require('os'),assert=require('assert'),EventEmitter=require('events');
const transfer=require('../apps/g32_comfort/transfer');
const files=require('../apps/g32_comfort/transfer-file');
const restore=require('../tools/iteriodev-comfort/restore');
const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'g32-xfer-')));
const clone=x=>JSON.parse(JSON.stringify(x));
const eq=assert.deepStrictEqual;
const unit=path.join(dir,'data.json'),usb=path.join(dir,'G32-Comfort'),app=path.join(dir,'app');
const own=path.join(app,files.fileName),removable=path.join(usb,files.fileName);
const original=restore.emptyProfile();
fs.mkdirSync(app);fs.mkdirSync(usb);
original.memories.driver[0]={SLV:8400,SHV:57000,wheel:{HGT:12,LEN:65000}};
original.memories.passenger[2]={LBV:8192,LKV:57344};
original.ambient.zones['doors.top']={rgb:[1,20,255]};
original.ambient.modes.rgb['4']=null;
original.exit.driver={SLV:41190};
original.exit.passenger={LNV:36800};
original.settings.easyExit=true;
const mount='/dev/sda1 '+dir+' vfat rw,dirsync 0 0';
const media=()=>files.mounted(mount,path.dirname(dir));
let parked=true,visible=true,active=clone(original),newServer=false,wire,cmd=[],io=media;
const park={start(){},stop(){},status(){return {ready:parked};}};
function state(){
    const s={moving:null,job:null,jobSeat:null,failed:null,pre:{driver:false,passenger:false},roomOut:false,
        memories:active.memories,exit:{driver:!!active.exit.driver,passenger:!!active.exit.passenger}};
    if(newServer)Object.assign(s,{g32Guard:1,g32Restore:1,stationary:true,exitPositions:active.exit});
    return {parked:true,settings:active.settings,ambient:{settings:active.ambient},seats:s};
}
function give(msg){
    const raw=JSON.stringify(msg)+'\n';
    wire.emit('data',raw.slice(0,8));wire.emit('data',raw.slice(8));
}
function connect(endpoint){
    assert.strictEqual(endpoint,'/run/iteriodev-comfort/ctl.sock');
    wire=new EventEmitter();
    wire.setEncoding=()=>{};
    wire.writable=true;
    wire.destroy=()=>{wire.destroyed=true;wire.writable=false;};
    wire.write=line=>{assert(wire.writable);cmd.push(JSON.parse(line));return true;};
    return wire;
}
function start(){
    const v=transfer.create({dataDir:app},()=>{},()=>visible,{sourceFile:unit,usb:()=>io(),park,connect});
    v.open();return v;
}
function run(){
    eq(fs.readFileSync(require.resolve('../apps/g32_comfort/transfer-schema'),'utf8'),
        fs.readFileSync(require.resolve('../tools/iteriodev-comfort/transfer-schema'),'utf8'));
    assert(media());assert.throws(()=>files.mounted(mount+'\n'+mount,path.dirname(dir)),/multiple/);
    let v=start();
    assert(!v.view().backup&&!v.view().canRestore);
    parked=false;v.save();assert(!wire);parked=true;
    v.save();give({state:Object.assign(state(),{parked:false})});assert(!v.view().backup);
    v.save();const moving=state();moving.seats.moving={seat:'driver'};give({state:moving});
    assert(!v.view().backup);
    v.save();v.close();give({state:state()});assert(!fs.existsSync(own));
    v=start();io=()=>null;v.check();v.save();give({state:state()});
    eq(v.view().backup.missing,2);eq(v.view().tone,'warn');eq(cmd,[]);
    fs.writeFileSync(unit,JSON.stringify(original));
    const mismatch=state();mismatch.settings={easyExit:false};
    assert(files.capture(mismatch,unit).body.missing.driver);
    io=media;v.check();v.save();give({state:state()});
    eq(v.view().tone,'ok');eq(v.view().backup.missing,0);eq(v.view().backup.exits,2);
    eq(v.view().backup.driver,1);eq(v.view().backup.passenger,1);eq(v.view().backup.auto,true);
    const bytes=fs.readFileSync(own,'utf8');
    eq(fs.readFileSync(removable,'utf8'),bytes);eq(files.parse(bytes).body.data.exit,original.exit);
    fs.writeFileSync(removable,JSON.stringify(files.capture(mismatch,unit)));
    v.check();eq(v.view().tone,'warn');eq(v.view().backup.copy,'Приложение');
    fs.writeFileSync(removable,bytes);v.check();eq(v.view().tone,'ok');eq(v.view().backup.copy,'Приложение + USB');
    assert(!bytes.includes('pre"')&&!bytes.includes('"out"'));
    const damaged=JSON.parse(bytes);damaged.body.data.memories.driver[0].SLV++;
    assert.throws(()=>files.parse(JSON.stringify(damaged)),/corrupt/);
    const broken=state();broken.seats.memories=clone(active.memories);broken.seats.memories.driver[0].LNV=-1;
    v.save();give({state:broken});eq(fs.readFileSync(own,'utf8'),bytes);
    v.restore();give({state:state()});eq(cmd,[]);assert(v.view().message.includes('0.6.16'));
    v.close();
    fs.unlinkSync(unit);active=restore.emptyProfile();newServer=true;
    v=start();v.save();give({state:state()});eq(fs.readFileSync(own,'utf8'),bytes);eq(v.view().tone,'warn');
    v.restore();visible=false;give({state:state()});visible=true;eq(cmd,[]);
    v.close();v=start();v.restore();v.restore();give({state:state()});
    eq(cmd.length,1);const q=cmd[0];eq(q.op,'restoreG32');eq(q.data,files.parse(bytes).body.data);
    give({restoreG32:{ok:true,id:'different'}});eq(cmd.length,1);
    eq(restore.apply(q,active,unit,()=>null,()=>assert.fail('write')),null);
    give({restoreG32:{ok:true,id:q.id}});eq(cmd[1],{op:'get'});
    assert(v.view().busy);give({state:state()});eq(v.view().tone,'ok');
    const saved=JSON.parse(fs.readFileSync(unit,'utf8'));
    eq(saved.memories,original.memories);eq(saved.ambient,original.ambient);
    eq(saved.exit,original.exit);eq(saved.settings.easyExit,false);
    v.restore();give({state:state()});give({restoreG32:{id:cmd[2].id,ok:true}});
    const wrong=state();wrong.ambient={settings:restore.emptyProfile().ambient};
    give({state:wrong});eq(v.view().tone,'warn');
    v.restore();give({state:state()});give({restoreG32:{id:cmd[4].id,ok:false,error:'occupied'}});
    assert(v.view().message.includes('Профиль'));
    v.close();fs.unlinkSync(own);
    v=start();assert(v.view().backup.copy.includes('USB'));assert(v.view().canRestore);
    const size=cmd.length;v.restore();io=()=>null;give({state:state()});eq(cmd.length,size);
    io=media;v.check();v.restore();give({state:state()});eq(cmd.length,size+1);
    wire.emit('end');eq(v.view().tone,'warn');v.close();
    fs.writeFileSync(removable,'{bad file');v=start();assert(!v.view().canRestore);
    fs.unlinkSync(removable);fs.symlinkSync(unit,removable);v.check();assert(!v.view().canRestore);
    fs.unlinkSync(removable);v.check();assert(v.view().canSave);
    v.save();give({state:state()});eq(v.view().backup.exits,2);v.close();
    assert(cmd.every(c=>['restoreG32','get'].includes(c.op)));
    console.log('Transfer: 0.6.13 -> local + USB -> 0.6.16, read-back, no movement, corruption, stale/partial, busy, cancellation and retention OK');
}
try{run();}finally{
    for(const d of [usb,app]){
        fs.readdirSync(d).forEach(n=>fs.unlinkSync(path.join(d,n)));fs.rmdirSync(d);
    }
    if(fs.existsSync(unit))fs.unlinkSync(unit);fs.rmdirSync(dir);
}
