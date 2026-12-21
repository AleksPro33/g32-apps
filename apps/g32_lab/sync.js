'use strict';
// A pull-only endpoint on the head unit loopback. Tailscale transports it.
// A local connection alone never authorizes access to a measurement.
const fs=require('fs'), path=require('path'), http=require('http'), crypto=require('crypto');
const condition=require('./kit/condition'), outbox=require('./outbox');
const PORT=18763, MAX=600*1024;
const tag=(key,prefix,body)=>crypto.createHmac('sha256',key).update(prefix).update(body).digest('hex');
const hex=s=>typeof s==='string' && /^[a-f0-9]{64}$/.test(s);
const valid=(s,expected)=>hex(s)&&crypto.timingSafeEqual(Buffer.from(s,'hex'),Buffer.from(expected,'hex'));
function create(bg,port=PORT){
    const file=path.join(bg.dataDir,'lab-sync-auth.json');
    let snapshot=null;
    let cfg={enabled:false,lastAt:0}, note='', failed=false, paused=false, session=null;
    try{
        const st=fs.lstatSync(file);
        if(!st.isFile()||st.size>512||(st.mode&63))throw Error();
        const c=JSON.parse(fs.readFileSync(file,'utf8'));
        if(c.v!==1||!hex(c.key)||typeof c.enabled!=='boolean'||!Number.isSafeInteger(c.lastAt)||c.lastAt<0)throw Error();
        cfg=c;
    }catch(e){if(e.code!=='ENOENT'){failed=true;note='Сбросьте привязку';}}
    function save(c){
        try{
            try{fs.unlinkSync(file+'.tmp');}catch(e){if(e.code!=='ENOENT')throw e;}
            fs.writeFileSync(file+'.tmp',JSON.stringify(c),{mode:384,flag:'wx'});
            fs.renameSync(file+'.tmp',file);
            cfg=c;return true;
        }catch(_){note='Не сохранены настройки';return false;}
    }
    function detach(s){
        const server=s.server;s.server=null;
        if(server){try{server.close();}catch(_){}}
        s.clients.forEach(c=>c.destroy());s.clients.clear();
        s.nonces.clear();s.offer=null;
    }
    function stop(){
        const s=session;session=null;
        if(!s)return;
        detach(s);
        if(s.box){snapshot=s.box.stats();s.box.close();}
        if(s.watch&&s.watch.shutdown)Promise.resolve().then(()=>s.watch.shutdown()).catch(()=>{});
    }
    function canServe(s){
        return session===s&&cfg.enabled&&!paused&&s.on&&s.ready&&!s.blocked;
    }
    function handle(s,req,res){
        const send=(n,msg,signature)=>{
            const headers={'Content-Type':'application/json','Cache-Control':'no-store','Connection':'close',
                'Content-Length':Buffer.byteLength(msg)};
            if(signature)headers['X-G32-Signature']=signature;
            res.writeHead(n,headers);res.end(msg);
        };
        const reject=n=>send(n,'{}');
        if(!canServe(s))return reject(503);
        const t=Date.now();
        if(req.method==='GET'&&req.url==='/v1/challenge'){
            for(const [k,v] of s.nonces)if(v<t||v>t+30000)s.nonces.delete(k);
            if(s.nonces.size>=32)return reject(429);
            const nonce=crypto.randomBytes(32).toString('hex');
            s.nonces.set(nonce,t+30000);
            return send(200,JSON.stringify({v:1,nonce}));
        }
        if(req.url!=='/v1/pull'||req.method!=='POST')return reject(404);
        const nonce=req.headers['x-g32-challenge'],signature=req.headers['x-g32-signature'];
        const expiry=s.nonces.get(nonce);
        s.nonces.delete(nonce);
        if(!expiry||t>expiry||expiry>t+30000||!hex(signature))return reject(403);
        const length=Number(req.headers['content-length']);
        if(!Number.isInteger(length)||length<2||length>512||req.headers['transfer-encoding'])return reject(400);
        let bytes=0,parts=[];
        req.on('data',d=>{bytes+=d.length;if(bytes>length)req.destroy();else parts.push(d);});
        req.on('end',()=>{
            if(!canServe(s)||bytes!==length||Date.now()>expiry)return reject(403);
            try{
                const raw=Buffer.concat(parts), key=Buffer.from(cfg.key,'hex');
                if(!valid(signature,tag(key,'g32/pull/1/'+nonce+'/',raw))){
                    note='Проверьте код сопряжения';return reject(403);
                }
                let msg;
                try{msg=JSON.parse(raw.toString('utf8'));}catch(_){return reject(400);}
                if(!msg||msg.v!==1||!hex(msg.client)||Object.keys(msg).sort().join()!=='ack,client,v')return reject(400);
                if(msg.ack!==null){
                    if(!s.offer||s.offer.archive!==msg.ack.archive||s.offer.seq!==msg.ack.seq)return reject(409);
                    if(!s.box.ack(msg.ack.seq))return reject(503);
                    s.offer=null;
                }
                const b=s.box.batch();
                const stat=s.box.stats();
                const data=JSON.stringify({v:1,archive:b.archive,ack:b.ack,lost:b.lost,
                    damaged:stat.damaged,items:b.items});
                if(Buffer.byteLength(data)>MAX)return reject(503);
                s.offer=b.items.length?{archive:b.archive,seq:b.items[b.items.length-1].seq}:null;
                note=b.items.length?'Передача на Mac':'Mac на связи';
                if(msg.ack!==null||!b.items.length)save(Object.assign({},cfg,{lastAt:Date.now()}));
                send(200,data,tag(key,'g32/reply/1/'+signature+'/',data));
            }catch(_){note='Ошибка очереди выгрузки';reject(503);}
        });
    }
    function refresh(s){
        if(session!==s)return;
        if(!canServe(s)){detach(s);return;}
        if(s.server)return;
        const server=s.server=http.createServer((req,res)=>{
            req.on('error',()=>{});
            res.on('error',()=>{});
            try{handle(s,req,res);}catch(_){res.destroy();}
        });
        server.maxConnections=6;
        server.setTimeout(8000);
        server.on('connection',socket=>{
            socket.on('error',()=>{});
            socket.setTimeout(8000);
            s.clients.add(socket);
            socket.once('close',()=>s.clients.delete(socket));
        });
        server.on('error',()=>{
            if(s.server!==server)return;
            detach(s);note='Порт недоступен. Повторите';
        });
        server.listen(port,'127.0.0.1',()=>{
            if(s.server!==server||!canServe(s)){server.close();return;}
            note='Ожидаем Mac mini';
        });
    }
    function start(){
        if(session||paused||!cfg.enabled||!cfg.key||failed)return;
        const s=session={clients:new Set(),nonces:new Map()};
        note='Чтение архива';
        try{
            snapshot=null;s.box=outbox.open(bg.dataDir);
            Promise.resolve(s.box.scan()).then(()=>{
                if(session!==s)return;
                s.ready=true;note='Ожидание питания ГУ';refresh(s);
            }).catch(()=>{if(session===s){stop();note='Ошибка чтения архива';}});
            const onService=code=>{
                if(session!==s)return;
                if(code==='offline'||code==='error'){s.blocked=true;s.on=false;note='Нет питания ГУ';refresh(s);}
                if(code==='online')s.blocked=false;
            };
            const handlers={powerStateDetailed:v=>{
                if(session!==s||s.blocked)return;
                s.on=condition.powerOn(v)===true;
                if(!s.on)note='Ожидание питания ГУ';
                refresh(s);
            }};
            Promise.resolve(bg.signals.watch('de.bmw.infotainment.lifecycle.lifecycle.Lifecycle',
                'Front',handlers,bg.log,{onService})).then(h=>{
                if(session!==s){if(h&&h.shutdown)return h.shutdown();return;}
                s.watch=h;
                if(!h||h.error||h.available===false)onService('offline');
            }).catch(()=>onService('error'));
        }catch(_){stop();note='Выгрузка недоступна';}
    }
    function enable(on){
        if(!cfg.key||typeof on!=='boolean'||paused||failed)return false;
        if(!on)stop();
        if(!save(Object.assign({},cfg,{enabled:on}))){
            if(!on){paused=true;note='Пауза только до перезапуска';}
            return false;
        }
        if(on)start();else note='Выгрузка на паузе';
        return true;
    }
    function pair(code){
        if(cfg.key||paused||failed||typeof code!=='string'||!/^\d{24}$/.test(code))return false;
        const key=crypto.createHash('sha256').update('g32-lab/v1/'+code).digest('hex');
        if(!save({v:1,key,enabled:true,lastAt:0}))return false;
        start();return true;
    }
    function forget(){
        stop();
        try{fs.unlinkSync(file);}catch(e){if(e.code!=='ENOENT'){note='Ошибка удаления привязки';failed=true;return false;}}
        cfg={enabled:false,lastAt:0};failed=false;snapshot=null;
        try{if(!outbox.forget(bg.dataDir))throw Error();}
        catch(_){note='Не очищена очередь';failed=true;return false;}
        note='Привязка удалена';return true;
    }
    function status(){
        let stats={pending:0,damaged:0,lost:0};
        try{
            if(session&&session.box)stats=session.box.stats();
            else if(cfg.key||failed)stats=snapshot||(snapshot=outbox.savedStats(bg.dataDir));
        }catch(_){stats={pending:'?',lost:'?',damaged:'?'};note='Очередь недоступна';}
        return Object.assign({},stats,{paired:!!cfg.key||failed,enabled:cfg.enabled&&!paused,
            lastAt:cfg.lastAt,note:note||(cfg.key?'Выгрузка на паузе':'Mac не подключён')});
    }
    if(bg.onPanic)bg.onPanic(on=>{
        paused=!!on;
        if(on){stop();note='Остановлено системой';}
        else {note='';start();}
    });
    start();
    return {status,pair,enable,forget,close:stop};
}
module.exports={create,PORT};
