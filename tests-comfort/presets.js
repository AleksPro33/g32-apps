'use strict';
// Run the staged display and controller with a clock and a fake service.
// No external socket or car data. Exercise real touch targets, not just methods.
const assert=require('assert'),path=require('path'),fs=require('fs'),vm=require('vm');
const EventEmitter=require('events');
const {payload}=require('./drive');
const dir=path.join(process.env.TEST_APP||path.resolve(__dirname,'../dist/g32_comfort'),'source/javascript');
const app=name=>require(path.join(dir,name));
const ui=app('interface'),{Recorder,play}=app('kit/record'),{Canvas}=app('kit/canvas');
const probe=app('comfort-probe');
const gallery=path.resolve(__dirname,'../preview/mgu-090');
if(!fs.existsSync(gallery))fs.mkdirSync(gallery);
function bench(i=0,auto=false,legacy=false){
    let now=1000,ready=true,panic,focus,sock;
    const time=()=>now, intervals=new Set(),logs=[];
    const state=payload().state,s=state.seats,key=i?'passenger':'driver';
    Object.assign(s,{seatMemory:true,stationary:true,jobSeat:null,wheel:true,roomOut:false,pre:{driver:false,passenger:false},
        exit:{driver:true,passenger:true},memories:{driver:[Object.assign({},s.pos.driver,{wheel:{HGT:555,LEN:888}}),null,null],
            passenger:[s.pos.passenger,null,null]}});
    if(legacy){delete s.stationary;delete s.seatMemory;}
    state.settings={easyExit:auto};
    function reply(){
        const data=JSON.stringify({state})+'\n';
        sock.emit('data',data.slice(0,27));sock.emit('data',data.slice(27));
    }
    function connect(p){
        assert.strictEqual(p,probe.SOCKET);
        sock=new EventEmitter();
        Object.assign(sock,{writable:true,setEncoding(){},destroy(){this.destroyed=true;},
            end(){this.writable=false;},write(line){
                const q=JSON.parse(line);
                if(q.op!=='get')logs.push(q);
                return true;
            }});
        return sock;
    }
    function load(name,mods){
        const m={exports:{}};
        vm.runInNewContext(fs.readFileSync(path.join(dir,name+'.js'),'utf8'),{module:m,
            require(id){assert(mods[id],id);return mods[id];},
            setInterval(fn){intervals.add(fn);return fn;},clearInterval(fn){intervals.delete(fn);},
            setTimeout(){return 1;},clearTimeout(){}},{filename:name});
        return m.exports;
    }
    const parking={time,monitor:()=>({start(){},stop(){},status:()=>({ready,gear:ready,speed:ready})})};
    const preset=load('seat-presets',{'./parking':parking,'./comfort-probe':probe,net:{createConnection:connect}});
    const screen=load('drive-screen',{'./drive-control':app('drive-control'),'./parking':parking,'./seat-presets':preset});
    const ctx={display:{own:()=>true,active:()=>true},ui:{isVisible:()=>true,hasFocus:()=>true,onFocus(f){focus=f;}},
        onPanic(f){panic=f;}};
    const snapshot={state:'snapshot',sides:['driver','passenger'].map(k=>probe.side(s,k))};
    const page=screen.create(ctx,{snapshot:()=>snapshot},()=>{}),review=ui.createReview();
    review.act('page-1');page.select('manual');page.select('owner-'+i);
    function frame(file){
        const r=new Recorder(1600,520);
        const result=review.render(ui.surface(r,0),{rows:[],comfort:snapshot,manual:page.view()});
        if(file){
            const cv=new Canvas(1600,520).clear('#070e18');play(r.words(),cv);
            cv.text('СТЕНД',800,506,17,'#ffca87',{align:'center',font:'label',literal:true});
            fs.writeFileSync(path.join(gallery,file+'.png'),cv.png());
        }
        const targets=result.hits.map(t=>Object.assign({key:t.id},t));
        page.bind(targets);return targets;
    }
    function click(k){assert(frame().some(t=>t.key===k),k);page.select(k);}
    function down(k){
        const t=frame().find(t=>t.key===k);assert(t,k);
        assert(page.touch(1,t.x+20,t.y+20));
        return ()=>page.touch(3,t.x+20,t.y+20);
    }
    function advance(ms,fresh=true){
        const end=time()+ms;
        while(now<end){
            now+=40;
            if(fresh&&now%200===0)reply();
            for(const fn of intervals)fn();
        }
    }
    click('preset-open');reply();
    const close=()=>{page.close();assert.strictEqual(intervals.size,0);};
    return {i,key,state,s,logs,click,down,advance,close,reply,page,frame,
        park:v=>{ready=v;},fail:()=>{ready=false;},panic:()=>panic(true),focus:()=>focus('MAIN',false),
        lose:()=>sock.emit('error',Error()),invalid:()=>sock.emit('data','{}\n')};
}
for(const i of [0,1]){
    for(const slot of [0,1,2]){
        const b=bench(i);
        b.click('preset-slot-'+slot);
        if(!slot)b.frame('memory-'+i);
        if(slot)assert(!b.frame().some(t=>t.key==='hold-recall'));
        b.click('preset-save');
        if(!slot&&!i)b.frame('replace');
        const release=b.down('hold-confirm');b.advance(1400);assert(!b.logs.length);release();
        assert.deepStrictEqual(b.logs,[{op:'memory',seat:b.key,slot,save:true}]);
        b.close();
    }
    const b=bench(i);
    b.click('preset-slot-0');const up=b.down('hold-recall');b.advance(600);
    assert.deepStrictEqual(b.logs,[{op:'memory',seat:b.key,slot:0,save:false}]);
    b.s.job='memory';b.s.jobSeat=b.key;b.s.moving={seat:i?b.key:'wheel',axis:i?'LNV':'LEN'};
    b.advance(1000);up();b.advance(2000);
    assert.deepStrictEqual(b.logs.slice(1),[{op:'stop'}]);b.close();
    const e=bench(i);e.s.exit[e.key]=false;e.reply();
    assert(!e.frame().some(t=>t.key==='preset-auto'));
    e.click('preset-exit');const save=e.down('hold-confirm');e.advance(1280);save();
    assert.deepStrictEqual(e.logs,[{op:'exit',seat:e.key,save:true}]);e.close();
    const a=bench(i,!!i);a.click('preset-auto');
    if(!i)a.frame('easy-exit');
    const toggle=a.down('hold-confirm');a.advance(1240);toggle();
    assert.deepStrictEqual(a.logs,[{op:'set',settings:{easyExit:!i}}]);a.close();
}
for(const cause of ['short','slide','noUp','switch','collision','panic','focus','fail','stale','invalid','lose','busy','moving','return','fault','gear']){
    const b=bench();b.click('preset-slot-0');b.click('preset-save');
    const up=b.down('hold-confirm');
    b.advance(cause==='short'?400:1280);
    if(cause==='slide')b.page.touch(2,0,0);
    if(cause==='noUp')b.advance(5600);
    if(cause==='switch')b.click('owner-1');
    if(cause==='collision'){b.s.memories.driver[0].SLV++;b.reply();}
    if(cause==='stale')b.advance(720,false);
    if(cause==='busy'){b.s.job='back';b.reply();}
    if(cause==='moving'){b.s.moving={seat:'driver'};b.reply();}
    if(cause==='return'){b.s.pre.passenger=true;b.reply();}
    if(cause==='fault'){b.s.failed={};b.reply();}
    if(cause==='gear'){b.state.parked=false;b.reply();}
    if(typeof b[cause]==='function')b[cause]();
    up();assert(!b.logs.length,cause);b.close();
}
for(const cause of ['slide','switch','panic','focus','fail','stale','foreign','limit','done','close']){
    const b=bench(1);b.click('preset-slot-0');
    const up=b.down('hold-recall');b.advance(600);
    b.s.job='memory';b.s.jobSeat=b.key;b.reply();
    if(cause==='slide')b.page.touch(2,0,0);
    if(cause==='switch')b.click('owner-0');
    if(cause==='stale')b.advance(800,false);
    if(cause==='foreign'){b.s.job='exit';b.reply();}
    if(cause==='done'){b.s.job=b.s.jobSeat=null;b.reply();}
    if(cause==='limit')b.advance(8100);
    if(typeof b[cause]==='function')b[cause]();
    b.advance(80);
    assert.deepStrictEqual(b.logs.map(m=>m.op),['foreign','done'].includes(cause)?['memory']:['memory','stop'],cause);
    up();b.close();
}
for(const i of [0,1]){
    for(const kind of ['save','recall']){
        for(const mode of ['moving','stoppedInD','noSpeed','noSelector']){
            const b=bench(i);
            b.park(mode==='noSpeed');
            b.state.parked=mode!=='moving';b.s.stationary=mode==='stoppedInD'||mode==='noSelector';
            b.reply();b.click('preset-slot-0');
            const view=b.page.view().presets;
            assert(!view.full&&!view.wheel&&!view.exit&&!view.toggle);
            if(mode==='moving'&&kind==='recall')b.frame('road-'+i);
            if(kind==='save')b.click('preset-save');
            const up=b.down(kind==='save'?'hold-confirm':'hold-recall');
            b.advance(320);
            b.park(true);b.state.parked=true;b.s.stationary=true;b.reply();
            b.advance(kind==='save'?1000:320);up();
            assert.deepStrictEqual(b.logs[0],{op:'seatMemory',seat:b.key,slot:0,save:kind==='save'});
            if(kind==='recall')assert.deepStrictEqual(b.logs[1],{op:'stop'});
            b.close();
        }
    }
}
for(const kind of ['exit','auto']){
    const b=bench();b.click('preset-'+kind);const up=b.down('hold-confirm');b.advance(1300);
    b.park(false);up();assert.strictEqual(b.logs.length,0);b.close();
}
for(const i of [0,1])for(const mode of ['P','D','D0','noPark'])for(const kind of ['save','recall']){
    const b=bench(i,false,true);
    b.park(mode==='P'||mode==='noPark');
    b.state.parked=mode==='P'||mode==='D0';b.reply();
    b.click('preset-slot-0');
    const v=b.page.view().presets;
    assert(v.legacy&&!v.exit&&!v.toggle);
    const ok=i===1||mode==='P';
    assert.strictEqual(v.save,ok);assert.strictEqual(v.recall,ok);
    if(kind==='recall'&&(mode==='P'||mode==='D'))b.frame('compat-'+mode+'-'+i);
    if(!ok){
        b.page.select('preset-save');
        assert(!b.frame().some(t=>t.key==='hold-confirm'||t.key==='hold-recall'));
        b.advance(1500);assert(!b.logs.length);b.close();continue;
    }
    if(kind==='save')b.click('preset-save');
    const up=b.down(kind==='save'?'hold-confirm':'hold-recall');b.advance(kind==='save'?1360:640);up();
    assert.deepStrictEqual(b.logs[0],{op:'memory',seat:b.key,slot:0,save:kind==='save'});
    assert.deepStrictEqual(b.logs.slice(1),kind==='save'?[]:[{op:'stop'}]);b.close();
}
for(const cause of ['gear','service','schema']){
    const b=bench(0,false,true);b.click('preset-slot-0');const up=b.down('hold-recall');b.advance(600);
    if(cause==='gear')b.park(false);
    if(cause==='service')b.state.parked=false;
    if(cause==='schema')b.s.stationary=true;
    b.reply();b.advance(80);up();
    assert.deepStrictEqual(b.logs.map(q=>q.op),['memory','stop']);b.close();
}
const off=bench(0,true,true);off.click('preset-auto');const done=off.down('hold-confirm');off.advance(1300);done();
assert.deepStrictEqual(off.logs,[{op:'set',settings:{easyExit:false}}]);off.close();
console.log('0.6.13: both seats, driver P only, no seatMemory, no exit enable, STOP on lost P/scope OK');
const old=bench();delete old.s.seatMemory;old.reply();old.click('preset-slot-0');
assert(!old.frame().some(t=>t.key==='hold-recall'||t.key==='preset-save'));old.close();
const lost=bench();lost.click('preset-slot-0');lost.down('hold-recall');lost.advance(640);
lost.s.stationary=false;lost.reply();assert.deepStrictEqual(lost.logs.map(q=>q.op),['memory','stop']);lost.close();
console.log('Road memory scope frozen, stale service, selector loss and door gates OK');
console.log('Comfort presets: two seats, all slots, wheel, door modes, 26 interruptions OK');
