'use strict';
const assert=require('assert'),net=require('net'),EventEmitter=require('events');
const {RenderClient}=require('../dist/getproger_eq_config/source/javascript/kit/renderd');
const original=net.createConnection;
function run(request,failed,closing){
    const socket=new EventEmitter(),warnings=[],infos=[];
    let closed=0;
    socket.destroy=()=>{socket.destroyed=true;};
    net.createConnection=()=>socket;
    const client=new RenderClient('test',{info:s=>infos.push(s),warn:s=>warnings.push(s)},{socket:'test'});
    client.connect();client.ready=true;
    client.on('close',()=>closed++);
    if(request!==null)assert(client.reconnect(request));
    if(closing)client.close();
    if(failed)socket.emit('error',Error('transport failure'));
    socket.emit('close',failed);
    assert.strictEqual(closed,1);
    assert.strictEqual(client.ready,false);
    const planned=request===true&&!failed&&!closing;
    assert.strictEqual(warnings.length===0,planned);
    assert.strictEqual(infos.some(s=>s.includes('reconnecting for controller')),planned);
    assert.strictEqual(!!client.retry,!closing);
    client.close();
}
try {
    run(true,false,false);run(null,false,false);run(false,false,false);
    run(true,true,false);run(true,false,true);
    console.log('Renderer: planned retry, unexpected close, legacy mode, I/O error and shutdown passed');
} finally { net.createConnection=original; }
