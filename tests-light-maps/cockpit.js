'use strict';
const fs=require('fs'),assert=require('assert'),path=require('path');
const root=path.resolve(__dirname,'..');
const stage=path.join(root,'dist/g32_maps');
process.env.MGU_RENDERER='software';
const out=process.env.G32_PREVIEW;
const tmp=fs.mkdtempSync(path.join(root,'dist/maps-test-'));
let recorder,file,shown=true,focused=true,onVisible,onFocus,panic,writes=0,frames=0;
const service=require(path.join(stage,'source/javascript/service'));
let online=true,received=true,saves=0;
const state={ready:true,patchReady:true,canSave:true,busy:false,error:'',width:60,x:10,y:0,card:'top',theme:'auto',hud:1,cluster:1,state:'showing',hudState:'showing'};
service.create=notify=>({
    open(){online=true;notify();}, close(){online=false;notify();},
    read(){return Object.assign({},state,{ready:online&&received});},
    save(g,done){assert.strictEqual(g,'area');saves++;done(null);notify();},
    apply(q,done){assert(online&&focused&&shown);writes++;Object.assign(state,q);done(null);notify();}
});
const hu=require(path.join(root,'kit/tools/hu-stub')).headUnit(stage,{fresh:true,dataDir:tmp,image(name,cv){
    assert.strictEqual(name,'MAIN_GFX');frames++;
    if(file&&out)fs.writeFileSync(path.join(out,file+'.png'),cv.png());
}});
hu.ui.isVisible=()=>shown;hu.ui.hasFocus=()=>focused;
hu.ui.onVisible=f=>{onVisible=f;};hu.ui.onFocus=f=>{onFocus=f;};hu.ctx.onPanic=f=>{panic=f;};
hu.ctx.signals={watch(){assert.fail('Vehicle2 not required');}};
const canvas=hu.ctx.canvas;
hu.ctx.canvas=(w,h)=>recorder=canvas(w,h);
const target=id=>recorder.targets.find(t=>t.key===id);
async function render(name){
    file=name;const was=frames;
    await hu.loopFn();
    if(name)assert(frames>was,name);
    assert.deepStrictEqual(recorder.tabRects.map(t=>t.i),[0,1,2,3]);
    const seen=new Set();
    for(const t of recorder.targets){
        assert(!seen.has(t.key),'duplicate '+t.key);seen.add(t.key);
        assert(t.x>=12&&t.y>=49&&t.w>=48&&t.h>=48&&t.x+t.w<=1588&&t.y+t.h<=520,'bounds '+t.key);
        for(const b of recorder.targets){
            if(t===b)continue;
            assert(t.x>=b.x+b.w||t.y>=b.y+b.h||b.x>=t.x+t.w||b.y>=t.y+t.h,t.key+' overlaps '+b.key);
        }
    }
}
async function click(id,name){
    if(hu.handlers[id])await hu.handlers[id]();
    else {assert(target(id),'no target '+id+' / '+recorder.targets.map(t=>t.key));target(id).run();}
    await render(name);
}
async function run(){
    hu.start();await Promise.resolve();await Promise.resolve();
    await render();assert.strictEqual(writes,0);
    assert.strictEqual(hu.display.theme().sel,'#2078ff');
    const base=Object.assign({},state);
    Object.assign(state,{packageVersion:'0.18.502',g32_hud:'off:50:70:90:90:40',g32_ready:1,g32_crop_x:0,hasExtension:true});
    await click('BTN_CAR','overview');
    await click('engine','engine');assert(!target('apply'));await click('back');
    await click('g32_hud');await click('import-profile');await click('crop-right','window');
    await click('apply','window-confirm');await click('cancel');
    state.carplayCard=true;await click('card','protected');assert(!target('option-1'));
    for(const k of Object.keys(state))if(!(k in base))delete state[k];
    Object.assign(state,base);
    await click('area');assert.strictEqual(writes,0);
    await click('auto','auto');await click('cancel');
    await click('width+');await click('engine');await click('back');
    assert(target('apply'));await click('cancel');
    assert.strictEqual(writes,0);
    await click('width-','car');assert(target('apply'));
    await click('apply','confirm');const stale=target('confirm');
    await click('confirm','applied');stale.run();
    assert.strictEqual(state.width,55);assert.strictEqual(writes,1);
    await click('save','save');assert.strictEqual(saves,0);await click('confirm');assert.strictEqual(saves,1);
    await click('undo');await click('confirm');assert.strictEqual(state.width,60);
    for(const [g,id,val] of [['theme',2,'night'],['card',1,'bottom'],['hud',0,0],['cluster',0,0]]){
        const prev=state[g];
        await click(g);await click('option-'+id,g);await click('apply');await click('confirm');assert.strictEqual(state[g],val);
        await click('undo');await click('confirm');assert.strictEqual(state[g],prev);
    }
    await click('area');await click('y+');await click('apply');const old=target('confirm');
    focused=false;onFocus('MAIN',false);old.run();assert(!online);
    focused=true;onFocus('MAIN',true);await Promise.resolve();await render();
    old.run();assert.strictEqual(writes,10);
    panic(true);assert(!online);panic(false);await Promise.resolve();
    shown=false;onVisible('MAIN',false);assert(!online);shown=true;onVisible('MAIN',true);await Promise.resolve();
    received=false;await render('offline');await click('tab-1','both');assert(!online);
    for(const d of ['hud','cluster'])for(let m=0;m<3;m++)await click(d+'-mode-'+m);
    await click('BTN_HUD','hud-map');await click('0-');await click('1+');await click('2-');
    await click('center');await click('reset');
    await click('cue','hud-cue');await click('0+');await click('big','hud-big');await click('big');
    await click('day','hud-day');await click('clear','no-background');await click('clear');
    await click('compare','compare');assert(!target('0+'));await click('back');
    await click('compare');await click('night','hud-night');await click('2-');await click('reset');
    await click('hud-mode-0');assert(!target('0+'));await click('hud-mode-1');
    await click('BTN_CLUSTER','cluster-map');await click('cue','cluster-cue');
    await click('cluster-mode-0');assert(!target('0+'));await click('cluster-mode-1');
    await click('map');
    const before=JSON.parse(hu.settings.get('layout_cluster'));
    const touch=hu.display.onTouch;
    assert(touch(1,370,180));touch(2,450,180);touch(3,570,180);
    assert.notStrictEqual(before.map[0],JSON.parse(hu.settings.get('layout_cluster')).map[0]);
    assert(touch(1,1175,295));touch(3,1200,290);
    assert(JSON.parse(hu.settings.get('layout_cluster')).map[1]!==0);
    assert.strictEqual(writes,10);
    // Exercise the real kit's ID7 full-screen header and rotary handling.
    const d=hu.display;
    const Record=require(path.join(stage,'source/javascript/kit/record')).Recorder;
    const C=require(path.join(stage,'source/javascript/cockpit'));
    const tabs=require(path.join(stage,'source/javascript/screen')).menu;
    d.place={x:100,y:0,w:1820,h:720,scale:1.1,ox:0,oy:35,full:true};
    d.gpu={ready:true,native:true,touch:true,screen:{w:1920,h:720}};
    d._repaint=()=>{};
    for(let i=0;i<4;i++){
        const r=new Record(1600,520);
        r.chrome={tabs:null};
        C.header(r,tabs,i,[{text:'Канал настроек активен',color:C.green},{text:'Служба на связи',color:C.green}]);
        d.tabInfo=r.chrome.tabs;
        d._drawChrome(r);
        assert.deepStrictEqual(d.chromeRec.tabRects.map(t=>t.i),[0,1,2,3]);
        assert.deepStrictEqual(d._ring().slice(0,4).map(t=>t.tab),[0,1,2,3]);
    }
    const turn=(k,p)=>d._ccu({frontRotaryEncoderOperation:k,frontRotaryEncoderPushButton:p,frontRotaryEncoderDeflection:0});
    turn(0,0);turn(1,0);turn(0,0);turn(-1,0);
    assert.strictEqual(d.focusTab,1);
    turn(-1,1);
    d.gpu=null;d.place=null;
    await render();
    assert.strictEqual(recorder.tabInfo.sel,1);
    assert.strictEqual(writes,10);
    console.log('PASS',frames,'frames,',writes,'confirmed writes and restores on simulator');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
