'use strict';
const net=require('net');
const {SOCKET,side}=require('./comfort-probe');
const verified=require('./drive-policy');
const {time}=require('./parking');
const SEATS=['driver','passenger'];
// Layout order only. A physical direction is never inferred from a counter.
const AXES=['SLV','SHV','LNV','SNV','KHV'];
const PREHOLD=180, FIRST=350, LIMIT=600, QUIET=400, COOLDOWN=1500;
const note={
    returning:'Ожидается возврат кресла',
    unsafe:'Проверка условий не пройдена', lost:'Нет связи с Comfort', busy:'Кресло занято',
    invalid:'Нет данных привода', fault:'Ошибка привода', changed:'Другая регулировка',
    timeout:'Нет ответа Comfort', stop:'Запрошена остановка', uncertain:'Остановка не подтверждена',
    released:'Касание отменено', limit:'Лимит удержания', idle:'', wait:'Удерживайте кнопку',
    sent:'Команда отправлена', active:'Команда принята блоком', waiting:'Ждём ответ блока кресла', legacy:'Команда в Comfort'
};
function create(options){
    const {guard,changed}=options;
    const clock=options.clock||time;
    const open=options.connect||(path=>net.createConnection(path));
    let current=null, after=0, message='idle', blocked=false, feedback=null;
    // Keep only the outcome of the last gesture. Never persist Hall readings.
    function result(j,reason){
        if(!j.sent){
            if(reason==='released')return j.valid?'Короткое касание · без команды':'Отпущено до ответа Comfort';
            return reason==='timeout'?'Comfort не ответил до старта':note[reason];
        }
        if(reason==='timeout')return j.reported?'Прервались данные Comfort':'Нет ответа после команды';
        if(reason==='lost')return 'Связь с Comfort потеряна';
        if(reason==='released'||reason==='limit'){
            if(j.shifted)return 'Показание датчика изменилось';
            return j.reported?'Движение заявлено · без изменения':'Движение не подтверждено';
        }
        return note[reason];
    }
    function status(){
        return {running:!!current,direction:current?current.direction:0,
            message:note[message],cooldown:clock()<after,blocked,feedback};
    }
    function finish(reason,foreign){
        const j=current;
        if(!j)return;
        current=null;
        clearTimeout(j.timer);
        message=reason||'released';
        if(j.sent){
            after=clock()+COOLDOWN;
            if(foreign||reason==='lost'||reason==='timeout'||reason==='fault'||reason==='invalid')blocked=true;
        }
        // STOP is service-wide. Never stop a different seat or an automatic job.
        // No reconnect on failure, no queued follow-up gesture.
        if(j.sock){
            if(j.sent&&!foreign&&!j.sock.destroyed&&j.sock.writable){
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
        feedback={index:j.index,axis:j.axis,text:result(j,reason||'released'),
            outcome:reason||'released',sent:j.sent,reported:!!j.reported,shifted:!!j.shifted};
        changed();
    }
    function check(j){
        if(current!==j)return false;
        const now=clock();
        let safe=false;
        try{safe=guard(j.index,j.axis)===true;}catch(_){/* guard unavailable */}
        if(!safe||now<j.start){finish('unsafe');return false;}
        if(!j.sent&&now-j.start>=FIRST){finish('timeout');return false;}
        if(j.sent&&now-j.when>=LIMIT){finish('limit');return false;}
        if(j.sent&&now-j.last>=QUIET){finish('timeout');return false;}
        return true;
    }
    function tick(j){
        if(!check(j))return;
        const t=clock();
        if(!j.sent&&t-j.start>=PREHOLD&&j.valid){
            if(!j.sock.writable||j.sock.destroyed)return finish('lost');
            j.sent=true;j.when=t;j.last=t;message='sent';
            const payload={op:'jog',seat:j.seat,axis:j.axis,dir:j.dir};
            try{
                if(!j.sock.write(JSON.stringify(payload)+'\n'))return finish('lost');
            }catch(_){return finish('lost');}
            changed();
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
        if(s.roomOut||(s.pre&&(s.pre.driver||s.pre.passenger)))return finish('returning');
        if(s.moving!==null){
            if(!j.sent)return finish('busy',true);
            if(!s.moving||s.moving.seat!==j.seat||s.moving.axis!==j.axis)return finish('changed',true);
        }
        if(typeof parked!=='boolean')return finish('invalid');
        if(s.failed!==null||s.stopUnconfirmed)return finish('fault');
        let values;
        try{values=side(s,j.seat);}catch(_){return finish('invalid');}
        if(values.state!=='ok'||!Number.isInteger(values.drives[j.axis]))return finish('invalid');
        if(!check(j))return;
        const reading=values.samples[j.axis];
        const good=s.g32Guard!==1||(reading&&reading.at&&!reading.error);
        if(!j.sent){
            j.baseline=good?values.drives[j.axis]:null;
            j.at=reading&&reading.at;
        }
        j.valid=true;
        if(j.sent){
            if(good&&j.baseline!==null&&(!reading||reading.at>j.at)&&values.drives[j.axis]!==j.baseline)j.shifted=true;
            if(!s.moving)return finish('released');
            const phase=s.moving.phase;
            if(phase==='accepted')j.reported=true;
            j.last=clock();
            const status=phase==='pending'?'waiting':phase==='accepted'?'active':phase==='stopping'?'stop':'legacy';
            if(message!==status){message=status;changed();}
        }
    }
    function press(index,axis,direction){
        if(current){finish('released');return false;}
        if(blocked||clock()<after||![0,1].includes(index)||!AXES.includes(axis)||![1,-1].includes(direction))return false;
        const seat=SEATS[index],sign=verified[seat][axis];
        if(![1,-1].includes(sign))return false;
        try{if(guard(index,axis)!==true)return false;}catch(_){return false;}
        const j=current={seat,index,axis,direction,dir:sign*direction,start:clock(),sent:false,valid:false};
        feedback=null;message='wait';
        try{
            const socket=j.sock=open(SOCKET);
            const lost=()=>{if(current===j)finish('lost');};
            socket.on('error',lost);socket.on('end',lost);socket.on('close',lost);
            socket.setEncoding('utf8');
            let line='';
            socket.on('data',chunk=>{
                if(current!==j)return;
                if(line.length+chunk.length>65536)return finish('invalid');
                line+=chunk;
                let end;
                while(current===j&&(end=line.indexOf('\n'))>=0){
                    const frame=line.slice(0,end);line=line.slice(end+1);
                    parse(j,frame);
                }
            });
            tick(j);
        }catch(_){finish('lost');return false;}
        changed();return current===j;
    }
    return {press,status,release:()=>finish('released'),cancel:()=>finish('unsafe')};
}
function allowed(index,axis){
    return [0,1].includes(index)&&AXES.includes(axis)&&[1,-1].includes(verified[SEATS[index]][axis]);
}
module.exports={create,allowed,AXES:Object.freeze(AXES)};
