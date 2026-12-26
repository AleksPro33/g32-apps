'use strict';
// Exercise Comfort itself, including the kit's first HMI image and native SHOW.
// Fake renderer, vehicle signals and monotonic clock. No SDK or car connection.
const assert=require('assert'),path=require('path');
const {headUnit}=require('../kit/tools/hu-stub');
const stage=process.env.TEST_APP||path.resolve(__dirname,'../dist/g32_comfort');
const app=id=>require(path.join(stage,'source/javascript',id));
process.env.MGU_RENDERER='software';
const soft=[],events=[],inputs={};
let now=10000,visible=true,focus=true,visibility,panic;
app('parking').time=()=>now;
app('comfort-probe').create=()=>({snapshot:()=>({state:'idle'}),clear(){},start(){}});
const hu=headUnit(stage,{dataDir:__dirname,image(n,cv){
    assert.strictEqual(n,'MAIN_GFX');
    soft.push(cv);
    return new Promise(()=>{}); // HMI handle must never block the native loop
}});
hu.ctx.signals={loadConfig:()=>null,async watch(iface,id,fields){
    Object.assign(inputs,fields);
    return {available:true,shutdown(){}};
}};
hu.ui.isVisible=n=>n==='MAIN'&&visible;
hu.ui.hasFocus=()=>focus;
hu.ui.onVisible=fn=>{visibility=fn;};
hu.ctx.onPanic=fn=>{panic=fn;};
const d=hu.display;
const g=new (app('kit/renderd').RenderClient)(hu.spec.id,hu.log,{native:true});
g._write=b=>{events.push(b.readUInt32LE(0));return true;};
function connect(){
    g.ready=g.native=g.touch=true;
    g.info={frontGate:true,controller:false};
    d.gpu=g;d._place();d._syncVisible();
}
function show(on){
    visible=on;d._syncVisible();visibility('MAIN',on);
}
let opacity;
const canvas=hu.ctx.canvas;
hu.ctx.canvas=(w,h)=>{
    const r=canvas(w,h),fill=Object.getPrototypeOf(r).fillRect;
    opacity=0;
    r.fillRect=function(x,y,w,h,c){
        if(w===1920&&h===720)opacity=c[3];
        return fill.apply(this,arguments);
    };
    return r;
};
function draw(ms){
    now+=ms;
    hu.loopFn();
    return opacity;
}
async function run(){
    hu.start();await Promise.resolve();
    inputs.statusSeatHeatingDR({statusSeatHeaterDR:'STUFE_2'});
    inputs.statusSeatHeatingPS(0);
    inputs.statusSeatClimateDR({statusSeatClimateDR:'STUFE_0'});
    inputs.statusSeatClimatePS(3);
    inputs.statusSeatMassageFL({statusMassageFLH:'MASSAGE_INACTIVE'});
    inputs.statusSeatMassageFR({statusMassageFRH:'MASSAGE_INACTIVE'});
    connect();
    assert.strictEqual(draw(0),255);
    assert(events.indexOf(7)>=0&&events.indexOf(7)<events.indexOf(3));
    assert.strictEqual(soft.length,1);
    const still=soft[0];
    assert.strictEqual(still.w,1600);
    assert.strictEqual(still.h,520);
    assert(d.app.images.has(9300)&&g.sent.image.has(9300),'author avatar uploaded');
    assert(d.app.images.has(9301)&&g.sent.image.has(9301),'comfort seat uploaded');
    const seat=app('kit/record').imageById.get(9301);
    assert.strictEqual(seat.data.length,960*480*4);
    const at=(x,y)=>4*(y*seat.w+x);
    const headrest=at(520,115);
    assert(seat.data[headrest]>seat.data[headrest+2]&&seat.data[headrest+3]===255,'warm headrest');
    assert.strictEqual(seat.data[at(520,479)+3],0,'backrest fades to black');
    assert.strictEqual(events.filter(type=>type===10).length,2);
    const expected=new (app('kit/canvas').Canvas)(1600,520).clear('#000000');
    app('opening').art(expected,836,278,1);
    assert(Buffer.from(still.d).equals(Buffer.from(expected.d)));
    assert.strictEqual(d.pageTargets.length,0);
    assert.strictEqual(draw(420),255);
    assert.strictEqual(events.filter(type=>type===10).length,2,'no repeated texture upload');
    g.onScreen=false;g.ready=false;g._reset();d._lost();
    draw(190);
    connect();assert.strictEqual(draw(300),255);
    assert(g.sent.image.has(9300)&&g.sent.image.has(9301),'both textures restored on reconnect');
    assert(soft.length>=2&&soft.every(cv=>cv===still));
    g.onScreen=true;
    assert.strictEqual(draw(20),255);
    const place=Object.assign({},d.place);
    assert.strictEqual(draw(170),128);
    assert.strictEqual(d.pageTargets.length,0);
    assert.strictEqual(draw(170),0);
    assert(d.pageTargets.length>0&&d.app.images.size>0);
    assert(!d.app.images.has(9300)&&!d.app.images.has(9301),'opening cleared');
    assert.deepStrictEqual(d.place,place);
    assert(soft.every(cv=>cv===still));
    focus=false;d._syncVisible();focus=true;d._syncVisible();
    assert.strictEqual(draw(610),0);
    show(false);show(true);g.onScreen=false;
    assert.strictEqual(draw(10),255);
    const second=soft[soft.length-1];
    assert.strictEqual(draw(2001),0);
    assert(d.pageTargets.length>0&&soft[soft.length-1]!==second);
    show(false);g.ready=false;show(true);
    const count=soft.length;
    draw(0);draw(125);assert.strictEqual(soft.length,count+1);
    draw(2001);assert(d.pageTargets.length>0&&soft.length>count+1);
    show(false);connect();show(true);
    assert.strictEqual(draw(0),255);
    panic(true);
    assert.strictEqual(draw(15),0);
    panic(false);
    show(false);show(true);
    assert.strictEqual(draw(0),255);
    d.onTab(1);
    assert.strictEqual(draw(20),0);
    show(false);show(true);d.gpu=null;
    assert.strictEqual(draw(10),0);
    assert(d.pageTargets.length>0);
    console.log('PASS Comfort opening: fixed HMI, FRAME before SHOW, reconnect, fade, focus, timeout, cold start, panic, tab and software');
}
run().then(()=>process.exit(0),e=>{console.error(e);process.exit(1);});
