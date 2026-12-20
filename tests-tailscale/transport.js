'use strict';
// Exercise the shipped LocalAPI adapter with no socket or real credentials.
const assert=require('assert'),vm=require('vm'),fs=require('fs'),path=require('path');
const EventEmitter=require('events');
const dir=path.resolve(process.argv[2]);
const src=fs.readFileSync(path.join(dir,'src/tsapi.js'),'utf8');
let req,reply,deadline;
const http={request(options,cb){
    assert.strictEqual(options.path,'/localapi/v0/status');
    assert.strictEqual(options.method,'GET');
    req=new EventEmitter();
    req.end=()=>{};
    req.abort=()=>{req.aborted=true;req.emit('close');};
    reply=()=>{const res=new EventEmitter();res.statusCode=200;cb(res);return res;};
    return req;
}};
const api={};
vm.runInNewContext(src,{module:api,require:n=>{assert.strictEqual(n,'http');return http;},Buffer,
    setTimeout:(f,n)=>{assert.strictEqual(n,5000);deadline=f;return f;},
    clearTimeout:f=>{if(f===deadline)deadline=null;}});
async function run(send,expected){
    let result='pending';
    api.exports.status().then(value=>{result=value.BackendState;},e=>{result=e.code||'failed';});
    send();
    await new Promise(resolve=>setImmediate(resolve));
    assert.strictEqual(result,expected);
    req.emit('close');assert.strictEqual(deadline,null);
}
(async()=>{
    await run(()=>{const r=reply();r.emit('data',Buffer.from('{"BackendState":"Running"}'));r.emit('end');req.emit('close');},'Running');
    await run(()=>req.emit('close'),'failed');
    await run(()=>reply().emit('aborted'),'failed');
    await run(()=>reply().emit('error',new Error('lost')),'failed');
    await run(()=>{reply().emit('data',Buffer.from('{'));deadline();assert(req.aborted);},'ETIMEDOUT');
    console.log('Tailscale LocalAPI: normal, early close, abort, error, partial timeout OK');
})().catch(e=>{console.error(e);process.exitCode=1;});
