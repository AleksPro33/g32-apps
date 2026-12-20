'use strict';
// Older services can show slots and disable automation. No local copy of saved positions
// is persisted. Reads never start a job. Only this client's recall can request STOP.
const net=require('net');
const {SOCKET,side,AXES}=require('./comfort-probe');
const {time}=require('./parking');
const owners=['driver','passenger'];
const primary=['SLV','SHV','LNV','SNV','KHV'];
const validCounter=n=>Number.isInteger(n)&&n>=8192&&n<=57344;
const object=o=>!!o&&typeof o==='object'&&!Array.isArray(o);
function available(s,key){
    const value=side(s,key);
    return value.state==='ok'&&primary.every(k=>validCounter(value.drives[k]));
}
function target(p,driver,wheel){
    if(!object(p)||!primary.some(k=>validCounter(p[k])))return false;
    return Object.keys(p).every(k=>{
        if(k!=='wheel')return AXES.includes(k)&&validCounter(p[k]);
        const w=p.wheel;
        return driver&&wheel&&object(w)&&Object.keys(w).length===2&&
            [w.HGT,w.LEN].every(v=>Number.isInteger(v)&&v>0&&v<65535);
    });
}
function read(state,seat){
    const s=state.seats,auto=state.settings.easyExit,slots=s.memories[seat];
    if(typeof auto!=='boolean'||typeof s.wheel!=='boolean'||typeof s.roomOut!=='boolean'||
        !owners.every(k=>typeof s.exit[k]==='boolean'&&typeof s.pre[k]==='boolean')||
        !Array.isArray(slots)||slots.length!==3||!slots.every(p=>p===null||object(p))||
        s.moving===undefined||s.job===undefined||s.jobSeat===undefined)throw Error('state');
    const ready=available(s,seat),both=owners.every(k=>available(s,k));
    // Original service has neither field. Never downgrade a partial reply.
    const legacy=s.g32Guard!==1;
    if(typeof state.parked!=='boolean'||(!legacy&&(s.seatMemory!==true||typeof s.stationary!=='boolean'||
            typeof s.stopUnconfirmed!=='boolean')))
        throw Error('capabilities');
    return {s,auto,slots,ready,both,legacy,parked:state.parked&&(legacy||s.stationary)};
}
function create(index,guard,changed,lock,parked){
    const seat=owners[index];
    let sock,timer,closed=false,raw='',sample=null,last=time(),poll=last;
    let slot=-1,arm=null,held=null,pending=null,note='',rev=0;
    function write(q){
        try{return sock.writable&&!sock.destroyed&&sock.write(JSON.stringify(q)+'\n');}
        catch(_){return false;}
    }
    function finish(msg,stop){
        const running=held&&held.sent;
        arm=held=null;rev++;
        if(running){
            lock.after=time()+1500;
            if(stop&&!write({op:'stop'})){lock.blocked=true;msg='Проверьте остановку кресла';}
        }
        note=msg;changed();
    }
    function lost(){
        if(closed)return;
        closed=true;clearInterval(timer);
        if(held&&held.sent)lock.blocked=true;
        sample=pending=null;
        finish('Связь с Comfort потеряна',true);
        if(sock)sock.destroy();
    }
    // Freeze the scope of each touch. A stop in traffic or a change to P
    // must never turn a seat-only recall into a column movement.
    const standing=()=>!!sample&&sample.parked&&parked();
    function parkingLost(){
        if((arm&&arm.full)||(held&&held.full))cancel();
    }
    function reason(kind){
        kind=kind||(held||arm||{}).kind;
        if(closed)return note;
        if(!sample||time()-last>550)return 'Ждём ответ Comfort';
        const {s,ready}=sample;
        const why=guard();
        if(why)return why;
        if(kind==='auto'&&sample.auto&&s.job===null&&s.moving===null&&s.jobSeat===null)return '';
        if((held&&held.full||arm&&arm.full)&&!standing())return 'Нужны P и 0 км/ч';
        if(s.stopUnconfirmed)return 'Остановка не подтверждена';
        if(s.failed!==null)return 'Проверьте привод';
        if(s.roomOut||s.pre.driver||s.pre.passenger)return 'Ожидается возврат кресла';
        if(!ready)return 'Нет данных положения';
        if(s.job!==null||s.moving!==null||s.jobSeat!==null){
            if(!(held&&held.sent&&ours(s)))return 'Занято другой регулировкой';
        }
        return '';
    }
    function ours(s){
        return s.job==='memory'&&s.jobSeat===seat&&
            (!s.moving||s.moving.seat===seat||(index===0&&s.moving.seat==='wheel'));
    }
    function signature(){
        return JSON.stringify([slot,sample.slots[slot],sample.s.exit,sample.auto,sample.s.wheel]);
    }
    function memoryOp(full){
        if(!sample)return null;
        return full&&standing()&&!sample.legacy?'memory':null;
    }
    function allowed(kind){
        if(reason(kind)||pending)return false;
        const {auto,slots,s,both}=sample;
        const full=held?held.full:arm?arm.full:standing();
        if((kind==='save'||kind==='recall')&&!memoryOp(full))return false;
        if(kind==='save')return slot>=0;
        if(kind==='recall')return slot>=0&&target(slots[slot],!index,s.wheel);
        if(kind==='auto'&&auto)return true;
        if(!standing())return false;
        // Old services do not protect all automatic moves.
        // Leave existing settings alone unless the user explicitly turns auto off.
        if(sample.legacy)return kind==='auto'&&auto;
        if(kind==='exit')return !auto;
        return kind==='auto'&&(auto||(both&&s.exit.driver&&s.exit.passenger));
    }
    function view(){
        const why=reason(),s=sample&&sample.s;
        const message=held?(held.sent?'Отпустите для остановки':held.kind==='recall'?'Удерживайте для вызова':
            time()-held.start>=1200?'Отпустите для подтверждения':'Удерживайте 1,2 секунды'):'';
        const full=held?held.full:arm?arm.full:standing();
        return {rev,full,legacy:!!(sample&&sample.legacy),slot,slots:sample?sample.slots.map(Boolean):[null,null,null],
            wheel:!!(s&&full&&!index&&s.wheel),auto:sample?sample.auto:null,
            exits:owners.map(k=>s?s.exit[k]:null),arm:arm&&arm.kind,
            save:allowed('save'),recall:allowed('recall'),exit:allowed('exit'),toggle:allowed('auto'),
            message:why||message||note||(sample&&sample.legacy?'Для автоматики нужен Comfort 0.6.15':
                !full?'Нужны P и 0 км/ч':'Проверьте свободное место перед движением')};
    }
    function select(id){
        if(closed||pending||held)return;
        arm=null;note='';rev++;
        if(/^preset-slot-[012]$/.test(id))slot=Number(id.slice(-1));
        else{
            const kind=id.slice(7);
            if(['save','exit','auto'].includes(kind)&&allowed(kind))
                arm={kind,full:standing(),signature:signature(),at:time()};
        }
    }
    function press(key,revision,full){
        if(held||revision!==rev||typeof full!=='boolean'||(full&&!standing())||
            (arm&&arm.full!==full))return false;
        const kind=key==='hold-recall'&&!arm?'recall':key==='hold-confirm'&&arm?arm.kind:null;
        if((kind==='save'||kind==='recall')&&!memoryOp(full))return false;
        if(!kind||!allowed(kind)||(arm&&(arm.signature!==signature()||time()-arm.at>15000)))return false;
        held={kind,full,start:time(),signature:signature(),sent:0,seen:false};
        note='';changed();return true;
    }
    function cancel(){
        if(arm||held)finish(held&&held.sent?'Запрошена остановка':'Отменено',true);
    }
    function valid(){
        return !reason()&&held.signature===signature()&&time()>=held.start;
    }
    function release(){
        if(!held)return;
        const kind=held.kind,age=time()-held.start;
        if(kind==='recall'||!arm||time()-arm.at>15000||age<1200||age>5000||!valid()||!allowed(kind)||last<held.start+500)
            return cancel();
        // Changes to shared slots and door automation require an actual up event.
        const op=memoryOp(held.full);
        if(kind==='save'&&!op)return cancel();
        const q=kind==='auto'?{op:'set',settings:{easyExit:!sample.auto}}:
            kind==='exit'?{op:'exit',seat,save:true}:{op,seat,slot,save:true};
        pending={kind,at:time(),memory:JSON.stringify([slot,sample.slots[slot]]),auto:sample.auto,exit:sample.s.exit[seat]};
        lock.after=time()+2500;
        if(!write(q))return lost();
        finish('Запрос отправлен',false);
    }
    function check(dispatch){
        if(arm&&(time()-arm.at>15000||reason()||arm.signature!==signature()))return cancel();
        if(!held)return;
        if(!valid())return cancel();
        const age=time()-held.start;
        if(held.kind!=='recall'){if(age>5000)cancel();return;}
        if(!held.sent){
            if(age>1000)return cancel();
            if(!dispatch||age<500||last<held.start+200)return;
            const op=memoryOp(held.full);
            if(!op||!allowed('recall'))return cancel();
            held.sent=time();
            if(!write({op,seat,slot,save:false}))return lost();
            changed();
        }else if(time()-held.sent>=8000||(!held.seen&&time()-held.sent>=1100)){
            finish(held.seen?'Лимит времени · запрошен стоп':'Вызов не подтверждён',true);
        }
    }
    function receive(line){
        let next;
        try{next=read(JSON.parse(line).state,seat);}catch(_){return lost();}
        if(sample&&sample.legacy!==next.legacy)return lost();
        if(sample&&(JSON.stringify(sample.slots)!==JSON.stringify(next.slots)||
            sample.auto!==next.auto||JSON.stringify(sample.s.exit)!==JSON.stringify(next.s.exit)))rev++;
        sample=next;last=time();
        const s=sample.s;
        if(held&&held.sent){
            if(ours(s)&&s.moving&&s.moving.seat==='wheel'&&(!held.full||!standing())){
                lock.blocked=true;
                return finish('Проверьте остановку руля',true);
            }
            if(ours(s))held.seen=true;
            else if(s.job!==null||s.moving!==null||s.jobSeat!==null){
                lock.blocked=true;
                return finish('Другая регулировка',false);
            }else if(held.seen)return finish('Проверьте положение',false);
        }
        if(pending){
            const ok=pending.kind==='auto'?sample.auto!==pending.auto:
                pending.kind==='exit'?!pending.exit&&s.exit[seat]:
                target(sample.slots[slot],!index,s.wheel)&&
                JSON.stringify([slot,sample.slots[slot]])!==pending.memory;
            if(ok){note='Данные Comfort обновлены';pending=null;}
        }
        check();
    }
    function tick(){
        const now=time();
        if(now<last||now-last>950)return lost();
        if(pending&&now-pending.at>2500){note='Запись не подтверждена';pending=null;changed();}
        check(true);
        if(now-poll>=250&&sample){
            poll=now;
            if(!write({op:'get'}))lost();
        }
    }
    try{
        sock=net.createConnection(SOCKET);sock.setEncoding('utf8');
        sock.on('error',lost);sock.on('close',lost);sock.on('end',lost);
        sock.on('data',chunk=>{
            if(closed)return;
            raw+=chunk;
            if(raw.length>65536)return lost();
            let n;
            while(!closed&&(n=raw.indexOf('\n'))>=0){
                const line=raw.slice(0,n);raw=raw.slice(n+1);receive(line);
            }
        });
        timer=setInterval(tick,40);
    }catch(_){lost();}
    function close(){
        if(closed)return;
        closed=true;clearInterval(timer);
        cancel();sample=pending=null;
        try{sock.end();const t=setTimeout(()=>sock.destroy(),250);sock.once('close',()=>clearTimeout(t));}
        catch(_){sock.destroy();}
    }
    return {view,press,release,cancel,select,close,parkingLost};
}
module.exports={create};
