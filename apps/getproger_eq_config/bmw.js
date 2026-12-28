'use strict';
// Observed on this G32: discrete, independent of the intensity (15).
// Never put this point through the normalized EQ or legacy Surround paths.
const fs=require('fs'), path=require('path');
const C=require('./controls');
const names=['Студия','Концертный зал','Сцена','Кинотеатр','Лаундж'];
const valid=n=>Number.isInteger(n) && n>=0 && n<names.length;
const protectedKeys=[2,3,4,5,6,7,8,9,10,11,12,15];
function inspect(index) {
    const get=k=>index['sink:1:'+k];
    const p=get(37);
    if(get(14) || !p || !valid(p.value))return null;
    const values=protectedKeys.map(k=>get(k)&&get(k).value);
    const complete=values.every((v,i)=>Number.isInteger(v)&&Math.abs(v)<=(protectedKeys[i]===15?2:10));
    return {id:p.value, guard:complete?values.join(','):null};
}
const same=(a,b)=>!!a && !!b && a.id===b.id && a.guard!==null && a.guard===b.guard;
const pair=p=>p&&valid(p.from)&&valid(p.to)&&p.from!==p.to;

function primary(rows) {
    if(!Array.isArray(rows))throw Error('missing');
    const points=rows.map(p=>({kind:'sink',entity:1,key:p.type,value:p.value}));
    const index=C.index(points), state=inspect(index);
    if(!state || !state.guard)throw Error('missing');
    return {points,index,state,scopes:['sink:1'],errors:[],primaryOnly:true};
}
async function snapshot(audio) {
    const reply=await audio.call(audio.command,'getListMainSinkSoundProperties',{sinkID:1});
    return primary(reply.listSoundProperties);
}

// Check the profile on the same reply as every read/check/rollback of a
// control. Legacy bindings on a different output need a separate check.
function guard(audio,profile) {
    if(!valid(profile))throw Error('missing');
    return async rows=>{
        const shot=rows ? primary(rows) : await snapshot(audio);
        if(shot.state.id!==profile)throw Error('external');
        return shot.index;
    };
}

class History {
    constructor(dir) {
        this.file=path.join(dir,'bmw-profile-v1.json');
        this.last=null;
        try {
            const data=JSON.parse(fs.readFileSync(this.file,'utf8'));
            if(data!==null&&!pair(data))throw Error('Invalid profile history');
            this.last=data;
        } catch(e) { if(e.code!=='ENOENT')throw e; }
    }
    save(p) {
        if(p!==null&&!pair(p))throw Error('Invalid profile pair');
        const temp=this.file+'.tmp', fd=fs.openSync(temp,'w',0o600);
        try {fs.writeFileSync(fd,JSON.stringify(p));fs.fsyncSync(fd);}
        finally {fs.closeSync(fd);}
        fs.renameSync(temp,this.file);
        this.last=p;
    }
    previous(id) {
        const p=this.last;
        if(!p)return null;
        if(p.to===id)return p.from;
        return p.from===id && valid(p.fallback) && p.fallback!==id ? p.fallback : null;
    }
}

async function change(audio,history,base,target,allowed) {
    if(!base || !pair({from:base.id,to:target}) || !base.guard || !history ||
        !audio.command || audio.writing || audio.reading || !allowed())throw Error('blocked');
    const before=history.last;
    const read=async()=>{
        if(!allowed())throw Error('interrupted');
        const shot=await snapshot(audio);
        if(!allowed())throw Error('interrupted');
        return shot.state;
    };
    const write=value=>{
        if(!valid(value)||!allowed())throw Error('interrupted');
        return audio.call(audio.command,'setMainSinkSoundProperty',
            {sinkID:1,soundProperty:{type:37,value}});
    };
    let armed=false, sent=false;
    const expected={id:target,guard:base.guard};
    audio.writing=true;
    try {
        if(!same(await read(),base))throw Error('external');
        // A rejected second command must not hide the successful first one's undo.
        const pending={from:base.id,to:target};
        const prior=history.previous(base.id);
        if(valid(prior))pending.fallback=prior;
        try { history.save(pending); armed=true; }
        catch(e) { throw Error('storage'); }
        const current=await read();
        if(!allowed()||!same(current,base))throw Error('external');
        sent=true;
        await write(target);
        // Wait for propagation. A third value indicates a competing native edit.
        for(const delay of [0,30,60,90,180]){
            if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
            const live=await read();
            if(same(live,expected)){
                await new Promise(resolve=>setTimeout(resolve,180));
                const confirmed=await read();
                if(same(confirmed,expected) && allowed()){
                    if(valid(prior)){
                        // The durable pending record already covers this transition.
                        try { history.save({from:base.id,to:target}); }
                        catch(e) { audio.note(e); }
                    }
                    return confirmed;
                }
                throw Error('unstable');
            }
            if(!same(live,base))throw Error('external');
        }
        throw Error('unconfirmed');
    } catch(e) {
        let restored=!sent;
        if(sent && allowed()){
            // Even a timeout can follow a successful write. Never overwrite another profile.
            try {
                const live=await read();
                if(live.id===target && allowed()){
                    await write(base.id);
                    if(same(await read(),base)){
                        await new Promise(resolve=>setTimeout(resolve,180));
                        restored=same(await read(),base);
                    }
                }
                // Still seeing the old value after a timeout does not rule out a late
                // command. Keep the saved return pair and avoid reporting success.
            } catch(ignore) { restored=false; }
        }
        if(armed && restored)history.save(before);
        if(sent)throw Error(restored?'original':'unconfirmed');
        throw e;
    } finally { audio.writing=false; }
}
module.exports={names,valid,inspect,same,History,change,guard,snapshot};
