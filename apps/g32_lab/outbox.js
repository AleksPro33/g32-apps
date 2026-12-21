'use strict';
// Local only. Sequences belong to one installation/pairing. A frozen payload
// must survive rotation, a lost reply and a restart without changing its seq.
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const active=new Map();
const MAX=16*1024*1024,COUNT=2048,BATCH=512*1024,INDEX=512*1024;
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const validHash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const uint=n=>Number.isSafeInteger(n)&&n>=0;
const directory=dir=>path.join(dir,'lab-outbox-v1');
const object=h=>'object-'+h+'.json';
const owned=name=>name==='index.json'||name==='write.tmp'||/^object-[a-f0-9]{64}\.json$/.test(name);
function check(ok){if(!ok)throw Error('Invalid Lab archive');}
function read(file,max){
    const st=fs.lstatSync(file);
    check(st.isFile()&&st.size<=max);
    return fs.readFileSync(file,'utf8');
}
function remove(file){
    try{fs.unlinkSync(file);}catch(e){if(e.code!=='ENOENT')throw e;}
}
function put(folder,name,text){
    const tmp=path.join(folder,'write.tmp');
    remove(tmp);
    fs.writeFileSync(tmp,text,{mode:384,flag:'wx'});
    fs.renameSync(tmp,path.join(folder,name));
}

