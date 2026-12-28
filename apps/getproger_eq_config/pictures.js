'use strict';
// Store's mgu-render/1 and the offline player use different IMAGE layouts.
// Keep the original frame for software playback, including reconnects and saved sheets.
const record=require('./kit/record');
const zlib=require('zlib');
const artwork=require('./art-data').concat(require('./cockpit-art'));
const clients=new WeakSet();
const first=201;
function paint(r,index,x,y,w,h) {
    const id=first+index;
    if(!record.imageById.has(id)){
        const asset=artwork[index];
        const data=zlib.inflateSync(Buffer.from(asset.data,'base64'));
        if(data.length!==asset.w*asset.h*4)throw Error('Invalid picture size');
        record.setImage(id,asset.w,asset.h,data);
    }
    r.image(id,x,y,w,h);
}
function upload(gpu,id){
    const im=record.imageById.get(id);
    if(gpu.sent.image.get(id)===im.ver)return;
    const packet=Buffer.allocUnsafe(20+im.data.length);
    packet.writeUInt32LE(10,0); // MI_IMAGE, never CLAIM
    packet.writeUInt32LE(im.data.length+12,4);
    packet.writeUInt32LE(id,8);
    packet.writeUInt32LE(im.w,12);
    packet.writeUInt32LE(im.h,16);
    im.data.copy(packet,20);
    gpu._write(packet);
    gpu.sent.image.set(id,im.ver); // Kit clears this on reconnect and resize.
}
function wire(gpu,frame) {
    if(!frame.images || !frame.images.size)return frame;
    const words=frame.words(), result=new Uint32Array(words);
    // All app photography is the first pass, immediately after CLEAR.
    // Header, car controls, labels and touches stay in their normal kit paths.
    let i=2;
    const found=new Set();
    if(words[0]!==record.OP.CLEAR)throw Error('Missing clear');
    while(i+7<=words.length && words[i]===record.OP.IMAGE){
        const id=words[i+1];
        if(!frame.images.has(id)||id<first||id>=first+artwork.length)throw Error('Invalid image');
        found.add(id);
        result.set(words.subarray(i+3,i+7),i+1);
        result[i+5]=0;result[i+6]=id;
        i+=7;
    }
    if(found.size!==frame.images.size)throw Error('Invalid image pass');
    if(gpu.native)found.forEach(id=>upload(gpu,id));
    else {
        // With an older peer, upstream IMAGE would conflict with touch claims.
        result.copyWithin(2,i);
    }
    const output=gpu.native?result:result.subarray(0,result.length-(i-2));
    return Object.assign(Object.create(frame),{words:()=>output,images:new Set()});
}
function prepare(display) {
    const gpu=display&&display.gpu;
    if(!gpu||!gpu.ready)return true;
    if(!clients.has(gpu)){
        const send=gpu.frame;
        if(!send||!gpu._write||!gpu.sent||!gpu.sent.image)return false;
        gpu.frame=function(frame){return send.call(this,wire(this,frame));};
        clients.add(gpu);
    }
    return !!gpu.native;
}
// These targets already give feedback in the app. Avoid the kit's second flash and
// redraw timer on this display only. Keep the normal touch, focus and rotary routing.
const configured=new WeakSet();
function quietPress(display){
    if(configured.has(display) || typeof display._press!=='function')return;
    const press=display._press;
    display._press=function(key){
        if(/^tgt:(?:bmw-(?:[0-4]|undo-[0-4]-[0-4])|hk-[0-2])$/.test(key))return;
        return press.apply(this,arguments);
    };
    configured.add(display);
}
module.exports={paint,prepare,wire,quietPress};
