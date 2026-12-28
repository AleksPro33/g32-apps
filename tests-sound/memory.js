'use strict';
// Exercise the staged app and real controller with no head unit or real files.
const path=require('path'), assert=require('assert'), Module=require('module');
const app=process.env.SOUND_STAGE || path.resolve(__dirname,'../dist/getproger_eq_config/source/javascript');
const originalLoad=Module._load, files={}, file='/virtual/studio-12-v1.json';
let impl, state, actions, render, focus=true, onFocus, diskError, afterWrite, failRead;
const fake={
    readFileSync(name) {
        if(files[name])return files[name];
        throw Object.assign(Error('missing'),{code:'ENOENT'});
    },
    openSync(name){return name;}, closeSync(){}, fsyncSync(){},
    writeFileSync(name,content){files[name]=content;},
    renameSync(tmp,dest){if(diskError===dest)throw Error('disk');files[dest]=files[tmp];}
};
Module._load=function(req,parent,main){
    if(req==='./kit/mgu')return {run:x=>{impl=x;}};
    if(req==='./view')return {draw(r,t,s,a){state=s;actions=a;}};
    if(req==='./pictures')return {prepare(){return false;}};
    if(req==='fs' && path.dirname(parent.filename)===app)return fake;
    return originalLoad.call(this,req,parent,main);
};
require(path.join(app,'app'));
Module._load=originalLoad;
const Studio=require(path.join(app,'studio'));
const base={2:1,3:-2,4:2,5:4,6:-1,7:3,8:2,9:1,10:0,11:-1,12:1,15:1,37:0};
const other={2:3,3:1,4:-1,5:-3,6:1,7:0,8:0,9:-1,10:2,11:1,12:2,15:-2,37:4};
const writes=[];
let live=Object.assign({},base), reads=0, alterRead;
const signals={
    async proxy(iface){if(iface.includes('CarSpecific'))throw Error('not supported');return {};},
    async on(){},
    async call(p,key,arg){
        if(key==='getListMainSinks')return {amError:0,listMainSinks:[{sinkID:1}]};
        if(key==='getListSystemProperties')return {amError:0,listSystemProperties:[]};
        assert.strictEqual(arg.sinkID,1);
        if(key==='getListMainSinkSoundProperties'){
            if(failRead){failRead=false;throw Error('read');}
            const rows=Object.keys(live).map(k=>({type:Number(k),value:live[k]}));
            reads++;
            if(alterRead)alterRead(rows);
            return {amError:0,listSoundProperties:rows};
        }
        assert.strictEqual(key,'setMainSinkSoundProperty');
        const q=arg.soundProperty;
        writes.push(q.type); live[q.type]=q.value;
        if(afterWrite)afterWrite(q);
        return {amError:0};
    }
};
const noop=()=>{};
const ctx={dataDir:'/virtual',log:{warn:noop},settings:{get:()=> 'extended',set:noop},
    signals, theme:noop, ui:{isVisible:()=>true,hasFocus:()=>focus,onVisible:noop,onFocus(fn){onFocus=fn;},image:noop},
    onTab:noop, loop(name,fps,fn){render=fn;return {kick:noop};},canvas:noop};
