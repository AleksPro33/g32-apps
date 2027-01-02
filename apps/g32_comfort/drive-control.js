'use strict';
const net=require('net');
const {SOCKET,side,isolated}=require('./comfort-probe');
const verified=require('./drive-policy');
const {time}=require('./parking');
const SEATS=['driver','passenger'];
// Layout order only. A physical direction is never inferred from a counter.
const AXES=['SLV','SHV','LNV','LKV','SNV','KHV','STV','LBV'];
// IterioDev Seats 1.6.10 uses 300 ms jog/refresh intervals. A renewal
// here also requires new matching evidence since the previous jog.
const PREHOLD=180, FIRST=350, QUIET=400, COOLDOWN=1500;
// Extra time only for proof that UP cancelled a pending session before MOVE.
// The ordinary motor STOP acknowledgement deadline stays at 1500 ms.
const CANCEL_LIMIT=6000;
// Both Comfort versions end a drive after 25 s. Count from touch-down,
// before the first jog, so a held button cannot renew past that deadline.
const HOLD_MAX_MS=25000;
const PERIOD=300, POLL_LEAD=120;
const note={
    returning:'Ожидается возврат кресла',
    unsafe:'Проверка условий не пройдена', lost:'Нет связи с Comfort', busy:'Кресло занято',
    invalid:'Нет данных привода', fault:'Ошибка привода', refused:'Блок кресла отклонил команду', changed:'Другая регулировка',
    timeout:'Нет ответа Comfort', stop:'Запрошена остановка', uncertain:'Остановка не подтверждена',
    released:'Касание отменено', limit:'Отпустите стрелку', idle:'', wait:'Удерживайте кнопку',
    sent:'Команда отправлена', active:'Команда принята блоком', waiting:'Ждём ответ блока кресла', legacy:'Команда в Comfort'
};
function create(options){
    const {guard,changed}=options;
    const clock=options.clock||time;
    const open=options.connect||(path=>net.createConnection(path));
    let current=null, stopping=null, sequence=0, after=0, message='idle', blocked=false, feedback=null;
    let recheck=null;
    const refusedUntil=new Map();
    const key=(seat,axis,dir)=>seat+' '+axis+' '+dir;
    function refused(index,axis,direction){
        const seat=SEATS[index],dir=verified[seat][axis]*direction;
        return clock()<(refusedUntil.get(key(seat,axis,dir))||0);
    }
    function matches(j,f){
        return !!j&&!!f&&f.seat===j.seat&&f.axis===j.axis&&f.dir===j.dir&&f.moveNrc===0x22;
    }
    // Keep only the outcome of the last gesture. Never persist Hall readings.
    function result(j,reason){
        if(!j.sent){
            if(reason==='released')return j.valid?'Короткое касание · удерживайте стрелку':'Отпущено до ответа Comfort';
            return reason==='timeout'?'Comfort не ответил до старта':note[reason];
        }
        if(reason==='timeout')return j.reported?'Прервались данные Comfort':'Нет ответа после команды';
        if(reason==='lost')return 'Связь с Comfort потеряна';
        if(reason==='released'||reason==='limit'){
            if(j.shifted)return '';
            return j.reported?'Положение не изменилось по данным кресла':'Движение не подтверждено';
        }
        return note[reason];
    }
    function status(){
        return {running:!!current,direction:current?current.direction:0,
            message:note[message],uncertain:message==='uncertain',
            awaitingCancel:!!stopping&&clock()-stopping.stopAt>=COOLDOWN,
            cooldown:!!stopping||clock()<after,stopping:!!stopping,blocked,recheck:!!recheck,feedback,
            recent:!!feedback&&clock()-feedback.at<2400};
    }
    // Called only for a new passive status after an addressed STOP.
    // An idle status alone can never clear a failed or missing STOP.
    function verifyIdle(sample){
        if(!recheck||stopping||current||clock()<after||sample.state!=='snapshot')return false;
        if(!sample.scopedIdle||sample.inhibit){
            const f=sample.manualRefusal;
            if(!f||sample.inhibit!=='fault'||f.isolated!==true||f.moveNrc!==0x22)return false;
            if(!matches(recheck.refusal?recheck:recheck.previous,f))return false;
        }
        const side=sample.sides[recheck.index],axis=recheck.axis;
        if(!side||side.state!=='ok'||!Number.isInteger(side.drives[axis]))return false;
        const reading=side.samples&&side.samples[axis];
        if(!reading||reading.error||!Number.isSafeInteger(reading.at)||
            reading.at<recheck.since||reading.at>Date.now())return false;
        recheck=null;blocked=false;message='idle';feedback=null;
        return true;
    }
    // Neither a successful write nor an idle snapshot acknowledges STOP.
    function completeStop(j,ack,failure){
        if(stopping!==j)return;
        stopping=null;
        clearTimeout(j.stopTimer);
        const elapsed=clock()-j.stopAt;
        const addressed=ack&&ack.id===j.id&&ack.seat===j.seat&&ack.axis===j.axis&&ack.dir===j.dir&&elapsed>=0;
        const cancelled=addressed&&j.waitCancel&&!j.reported&&!j.sawRefusal&&!blocked&&elapsed<CANCEL_LIMIT&&
            ack.result==='rest'&&ack.notStarted===true;
        const valid=addressed&&(elapsed<COOLDOWN||cancelled);
        const local=valid&&j.refusal&&ack.result==='refusedStopped'&&
            ['refused','released','timeout','limit','unsafe'].includes(j.cause)&&
            Number.isSafeInteger(ack.sampleAt)&&ack.sampleAt>=j.sentWall&&ack.sampleAt<=Date.now();
        if(cancelled){
            after=0;message='idle';
            feedback.text='Отпущено до старта · удерживайте стрелку';
            feedback.at=clock();
        }else if(local){
            blocked=true;
            refusedUntil.set(key(j.seat,j.axis,j.dir),clock()+6000);
            recheck={index:j.index,seat:j.seat,axis:j.axis,dir:j.dir,since:ack.sampleAt,refusal:true};
        }else if(!valid||j.sawRefusal||(ack.result!=='confirmed'&&ack.result!=='rest')){
            blocked=true;
            message='uncertain';
        }else if(j.cause==='timeout'&&ack.result==='confirmed'){
            recheck={index:j.index,axis:j.axis,since:j.stopWall,previous:j.previous};
        }else if(j.quick&&ack.result==='confirmed'&&!blocked){
            after=0;
            message='idle';
        }
        j.sock.destroy();
        changed();
        const result=cancelled?'notStarted':local?'refusedStopped':valid&&['confirmed','rest','uncertain'].includes(ack.result)?ack.result:
            failure||(elapsed>=COOLDOWN?'late':'invalid');
        const state=recheck?'recheck':blocked?'blocked':after===0?'ready':'rest';
        if(options.onStop)try{options.onStop(elapsed,state,j.cause,result);}catch(_){}
    }
    function stopReply(j,line){
        let packet;
        try{packet=JSON.parse(line);}catch(_){return completeStop(j,null);}
        if(packet&&packet.jogStopG32)return completeStop(j,packet.jogStopG32);
        const s=packet&&packet.state&&packet.state.seats;
        if(s&&s.moving&&s.moving.phase==='accepted')j.reported=true;
        const own=s&&j.refusal&&s.g32Refusal===1&&matches(j,s.failed)&&!s.failed.isolated;
        if(own)j.sawRefusal=true;
        if(!s||s.g32JogAck!==1||s.stopUnconfirmed!==false||s.job!==null||
            (s.failed!==null&&!own&&!(j.refusal&&isolated(s)&&!matches(j,s.failed)))||
            s.jobSeat!=null||(s.moving&&(s.moving.seat!==j.seat||s.moving.axis!==j.axis))||
            ((j.refusal||j.cause==='timeout')&&(s.g32Guard!==1||s.roomOut||(s.pre&&(s.pre.driver||s.pre.passenger))||
                (s.sampleError&&s.sampleError[j.seat]&&s.sampleError[j.seat][j.axis])))){
            completeStop(j,null,'conflict');
        }
    }
    function finish(reason,foreign,releasedByUser){
        const j=current;
        if(!j)return;
        current=null;
        clearTimeout(j.timer);
        clearTimeout(j.deadline);
        message=reason||'released';
        if(j.sent){
            after=clock()+COOLDOWN;
            if(foreign||reason==='lost'||reason==='timeout'||reason==='fault'||reason==='invalid'||reason==='refused')blocked=true;
        }
        // Legacy STOP is service-wide. Never retry or queue a new gesture.
        if(j.sock){
            if(j.sent&&j.scoped&&!foreign&&!j.sock.destroyed&&j.sock.writable){
                stopping=j;
                j.cause=reason||'released';
                j.quick=!!releasedByUser;
                j.stopAt=clock();
                // Service sampleAt uses the same MGU wall clock. Keep all
                // deadlines on the monotonic clock, even across a time change.
                if(j.cause==='timeout')j.stopWall=Date.now();
                j.waitCancel=j.quick&&j.cause==='released'&&!j.reported&&!blocked;
                j.stopTimer=setTimeout(()=>completeStop(j,null,'missing'),j.waitCancel?CANCEL_LIMIT:COOLDOWN);
                message='stop';
                try{
                    j.sock.write(JSON.stringify({op:'stopJogG32',id:j.id,seat:j.seat,axis:j.axis,dir:j.dir})+'\n');
                }catch(_){completeStop(j,null,'write');}
            }else if(j.sent&&!foreign&&!j.sock.destroyed&&j.sock.writable){
                try{
                    const timer=setTimeout(()=>j.sock.destroy(),120);
                    j.sock.once('close',()=>clearTimeout(timer));
                    j.sock.end('{"op":"stop"}\n',()=>j.sock.destroy());
                    if(!reason||reason==='released')message='stop';
                }catch(_){j.sock.destroy();message='uncertain';blocked=true;}
            }else{
                j.sock.destroy();
                if(j.sent&&!foreign){message='uncertain';blocked=true;}
            }
        }
        feedback={index:j.index,axis:j.axis,text:result(j,reason||'released'),at:clock(),
            outcome:reason||'released',sent:j.sent,reported:!!j.reported,shifted:!!j.shifted};
        if(options.onGesture)options.onGesture(j.seat,j.axis,j.dir,clock()-j.start,feedback);
        changed();
    }
    function check(j){
        if(current!==j)return false;
        const now=clock();
        let safe=false;
        try{safe=guard(j.index,j.axis)===true;}catch(_){/* guard unavailable */}
        if(!safe||now<j.start){finish('unsafe');return false;}
        if(!j.sent&&now-j.start>=FIRST){finish('timeout');return false;}
        if(now-j.start>=HOLD_MAX_MS){finish('limit');return false;}
        if(j.sent&&now-j.last>=QUIET){finish('timeout');return false;}
        return true;
    }
    function send(j,payload){
        if(current!==j)return false;
        try{
            if(j.sock.writable&&!j.sock.destroyed&&j.sock.write(JSON.stringify(payload)+'\n'))
                return current===j;
        }catch(_){/* Never retry a failed or buffered write. */}
        finish('lost');
        return false;
    }
    function tick(j){
        if(!check(j))return;
        const t=clock();
        if(!j.sent&&t-j.start>=PREHOLD&&j.valid){
            if(!j.sock.writable||j.sock.destroyed)return finish('lost');
            j.sent=true;j.last=t;j.renew=t+PERIOD;message='sent';
            j.payload={op:'jog',seat:j.seat,axis:j.axis,dir:j.dir};
            if(j.scoped){j.payload.op='jogG32';j.payload.id=j.id;}
            if(j.refusal){j.payload.refusal=1;j.sentWall=Date.now();}
            if(!send(j,j.payload))return;
            changed();
        }else if(j.sent){
            // 0.6.13 does not answer jog directly. Read its current state on
            // this connection before repeating. Newer services push updates.
            if(!j.guarded&&!j.polled&&t>=j.renew-POLL_LEAD){
                j.polled=true;
                if(!send(j,{op:'get'}))return;
            }
            if(t>=j.renew&&j.match&&t-j.last<PERIOD){
                j.match=false;j.polled=false;j.renew=t+PERIOD;
                if(!send(j,j.payload))return;
            }
        }
        if(current===j)j.timer=setTimeout(()=>tick(j),20);
    }
    function parse(j,line){
        let s,parked;
        try{
            const data=JSON.parse(line).state;
            s=data.seats;parked=data.parked;
            if(!s||s.job===undefined||s.moving===undefined)throw Error();
        }catch(_){return finish('invalid');}
        if(s.job!==null||s.jobSeat!=null)return finish('busy',true);
        if(s.moving!==null){
            if(!j.sent)return finish('busy',true);
            if(!s.moving||s.moving.seat!==j.seat||s.moving.axis!==j.axis)return finish('changed',true);
        }
        if(s.roomOut||(s.pre&&(s.pre.driver||s.pre.passenger)))return finish('returning');
        if(typeof parked!=='boolean')return finish('invalid');
        if(s.stopUnconfirmed)return finish('fault');
        let values;
        try{values=side(s,j.seat);}catch(_){return finish('invalid');}
        if(values.state!=='ok'||!Number.isInteger(values.drives[j.axis]))return finish('invalid');
        const reading=values.samples[j.axis];
        if(j.valid&&j.guarded!==(s.g32Guard===1))return finish('invalid');
        j.guarded=s.g32Guard===1;
        const scoped=j.guarded&&s.g32JogAck===1;
        if(j.valid&&j.scoped!==scoped)return finish('invalid');
        if(!j.valid)j.scoped=scoped;
        const refusal=scoped&&s.g32Refusal===1;
        if(j.valid&&j.refusal!==refusal)return finish('invalid');
        j.refusal=refusal;
        if(j.scoped&&s.stopUnconfirmed!==false)return finish('invalid');
        if(reading&&reading.error)return finish('fault');
        if(s.failed!==null){
            if(j.sent&&j.refusal&&matches(j,s.failed)&&!s.failed.isolated){
                j.sawRefusal=true;
                return finish('refused');
            }
            if(!isolated(s)||matches(j,s.failed))return finish('fault');
            if(!j.sent)j.previous=s.failed;
        }
        if(!check(j))return;
        const good=!j.guarded||(reading&&reading.at);
        if(!j.sent){
            j.baseline=good?values.drives[j.axis]:null;
            j.at=reading&&reading.at;
        }
        j.valid=true;
        if(j.sent){
            if(good&&j.baseline!==null&&(!reading||reading.at>j.at)&&values.drives[j.axis]!==j.baseline)j.shifted=true;
            if(!s.moving)return finish('released');
            const phase=s.moving.phase;
            if(phase==='stopping')return finish('released');
            if(j.guarded?phase!=='pending'&&phase!=='accepted':phase!==undefined)return finish('invalid');
            if(j.reported&&phase==='pending')return finish('invalid');
            if(phase==='accepted')j.reported=true;
            j.last=clock();j.match=true;
            const status=phase==='pending'?'waiting':phase==='accepted'?'active':'legacy';
            if(message!==status){message=status;changed();}
        }
    }
    function press(index,axis,direction){
        if(current){finish('released');return false;}
        if(stopping||blocked||clock()<after||![0,1].includes(index)||!AXES.includes(axis)||![1,-1].includes(direction))return false;
        const seat=SEATS[index],sign=verified[seat][axis];
        if(![1,-1].includes(sign)||refused(index,axis,direction))return false;
        try{if(guard(index,axis)!==true)return false;}catch(_){return false;}
        const j=current={id:++sequence,seat,index,axis,direction,dir:sign*direction,start:clock(),sent:false,valid:false};
        // Independent of the repeat timer. Status packets cannot extend this gesture.
        j.deadline=setTimeout(()=>{if(current===j)finish('limit');},HOLD_MAX_MS);
        feedback=null;message='wait';
        try{
            const socket=j.sock=open(SOCKET);
            const lost=()=>{if(current===j)finish('lost');else if(stopping===j)completeStop(j,null,'lost');};
            socket.on('error',lost);socket.on('end',lost);socket.on('close',lost);
            socket.setEncoding('utf8');
            let line='';
            socket.on('data',chunk=>{
                if(current!==j&&stopping!==j)return;
                if(line.length+chunk.length>65536)return stopping===j?completeStop(j,null):finish('invalid');
                line+=chunk;
                let end;
                while((current===j||stopping===j)&&(end=line.indexOf('\n'))>=0){
                    const frame=line.slice(0,end);line=line.slice(end+1);
                    if(stopping===j)stopReply(j,frame);
                    else parse(j,frame);
                }
            });
            tick(j);
        }catch(_){finish('lost');return false;}
        changed();return current===j;
    }
    return {press,status,verifyIdle,refused,release:()=>finish('released',false,true),cancel:()=>finish('unsafe')};
}
function allowed(index,axis){
    return [0,1].includes(index)&&AXES.includes(axis)&&[1,-1].includes(verified[SEATS[index]][axis]);
}
module.exports={create,allowed,AXES:Object.freeze(AXES)};
