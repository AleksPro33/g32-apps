'use strict';
const net=require('net'),crypto=require('crypto');
const parking=require('./parking'),files=require('./transfer-file');
const {SOCKET}=require('./comfort-probe');
const DATA='/var/opt/iteriodev-comfort/data.json';
const errors={
    corrupt:'Копия повреждена. Сохраните исходную службу.',
    invalid:'Данные Comfort неполные или не поддерживаются.',
    storage:'Ошибка записи или проверки. Не удаляйте исходные данные.',
    parking:'Нужны свежие данные о P и нулевой скорости.',
    busy:'Служба занята. Закройте «Сиденья» и дождитесь остановки.',
    occupied:'Профиль уже настроен. Данные не заменены.',
    old:'Для импорта нужна служба Comfort 0.6.16.',
    unavailable:'Служба Comfort недоступна.',
    changed:'Копия изменилась. Нажмите «Проверить копию».',
    multiple:'Подключите одну флешку с папкой G32-Comfort.',
    usbOnly:'Копия на USB. Извлеките флешку перед новой записью.',
    loss:'Сохранение отменено, чтобы не потерять позиции из копии.',
    uncertain:'Результат не подтверждён. Проверьте ячейки памяти.',
    offline:'Нет ответа Comfort. Проверьте службу.',
    usb:'Локальная копия есть. USB не подтверждён.',
    partial:'Не все позиции выхода прочитаны. Не удаляйте службу.'
};
function idle(state){
    if(!state||!state.seats)throw Error('invalid');
    const s=state.seats;
    if(state.parked!==true)throw Error('parking');
    if(s.moving!==null||s.job!==null||s.jobSeat!==null||s.failed!==null||s.stopUnconfirmed||
        s.roomOut!==false||!s.pre||s.pre.driver!==false||s.pre.passenger!==false)throw Error('busy');
}
function create(ctx,changed,isActive,options){
    const o=options||{},store=files.create(ctx.dataDir,o.usb);
    const park=o.park||parking.monitor(ctx.signals,invalid,parking.time,true);
    const connect=o.connect||(socket=>net.createConnection(socket));
    let current=null,job=null,opened=false,message='',tone='info';
    const active=()=>opened&&isActive();
    const parked=()=>active()&&park.status().ready;
    function notify(text,level){
        message=text;tone=level||'info';
        if(opened)changed();
    }
    function warn(key){notify(errors[key]||errors.storage,'warn');}
    function cancel(){
        const j=job;
        job=null;
        if(!j)return;
        clearTimeout(j.timer);
        if(j.socket)j.socket.destroy();
    }
    function invalid(){
        if(job){
            const key=job.sent?'uncertain':'parking';
            cancel();warn(key);
        }
    }
    function check(){
        if(!active()||job)return;
        current=null;
        try{
            current=store.load();
            if(current.info&&current.info.missing)return warn('partial');
            if(current.issue)return warn(current.issue);
            if(!current.b)return notify(current.drive?'USB найден. Копия будет записана в G32-Comfort.':'');
            if(!current.local)return notify('Копия с USB. Используйте только свою копию этой машины.','warn');
            notify(current.local&&!current.external?'Копия проверена в приложении. На USB она не подтверждена.':'Целостность копии проверена.','ok');
        }catch(e){warn(e.message);}
    }
    function open(){
        if(opened)return;
        opened=true;
        park.start();
        check();
    }
    function close(){
        opened=false;cancel();park.stop();current=null;message='';tone='info';
    }
    function request(restore){
        const v=view();
        if(!(restore?v.canRestore:v.canSave))return;
        const old=current;
        let id,socket;
        try{
            id=crypto.randomBytes(8).toString('hex');
            socket=connect(SOCKET);
        }catch(e){warn('offline');return;}
        const j=job={socket,sent:false};
        function fail(key){
            if(j!==job)return;
            cancel();warn(key);
        }
        const lost=()=>fail(j.sent?'uncertain':'offline');
        j.timer=setTimeout(lost,4000);
        let text='',phase='initial';
        socket.setEncoding('utf8');
        socket.on('error',lost);socket.on('end',lost);socket.on('close',lost);
        function onMessage(msg){
            if(!parked())throw Error(j.sent?'uncertain':'parking');
            if(phase==='ack'){
                if(msg.state)return; // unsolicited state push
                const reply=msg.restoreG32;
                if(!reply||reply.id!==id)return;
                if(reply.ok!==true)return fail(Object.prototype.hasOwnProperty.call(errors,reply.error)?reply.error:'uncertain');
                phase='verify';
                socket.write('{"op":"get"}\n');
                return;
            }
            const s=msg.state;
            idle(s);
            if(phase==='verify'){
                if(!s.settings||s.settings.easyExit!==false||!s.ambient||s.seats.g32Restore!==1||
                    !files.same(old.b.body.data,{memories:s.seats.memories,ambient:s.ambient.settings,exit:s.seats.exitPositions}))
                    return fail('uncertain');
                cancel();
                return notify(old.info.missing?'Перенесено частично. Настройте позиции выхода вручную.':
                    'Память и цвета восстановлены. Проверено по ответу службы.',old.info.missing?'warn':'ok');
            }
            if(!restore){
                const b=files.capture(s,o.sourceFile||DATA);
                if(!parked())throw Error('parking');
                cancel();
                current=null;
                const issue=store.put(b,old);
                current=store.load();
                if(!current.local||current.local.sha256!==b.sha256)throw Error('storage');
                if(current.info.missing)return warn('partial');
                if(issue||current.issue)return warn('usb');
                return notify('Копия сохранена и проверена. Память и цвета прочитаны.','ok');
            }
            if(s.seats.g32Restore!==1||s.seats.g32Guard!==1)throw Error('old');
            if(s.seats.stationary!==true)throw Error('parking');
            const fresh=store.load();
            if(!fresh.b||fresh.b.sha256!==old.b.sha256||!!fresh.local!==!!old.local)throw Error('changed');
            if(!parked()||!socket.writable||socket.destroyed)throw Error('parking');
            phase='ack';j.sent=true;
            socket.write(JSON.stringify({op:'restoreG32',id,data:fresh.b.body.data})+'\n');
        }
        socket.on('data',chunk=>{
            if(job!==j)return;
            text+=chunk;
            if(text.length>131072)return lost();
            try{
                while(job===j&&text.indexOf('\n')>=0){
                    const end=text.indexOf('\n');
                    if(end>65536)return lost();
                    const line=text.slice(0,end);text=text.slice(end+1);
                    onMessage(JSON.parse(line));
                }
            }catch(e){
                if(job===j)fail(j.sent?'uncertain':(e instanceof SyntaxError?'invalid':e.message));
                else if(!job&&active()){check();warn(e.message);}
            }
        });
        notify(restore?'Ожидаем подтверждение записи…':'Читаем настройки Comfort…');
    }
    function view(){
        const ready=!!parked(),enabled=!!(ready&&!job&&current);
        return {busy:!!job,parked:ready,canSave:enabled,canRestore:enabled&&!!current.b,
            message,tone,backup:current&&current.info};
    }
    return {open,close,check,view,save:()=>request(false),restore:()=>request(true)};
}
module.exports={create};