const eq=assert.strictEqual, same=assert.deepStrictEqual;
async function start(data) {
    live=Object.assign({},data);focus=true;writes.length=0;afterWrite=null;alterRead=null;
    impl.start(ctx);
    await render();await new Promise(r=>setImmediate(r));await render();
    actions.open('Memory');await render();eq(state.tab,'Memory');reads=0;
}
const save=k=>actions.save(k,'tone',state.arm);
const recall=k=>actions.recall(k,'tone',state.slots[k]);
const refresh=()=>actions.refresh(true);
const stored=()=>JSON.parse(files[file]);
(async()=>{
    // Load a genuine 12-value slot with no profile metadata.
    const old=Object.assign({},base); delete old[37];
    await start(Object.assign({},old,{37:5}));await save('1');eq(files[file],undefined);assert(state.error);
    await start(old);await save('3');
    eq(stored().slotProfiles,undefined);eq(Object.keys(stored().slots[3]).length,12);
    await start(other);await recall('3');
    same(live,Object.assign({},base,{37:4}));eq(writes.includes(37),false);
    await start(base);await save('1');eq(state.slotProfiles[1],0);eq(stored().slotProfiles[1],0);
    assert(state.note.includes('Студия'));
    delete live[37];await refresh();await save('2');eq(stored().slots[2],undefined);assert(state.error);
    await start(other);await save('2');eq(stored().slotProfiles[2],4);eq(reads,1);
    eq(stored().slotProfiles[3],undefined);eq(writes.length,0);
    reads=0;await recall('1');same(live,base);eq(writes[0],37);eq(writes.length,13);eq(reads,19);
    eq(stored().slotProfiles.before,4);
    await actions.undo(state.undo);same(live,other);eq(state.undo,null);
    await recall('1');same(live,base);
    await start(base);await recall('before');same(live,other);eq(stored().slotProfiles.before,0);
    await start(Object.assign({},base,{37:1}));await recall('1');same(live,base);same(writes,[37]);
    await actions.undo(state.undo);eq(live[37],1);same(writes,[37,37]);
    await start(Object.assign({},base,{37:4}));await recall('2');same(live,other);
    eq(writes.includes(37),false);eq(reads,15);
    // The full reply must catch a change to the next control even if it is our target.
    const simple=Object.assign({},other,{37:0});
    await start(simple);afterWrite=q=>{live[3]=base[3];afterWrite=null;};
    await recall('1');assert(state.error);same(writes,[2,2]);eq(live[3],base[3]);eq(live[2],simple[2]);
    // A single stale read is retried without resending the command. Noise is irrelevant.
    await start(simple);alterRead=rows=>{
        rows.push({type:44,value:reads});
        if(reads===3)rows.find(p=>p.type===2).value=simple[2];
    };
    await recall('1');same(live,base);eq(writes.length,12);eq(reads,16);
    for (const corrupt of [
        rows=>rows.push({type:37,value:0}),rows=>rows.push({type:14,value:1}),
        rows=>rows.splice(rows.findIndex(p=>p.type===15),1),
        rows=>{rows.find(p=>p.type===2).value=-5;}
    ]) {
        await start(simple);alterRead=rows=>{if(reads===3)corrupt(rows);};
        await recall('1');assert(state.error);same(writes,[2,2]);same(live,simple);
    }
    // An error in the independent final confirmation must still trigger rollback.
    await start(simple);alterRead=rows=>{if(reads===15)throw Error('timeout');};
    await recall('1');assert(state.error);same(live,simple);eq(writes.length,24);
    // Detect changes between arming and saving, including profile changes alone.
    await start(other);await save('1');assert(state.arm);
    live[37]=3;await save('1');eq(stored().slotProfiles[1],0);eq(state.arm,null);
    await save('1');await save('1');eq(stored().slotProfiles[1],3);
    await start(base);await save('1');await save('1');eq(stored().slotProfiles[1],0);
    await save('1');live[3]=3;await save('1');eq(stored().slots[1].treble,-2);
    eq(writes.length,0);
    // A cold start without the selector must not overwrite profiled slots.
    await start(old);assert(state.needsProfile);const saved=files[file];
    await save('2');await save('2');await recall('2');eq(files[file],saved);eq(writes.length,0);
    await start(other);await save('1');const arm=state.arm;assert(arm);
    const clock=Date.now;
    try {
        Date.now=()=>clock()+6000;
        await save('1');assert(state.arm && state.arm!==arm);eq(files[file],saved);
        Date.now=()=>clock()+16000;
        await save('1');await recall('1');eq(files[file],saved);eq(writes.length,0);
    } finally { Date.now=clock; }
    await start(other);live[37]=1;await recall('1');eq(writes.length,0);
    await start(other);live[5]=0;await recall('1');eq(writes.length,0);
    await start(other);failRead=true;await recall('1');eq(writes.length,0);
    await start(other);diskError=file;await save('1');await save('1');eq(state.slotProfiles[1],0);
    await recall('1');eq(writes.length,0);eq(files[file],saved);
    await start(other);diskError='/virtual/bmw-profile-v1.json';await recall('1');eq(writes.length,0);diskError=null;
    // A failed setter can have taken effect. Restore settings and the profile.
    await start(other);afterWrite=q=>{if(q.type===4){afterWrite=null;throw Error('timeout');}};
    await recall('1');same(live,other);same(writes.filter(k=>k===37),[37,37]);assert(state.error);
    await start(other);afterWrite=q=>{if(q.type===37){afterWrite=null;throw Error('timeout');}};
    await recall('1');same(live,other);same(writes,[37,37]);assert(state.error);
    // No compensation over a competing BMW edit or after losing display focus.
    await start(other);afterWrite=q=>{if(q.type!==37)live[37]=2;};
    await recall('1');eq(live[37],2);eq(writes.length,2);assert(state.error);
    await start(other);afterWrite=q=>{if(q.type===2){live[2]=-3;afterWrite=null;throw Error('timeout');}};
    await recall('1');eq(live[2],-3);eq(writes.length,2);assert(state.error);
    await start(other);afterWrite=q=>{if(q.type!==37){focus=false;onFocus('MAIN',false);}};
    await recall('1');eq(writes.length,2);assert(state.error);
    await start(other);await recall('1');const undo=state.undo;assert(undo);
    live[4]=5;await refresh();eq(state.undo,null);writes.length=0;
    await actions.undo(undo);eq(writes.length,0);eq(live[4],5);
    const value=stored();
    delete value.slots[2];
    files[file]=JSON.stringify(value);
    assert.throws(()=>new Studio.Memory('/virtual','partial'));
    for (const bad of [false,null,[],{'1':5},{'1':'0'},{'1':null},{x:1}]) {
        files[file]=JSON.stringify(Object.assign({},value,{slotProfiles:bad}));
        assert.throws(()=>new Studio.Memory('/virtual','partial'));
    }
    console.log('Sound memory · M1–M3, legacy slots, restart, Studio 0, undo, backup, read/write faults, external edits and focus loss passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
