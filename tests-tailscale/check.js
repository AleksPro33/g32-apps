'use strict';
// A virtual host / clock / status service. Real application, layout, fonts and GPU draw calls.
const assert=require('assert'), fs=require('fs'), path=require('path'),vm=require('vm');
const Emitter=require('events'),root=path.resolve(process.argv[2]),out=process.env.G32_PREVIEW;
const disk=n=>path.join(root,n);
const tree=JSON.parse(fs.readFileSync(disk('mgu-app.json'))).tree;
assert.strictEqual(tree,'iteriodev_tailscale@1.2.4');
const asset=n=>disk(tree+'/'+n);
const kit=n=>require(asset('renderer/'+n));
const design=JSON.parse(fs.readFileSync(asset('renderer/screens.json')));
for(const n of ['npm-shrinkwrap.json','package.json'])assert.strictEqual(require(asset(n)).version,'1.2.4');
const hosts={home:new Emitter(),rename:new Emitter()};
let wall=1000000,tick=5000,host,ui,poll,gpu,loggedOut=0,disconnected=0,login=0;
let file={state:'online'},mtime=wall;
const waiting=[],noop=()=>{};
class Renderer extends Emitter {connect(){gpu=this;this.emit('ready');}}
class Screen extends Emitter {
    constructor(g,design) { super();ui=this;this.project={states:design.screens};this.pages={}; }
    bindHosts(){}
    _soon(){}
    set(n,opts){return kit('screenapp').ScreenApp.prototype.set.call(this,n,opts);}
    setImage(key,img){this.qr=img;}
}
const api={
    status:()=>new Promise((resolve,reject)=>waiting.push({resolve,reject})),
    login:()=>{login++;},disconnect:()=>{disconnected++;},logout:()=>{loggedOut++;}
};
const mocks={path,util:require('util'),fs:{
    statSync:f=>({mtime:new Date(mtime)}), appendFileSync:noop,writeFileSync:noop,
    readFileSync:f=>f.endsWith('screens.json')?JSON.stringify(design):JSON.stringify(file)
},'./tsapi.js':api,'./qr.js':{qrRgba:()=>({w:1,h:1,data:Buffer.alloc(4)})},
'./frontccu.js':{watchController:noop},'./online-host.js':{createHost:h=>{host=h;}},
'/stand/renderer/screenapp.js':{ScreenApp:Screen},'/stand/renderer/kit/renderd.js':{RenderClient:Renderer},
'/stand/renderer/kit/record.js':{makeImage:()=>({}),dropImage:noop}};
const code=fs.readFileSync(disk('src/main.js'),'utf8');
vm.runInNewContext(code,{__dirname:'/stand/javascript',require:n=>{assert(mocks[n],n);return mocks[n];},
    process:{getuid:()=>0,hrtime:()=>[Math.floor(tick/1000),tick%1000*1000000]},
    Date:class extends Date{static now(){return wall;}},console:{error:noop},
    setInterval:(fn,ms)=>{assert.strictEqual(ms,500);poll=fn;}});
host.onReady({getByName:n=>hosts[n],closeState:()=>Promise.resolve()});
const flush=()=>new Promise(r=>setImmediate(r));
const show=()=>{ui.st=ui.project.states[0];ui.emit('show','home');};
const at=n=>ui.st.components.find(c=>c.name===n).opts;
const title=t=>assert.strictEqual(at('stateText').text,t);
const advance=async n=>{wall+=n;tick+=n;poll();await flush();};
const answer=async s=>{assert.strictEqual(waiting.length,1);waiting.shift().resolve(s);await flush();};
const tap=async n=>{ui.emit('event',n);await flush();};
const running={BackendState:'Running',Self:{ID:'lab',DNSName:'g32-lab',Online:true},Version:'1.104.6'};
const capture=name=>{
    const rendered=JSON.parse(JSON.stringify(ui.project));
    rendered.states[0].components.find(c=>c.name==='homeFrame').opts.sub='BMW G32 · СТЕНД';
    const png=kit('gpu').renderPng(rendered,0,'id7');
    assert(png.length>10000);
    if(out)fs.writeFileSync(path.join(out,'tailscale-'+name+'.png'),png);
};
(async()=>{
    show();await flush();await advance(2100);await advance(2100);
    assert.strictEqual(waiting.length,1);
    await answer(running);title('В СЕТИ');capture('online');
    mtime=wall-60000;await advance(2100);await answer(running);
    assert(at('homeFrame').chips[2][0].includes('Адрес получен'));
    assert(at('reach2').text.includes('изменено 1 мин'));capture('unchanged');
    for (const [state,label] of [['searching','Поиск'],['connecting','Подключение'],['trust-needed','Доверие iPhone'],
            ['busy','Занято'],['error','Ошибка'],['unknown','Неизвестно']]) {
        mtime=wall;file={state};await advance(2100);await answer(running);
        title('В СЕТИ');assert(at('homeFrame').chips[2][0].includes(label));
        if(state==='trust-needed')capture('trust');
    }
    file={state:'online'};
    await tap('logout');assert.strictEqual(at('logoutBtn').kind,'danger');
    hosts.home.emit('focus',{focus:false});hosts.home.emit('focus',{focus:true});await flush();
    await answer(running);await tap('logout');assert.strictEqual(loggedOut,0);
    wall-=3000;await advance(500);assert.notStrictEqual(at('logoutBtn').kind,'danger');
    await answer(running);await tap('logout');await advance(2100);
    await answer(Object.assign({},running,{Self:{Online:false,ID:'another'}}));
    title('ВНЕ СЕТИ');await tap('logout');assert.strictEqual(loggedOut,0);
    await advance(2100);ui.emit('closed','hmi');ui.st=null;show();
    await answer({BackendState:'Starting'});title('ПРОВЕРКА');
    await answer(running);title('В СЕТИ');
    await advance(2100);await advance(4600);title('НЕТ ОТВЕТА');
    await answer({BackendState:'NeedsMachineAuth'});title('ЖДЁМ ОДОБРЕНИЯ');capture('approval');
    await advance(2100);waiting.shift().reject({code:'ETIMEDOUT'});await flush();
    assert(at('stateSub').text.includes('истекло'));capture('timeout');
    file=null;await advance(2100);await answer({BackendState:'NeedsLogin',AuthURL:'fixture'});
    assert(ui.qr);assert(at('homeFrame').chips[2][0].includes('Нет данных'));
    await advance(2100);await answer(running);assert(!ui.qr);assert.strictEqual(at('linkText').text,'');
    await tap('action');assert.strictEqual(disconnected,1);assert.strictEqual(loggedOut,0);
    await answer({BackendState:'Stopped'});title('ОТКЛЮЧЕНО');
    await tap('logout');gpu.emit('close');gpu.emit('ready');await flush();await answer(running);
    await tap('logout');assert.strictEqual(loggedOut,0);
    await tap('logout');assert.strictEqual(loggedOut,1);
    await answer({BackendState:'NeedsLogin'});assert.strictEqual(login,0);
    await advance(2100);await advance(6100);await answer(running);title('НЕТ ОТВЕТА');
    host.onHidden();await advance(8000);assert.strictEqual(waiting.length,0);
    console.log('Tailscale 1.2.4: 6 Uplink states, unchanged lease, old sessions, time jump, QR, sign-out confirmation, GPU and 5 screens OK');
})().catch(e=>{console.error(e);process.exitCode=1;});
