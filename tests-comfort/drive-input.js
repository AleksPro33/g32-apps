'use strict';
// Exercise the staged app via the kit's actual gesture dispatcher. All
// transport and vehicle data are synthetic, no vehicle socket can be opened.
const assert=require('assert'),path=require('path');
const {headUnit}=require('../kit/tools/hu-stub');
const {bench,payload}=require('./drive');
const stage=process.env.TEST_APP||path.resolve(__dirname,'../dist/g32_comfort');
const app=id=>require(path.join(stage,'source/javascript',id));
const b=bench(),msg=payload();
const probe=app('comfort-probe');
let sample={state:'idle',wait:0};
probe.create=change=>({
    snapshot:()=>sample,clear(){sample={state:'idle',wait:0};},
    start(){sample=Object.assign({age:0,wait:0},{state:'snapshot',sides:['driver','passenger'].map(k=>probe.side(msg.state.seats,k))});change();}
});
app('drive-control').create=b.driver.create;
process.env.MGU_RENDERER='software';
const hu=headUnit(stage,{dataDir:__dirname, image(){throw Error('Unexpected image');}});
const d=hu.display;
hu.ctx.signals={loadConfig:()=>null,async watch(){return {available:true,shutdown(){}};}};
hu.ui.isVisible=n=>n==='MAIN';
hu.ui.onFocus=()=>{};hu.ui.hasFocus=()=>true;
hu.ctx.onPanic=()=>{};
d.place={scale:1,ox:0,oy:0,x:0,w:1600,h:650,full:true};
const errors=[];
hu.log.error=(...args)=>errors.push(args.join(' '));
let words=[],frame;
const canvas=hu.ctx.canvas;
hu.ctx.canvas=(w,h)=>{
    const r=canvas(w,h);
    const text=Object.getPrototypeOf(r).text;
    words=[];
    r.text=function(s){words.push(s);return text.apply(this,arguments);};
    return r;
};
hu.ui.image=(name,r)=>{frame=r;d.pageTargets=r.targets;};
function preview(){
    const out=process.env.INPUT_PREVIEW;
    if(!out)return;
    const cv=new (app('kit/canvas').Canvas)(1600,520).clear('#070e18');
    app('kit/record').play(frame.words(),cv);
    cv.text('СТЕНД    /    ПРОВЕРКА КАСАНИЙ',55,27,22,'#76dfde',{font:'label',literal:true});
    require('fs').writeFileSync(out,cv.png());
}
const target=k=>d.pageTargets.find(t=>t.key===k);
const fire=(phase,t)=>{assert(t);d._touch(phase,t.x+t.w/2,t.y+t.h/2);assert.deepStrictEqual(errors,[]);};
function tap(key){
    const t=target(key);assert(t,key+' missing '+d.pageTargets.map(t=>t.key));
    fire(1,t);fire(3,t);hu.loopFn();
}
async function run(){
    hu.start();await Promise.resolve();
    d.gpu={ready:true,native:true,touch:true,screen:{w:1920,h:720}};
    d.onTab(3);hu.loopFn();
    tap('service-open');
    tap('input-test');
    assert(words.includes('Команды креслу отключены'));
    assert(!target('preset-open')&&!target('hold-plus'));
    for(const seat of [0,1])for(let n=0;n<5;n++){
        tap('owner-'+seat);tap('axis-'+n);
        for(const key of ['check-plus','check-minus']){
            const t=target(key);
            fire(1,t);hu.loopFn();
            assert(words.some(w=>w.includes('нажато')));
            if(seat===1&&n===1&&key==='check-plus')preview();
            b.advance(1000);fire(3,t);hu.loopFn();
            assert(words.some(w=>w.includes('отпущено')));
        }
    }
    const test=target('check-plus');
    fire(1,test);d._touch(2,0,0);fire(3,test);hu.loopFn();
    assert(words.some(w=>w.includes('прервано')));
    assert.strictEqual(b.sockets.length,0);
    target('check-minus').run();hu.loopFn();
    assert(words.some(w=>w.includes('Коснитесь экрана')));
    assert.strictEqual(b.sockets.length,0);
    tap('manual-back');
    d.onTab(1);hu.loopFn();tap('owner-1');tap('axis-1');
    // DOWN inside an ordinary control repaints without launching a command.
    const before=frame.words().length, axis=target('axis-1');
    fire(1,axis);hu.loopFn();assert(frame.words().length>before);
    assert.strictEqual(b.sockets.length,0);fire(3,axis);hu.loopFn();
    const plus=target('hold-plus');
    assert(plus&&plus.x>1200);
    plus.run();hu.loopFn();
    assert(words.some(w=>w.includes('Коснитесь экрана')));
    assert.strictEqual(b.sockets.length,0);
    fire(1,plus);hu.loopFn();
    assert(d.touchTaken);assert(words.includes('Удерживайте кнопку'),words.join(' '));
    b.socket.data(msg);b.advance(200);hu.loopFn();
    assert.deepStrictEqual(b.socket.frames,[{op:'jog',seat:'passenger',axis:'SHV',dir:1}]);
    fire(3,plus);hu.loopFn();
    assert.deepStrictEqual(b.socket.frames[1],{op:'stop'});
    const locked=target('locked-plus');
    fire(1,locked);fire(3,locked);hu.loopFn();
    assert(words.includes('Дождитесь остановки'));
    assert.strictEqual(b.sockets.length,1);
    assert.strictEqual(b.socket.frames.length,2);
    b.advance(2000);
    for(const reason of ['returning','fault']){
        sample.inhibit=reason;tap('axis-1');
        assert(!target('hold-plus'));tap('locked-plus');
        assert.strictEqual(b.sockets.length,1);
        assert.strictEqual(b.socket.frames.length,2);
    }
    sample.state='expired';tap('axis-1');
    tap('locked-plus');
    assert(words.includes('Обновите данные кресел'));
    assert.strictEqual(b.sockets.length,1);
    sample.state='snapshot';sample.inhibit=null;tap('axis-1');
    Object.assign(msg.state.seats,{g32Guard:1,g32JogAck:1,stopUnconfirmed:false});
    const up=target('hold-plus');
    fire(1,up);b.socket.data(msg);b.advance(180);fire(3,up);hu.loopFn();
    assert(words.includes('Останавливаем кресло…'));
    const first=b.socket, stop=first.frames[1];
    assert.strictEqual(stop.op,'stopJogG32');
    tap('locked-plus');assert.strictEqual(b.sockets.length,2);
    b.advance(80);first.data({jogStopG32:Object.assign({},stop,{result:'confirmed'})});
    // ACK was delivered, the next frame still carries the old STOP lock.
    const down=target('locked-minus');
    fire(1,down);b.socket.data(msg);b.advance(180);
    assert.strictEqual(b.sockets.length,3,'new DOWN after ACK must use live readiness');
    assert.strictEqual(b.socket.frames[0].dir,-1);
    assert.strictEqual(b.socket.frames[0].id,stop.id+1);
    fire(3,down);
    b.socket.data({jogStopG32:Object.assign({},b.socket.frames[1],{result:'confirmed'})});
    hu.loopFn();assert(!words.includes('Останавливаем кресло…'));
    assert(!words.some(w=>w.includes('Кнопка недоступна')));
    console.log('Display + main: 20 dry gestures, slide, rotary click, touch, stop, cooldown and expiry OK');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