// Explicit projections: no arbitrary files, extra object fields or settings.
// Nested lists are numeric or enumerated and checked by the local validators.
function pick(src,keys){
    const dst={};
    for(const k of keys.split(' '))dst[k]=src[k];
    return dst;
}
function sources(dir){
    const health=require('./health'),drive=require('./recorder'),inspection=require('./inspection');
    const journal=require('./journal'),targets=require('./targets');
    const list=new Map();
    function add(kind,i,name,max,decode){
        list.set(kind+i,()=>{
            let text;
            try{text=read(path.join(dir,name),max);}
            catch(e){if(e.code==='ENOENT')return [];throw e;}
            return decode(JSON.parse(text)).map(data=>{
                const id=kind==='inspection'?hash(JSON.stringify(data)):kind==='zones'?'current':String(data.id);
                return {kind,id,data};
            });
        });
    }
    for(let i=0;i<health.PAGES;i++)add('health',i,'lab-health-'+i+'.json',health.MAX,b=>{
        check(b.v===1&&Array.isArray(b.rows)&&b.rows.length&&b.rows.length<=health.SIZE);
        return b.rows.map((r,j)=>{
            check(health.valid(r,i)&&r.id%health.SIZE===j&&r.id===b.rows[0].id+j);
            return pick(r,'id at ms values');
        });
    });
    for(let i=0;i<drive.SLOTS;i++)add('drive',i,'lab-drive-'+i+'.json',drive.MAX,b=>{
        check(drive.valid(b,i));
        const r=pick(b,'version order id at ms counts events points');
        if(b.gaps)r.gaps=pick(b.gaps,'rows codes');
        r.summary=pick(b.summary,'distanceKm movingMs stoppedMs stops hardAccel hardBrake assessedMs maxKmh meanKmh');
        return [r];
    });
    add('inspection','','lab-inspections.json',65536,b=>{
        check(b.version===1&&Array.isArray(b.rows)&&b.rows.length<=240&&b.rows.every(inspection.valid));
        return b.rows.reverse().map(r=>pick(r,'kind at v changed'));
    });
    add('zones','','lab-climate-zones.json',2048,b=>{
        check(b.version===1&&Array.isArray(b.zones)&&b.zones.length<=4);
        const zones=b.zones.map((p,i)=>{
            const clean=targets.validZone(p,i);
            check(p===null||clean);
            return clean;
        });
        return [{version:1,zones}];
    });
    add('experiment','','g32-lab-v1.json',1024*1024,b=>{
        check(Array.isArray(b)&&b.length<=journal.KEEP&&b.every(journal.valid));
        return b.reverse().map(e=>{
            const r=pick(e,'version id pair elapsed state trace');
            r.steps=e.steps.map(p=>pick(p,'side first last from to choice good base'));
            if(e.pending!==undefined){
                check(e.pending&&['L','R','-'].includes(e.pending.side)&&uint(e.pending.from)&&e.pending.from<=e.elapsed);
                r.pending=pick(e.pending,'side from');
            }
            return r;
        });
    });
    return list;
}
const size=queue=>queue.reduce((n,row)=>n+row[1],0);
function restore(folder){
    let text;
    try{text=read(path.join(folder,'index.json'),INDEX);}
    catch(e){
        if(e.code!=='ENOENT')throw e;
        check(!fs.readdirSync(folder).some(n=>owned(n)&&n!=='write.tmp'));
        return {archive:crypto.randomBytes(16).toString('hex'),ack:0,base:0,lost:0,issued:0,queue:[],seen:{}};
    }
    const raw=text.slice(65);
    check(text.slice(0,65)===hash(raw)+'\n');
    const s=JSON.parse(raw);
    check(typeof s.archive==='string'&&/^[a-f0-9]{32}$/.test(s.archive)&&uint(s.ack)&&uint(s.base)&&
        uint(s.issued)&&uint(s.lost)&&s.ack<=s.base&&Array.isArray(s.queue)&&s.queue.length<=COUNT&&
        s.issued<=s.base+s.queue.length&&s.queue.every(a=>Array.isArray(a)&&validHash(a[0])&&uint(a[1]))&&
        size(s.queue)<=MAX&&s.seen&&typeof s.seen==='object');
    return s;
}
function open(dir){
    dir=path.resolve(dir);
    check(!active.has(dir));
    const folder=directory(dir),files=sources(dir),bad=new Set();
    try{fs.mkdirSync(folder,448);}catch(e){if(e.code!=='EEXIST')throw e;}
    check(fs.lstatSync(folder).isDirectory());
    let state=restore(folder),closed=false,scanning=null;
    const filename=h=>path.join(folder,object(h));
    function save(next){
        const raw=JSON.stringify(next);
        check(Buffer.byteLength(raw)+65<=INDEX);
        put(folder,'index.json',hash(raw)+'\n'+raw);
        state=next;
    }
    // Publish the index only after all referenced objects exist. Reclaim
    // detached objects only after publication, also after a crash mid-commit.
    function reclaim(names){
        const keep=new Set(state.queue.map(a=>object(a[0])));
        for(const n of names)if(owned(n)&&n!=='index.json'&&!keep.has(n)){
            try{remove(path.join(folder,n));}catch(_){bad.add('cleanup');}
        }
    }
    if(!fs.existsSync(path.join(folder,'index.json')))save(state);
    reclaim(fs.readdirSync(folder));
    function update(key){
        const created=[],stale=[];
        try{
            const rows=files.get(key)();
            const prev=state.seen[key]||{},seen={};
            const queue=state.queue.slice();
            for(const row of rows){
                const data=JSON.stringify(row),h=hash(data),bytes=Buffer.byteLength(data);
                check(bytes<=BATCH-256);
                const id=row.id;
                if(seen[id]===h)continue;
                check(!seen[id]);
                seen[id]=h;
                if(prev[id]===h)continue;
                // Only unpublished revisions may be coalesced. The id stays
                // stable when a delayed sample moves a bucket's start back.
                const p=queue.findIndex((a,j)=>state.base+j+1>state.issued&&a[0]===prev[id]);
                put(folder,object(h),data);
                created.push(object(h));
                if(p<0)queue.push([h,bytes]);
                else{stale.push(object(queue[p][0]));queue[p]=[h,bytes];}
            }
            if(created.length){
                let bytes=size(queue),dropped=0;
                while(queue.length>COUNT||bytes>MAX){
                    const a=queue.shift();
                    stale.push(object(a[0]));bytes-=a[1];dropped++;
                }
                save(Object.assign({},state,{queue,base:state.base+dropped,lost:state.lost+dropped,
                    seen:Object.assign({},state.seen,{[key]:seen})}));
                if(stale.length)reclaim(stale);
            }
            bad.delete(key);
        }catch(_){
            bad.add(key);
            if(created.length)reclaim(created);
        }
    }
    function scan(){
        if(scanning)return scanning;
        const keys=Array.from(files.keys());
        scanning=new Promise(resolve=>{
            function next(){
                if(closed||!keys.length){scanning=null;resolve();return;}
                update(keys.shift());
                setImmediate(next);
            }
            setImmediate(next);
        });
        return scanning;
    }
    function drop(n,confirmed){
        const base=state.base+n,old=state.queue.slice(0,n);
        save(Object.assign({},state,{base,queue:state.queue.slice(n),
            ack:confirmed?base:state.ack,lost:state.lost+(confirmed?0:n)}));
        reclaim(old.map(a=>object(a[0])));
    }
    function payload(entry){
        const h=entry[0];
        try{
            const raw=read(filename(h),BATCH);
            check(Buffer.byteLength(raw)===entry[1]&&hash(raw)===h);
            return JSON.parse(raw);
        }catch(e){if(e.code&&e.code!=='ENOENT')throw e;}
        // Recreate a damaged copy only when the canonical source still has
        // exactly the same bytes. Never issue a newer snapshot under this seq.
        for(const key of Object.keys(state.seen)){
            const prev=state.seen[key];
            if(!Object.keys(prev).some(id=>prev[id]===h))continue;
            let rows;
            try{rows=files.get(key)();}
            catch(e){if(e.code)throw e;bad.add(key);break;}
            for(const row of rows){
                const raw=JSON.stringify(row);
                if(hash(raw)===h){
                    put(folder,object(h),raw);
                    return row;
                }
            }
        }
        return null;
    }
    function batch(){
        check(!closed);
        const items=[];
        let bytes=192;
        while(items.length<128&&items.length<state.queue.length){
            const entry=state.queue[items.length],seq=state.base+items.length+1;
            if(bytes+entry[1]+32>BATCH)break;
            const row=payload(entry);
            if(row){
                items.push(Object.assign({seq},row));
                bytes+=entry[1]+32;
            }else{
                if(items.length)break;
                bad.add('payload');
                drop(1,false);
            }
        }
        const last=state.base+items.length;
        if(items.length&&last>state.issued)save(Object.assign({},state,{issued:last}));
        return {archive:state.archive,ack:state.ack,lost:state.lost,items};
    }
    function ack(seq){
        if(closed||!uint(seq)||seq>state.issued)return false;
        if(seq<=state.ack)return true;
        if(seq<=state.base)save(Object.assign({},state,{ack:seq}));
        else drop(seq-state.base,true);
        return true;
    }
    function close(){
        if(!closed){closed=true;active.delete(dir);}
    }
    active.set(dir,update);
    const stats=()=>({pending:state.queue.length,lost:state.lost,damaged:bad.size});
    return {scan,batch,ack,stats,close};
}
function changed(dir,kind,index=''){
    const update=active.get(path.resolve(dir));
    if(update)update(kind+index);
}
function forget(dir){
    dir=path.resolve(dir);
    if(active.has(dir))return false;
    const folder=directory(dir);
    try{
        if(!fs.lstatSync(folder).isDirectory())return false;
        for(const name of fs.readdirSync(folder))if(owned(name))remove(path.join(folder,name));
        if(!fs.readdirSync(folder).length)fs.rmdirSync(folder);
        return true;
    }catch(e){return e.code==='ENOENT';}
}
function savedStats(dir){
    const folder=directory(path.resolve(dir));
    if(!fs.existsSync(folder))return {pending:0,damaged:0,lost:0};
    check(fs.lstatSync(folder).isDirectory());
    const state=restore(folder);
    return {pending:state.queue.length,damaged:0,lost:state.lost};
}
module.exports={open,changed,forget,savedStats};
