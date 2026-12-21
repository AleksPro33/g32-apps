'use strict';
// A single user-selected vehicle. Never search another app's data or write to an
// unmarked drive. A digest detects accidental damage; it is not proof of origin.
const fs=require('fs'), path=require('path'), crypto=require('crypto');
const {validData}=require('./transfer-schema');
const fileName='comfort-g32-v1.json', sides=['driver','passenger'];
const digest=b=>crypto.createHash('sha256').update(JSON.stringify(b)).digest('hex');
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const exact=(x,names)=>object(x)&&Object.keys(x).length===names.split('|').length&&
    names.split('|').every(k=>Object.prototype.hasOwnProperty.call(x,k));
const fail=key=>{throw Error(key);};

function pack(data,auto,missing){
    const body={format:'g32-comfort/1',created:Date.now(),auto,missing,data};
    return parse(JSON.stringify({body,sha256:digest(body)}));
}
function parse(raw){
    let b;
    try{b=JSON.parse(raw);}catch(e){fail('corrupt');}
    if(!exact(b,'body|sha256')||!exact(b.body,'auto|created|data|format|missing')||
        b.body.format!=='g32-comfort/1'||typeof b.body.auto!=='boolean'||
        !Number.isSafeInteger(b.body.created)||b.body.created<=0||b.body.created>8640000000000000||
        !validData(b.body.data)||!exact(b.body.missing,'driver|passenger')||
        !sides.every(k=>typeof b.body.missing[k]==='boolean'&&(!b.body.missing[k]||!b.body.data.exit[k]))||
        b.sha256!==digest(b.body))fail('corrupt');
    return b;
}
function readSmall(file){
    const stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.size<1||stat.size>65536)fail('corrupt');
    const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
    try{
        const st=fs.fstatSync(fd);
        if(!st.isFile()||st.dev!==stat.dev||st.ino!==stat.ino||st.size!==stat.size)fail('changed');
        const buf=Buffer.alloc(st.size+1);
        let n=0;
        while(n<buf.length){
            const r=fs.readSync(fd,buf,n,buf.length-n,null);
            if(!r)break;
            n+=r;
        }
        if(n!==st.size)fail('changed');
        return buf.toString('utf8',0,n);
    }finally{fs.closeSync(fd);}
}
function same(x,y){
    if(x===y)return true;
    if(Array.isArray(x))return Array.isArray(y)&&x.length===y.length&&x.every((v,i)=>same(v,y[i]));
    if(!object(x)||!object(y))return false;
    const keys=Object.keys(x);
    return keys.length===Object.keys(y).length&&keys.every(k=>
        Object.prototype.hasOwnProperty.call(y,k)&&same(x[k],y[k]));
}
// The old live protocol exposes exit flags only. Trust the optional persistent
// snapshot only when the profile and both flags agree with the live service.
function capture(state,file){
    const s=state.seats, ambient=state.ambient&&state.ambient.settings;
    const auto=state.settings&&state.settings.easyExit;
    const data={ambient,memories:s.memories,exit:{driver:null,passenger:null}};
    if(!validData(data)||typeof auto!=='boolean'||!s.exit||
        !sides.every(k=>typeof s.exit[k]==='boolean'))fail('invalid');
    let positions=s.g32Restore===1?s.exitPositions:null;
    if(!positions&&sides.some(k=>s.exit[k])){
        try{
            const d=JSON.parse(readSmall(file));
            if(d.settings&&d.settings.easyExit===auto&&same(d.memories,s.memories)&&same(d.ambient,ambient)&&
                !d.room&&d.pre&&!d.pre.driver&&!d.pre.passenger)positions=d.exit;
        }catch(e){/* Read permission is optional. Do not invent positions. */}
    }
    if(positions&&validData({ambient,memories:s.memories,exit:positions})&&
        sides.every(k=>!!positions[k]===s.exit[k]))data.exit=positions;
    return pack(data,auto,{driver:s.exit.driver&&!data.exit.driver,passenger:s.exit.passenger&&!data.exit.passenger});
}
function info(b,copy){
    const x=b.body,d=x.data,t=new Date(x.created);
    const two=n=>('0'+n).slice(-2);
    return {when:two(t.getDate())+'.'+two(t.getMonth()+1)+'.'+t.getFullYear()+' '+two(t.getHours())+':'+two(t.getMinutes()),
        driver:d.memories.driver.filter(Boolean).length,passenger:d.memories.passenger.filter(Boolean).length,
        exits:sides.filter(k=>d.exit[k]).length,missing:sides.filter(k=>x.missing[k]).length,auto:x.auto,copy};
}
function mounted(table,root){
    const candidates=[];
    String(table).split('\n').forEach(line=>{
        const parts=line.split(/\s+/);
        if(!/^\/dev\/sd[a-z]+\d*$/.test(parts[0])||!parts[1]||!parts[3])return;
        const mount=parts[1].replace(/\\([0-7]{3})/g,(_,n)=>String.fromCharCode(parseInt(n,8)));
        if(path.resolve(mount)!==mount||mount.indexOf(root+'/')!==0)return;
        const dir=path.join(mount,'G32-Comfort');
        try{
            const st=fs.lstatSync(dir);
            if(!st.isDirectory()||fs.realpathSync(dir)!==dir||fs.statSync(mount).dev!==st.dev)return;
            candidates.push({dir,device:parts[0],dev:st.dev,ino:st.ino,rw:parts[3].split(',').includes('rw')});
        }catch(e){/* Not an opted-in volume. */}
    });
    if(candidates.length>1)fail('multiple');
    return candidates[0]||null;
}
function usb(){
    let table;
    try{table=fs.readFileSync('/proc/mounts','utf8');}catch(e){return null;}
    return mounted(table,'/media');
}
function read(dir){
    try{return parse(readSmall(path.join(dir,fileName)));}
    catch(e){if(e.code==='ENOENT')return null;throw e;}
}
function write(dir,b,guard){
    const file=path.join(dir,fileName),temp=file+'.'+crypto.randomBytes(8).toString('hex')+'.tmp';
    guard();
    const fd=fs.openSync(temp,'wx',0o600);
    let renamed=false;
    try{
        try{
            if(!fs.fstatSync(fd).isFile())fail('storage');
            fs.writeFileSync(fd,JSON.stringify(b));fs.fsyncSync(fd);
        }finally{fs.closeSync(fd);}
        guard();
        if(parse(readSmall(temp)).sha256!==b.sha256)fail('storage');
        fs.renameSync(temp,file);renamed=true;
        guard();
        const d=fs.openSync(dir,'r');
        try{fs.fsyncSync(d);}finally{fs.closeSync(d);}
        if(read(dir).sha256!==b.sha256)fail('storage');
    }finally{
        if(!renamed)try{guard();fs.unlinkSync(temp);}catch(e){/* never clean up on a replacement volume */}
    }
}
function create(dir,find=usb){
    function load(){
        const local=read(dir);
        let drive=null,external=null,issue='';
        try{
            drive=find();
            if(drive)external=read(drive.dir);
        }catch(e){if(!local)throw e;issue='usb';}
        const b=local||external;
        const mirrored=!!(local&&external&&external.sha256===local.sha256);
        if(local&&external&&!mirrored)issue='usb';
        return {b,local,drive,external,issue,info:b?info(b,mirrored?'Приложение + USB':local?'Приложение':'USB · только своя флешка'):null};
    }
    function put(b,old){
        const prev=read(dir);
        if((prev&&prev.sha256)!==(old.local&&old.local.sha256))fail('changed');
        const drive=old.drive;
        if(!prev&&old.external)fail('usbOnly');
        // Prevent overwriting a valuable profile with a newly installed, empty one.
        if(prev&&sides.some(k=>prev.body.data.memories[k].some((v,i)=>v&&!b.body.data.memories[k][i])||
            (prev.body.data.exit[k]&&!b.body.data.exit[k])))fail('loss');
        write(dir,b,()=>{});
        let issue=old.issue;
        if(drive&&!issue){
            function check(){
                if(!drive.rw||!same(find(),drive))fail('usb');
            }
            try{
                check();
                const current=read(drive.dir);
                if(current&&(!prev||current.sha256!==prev.sha256))fail('usb');
                write(drive.dir,b,check);
            }catch(e){issue='usb';}
        }
        return issue;
    }
    return {load,put};
}
module.exports={capture,create,info,parse,readSmall,mounted,fileName,same};
