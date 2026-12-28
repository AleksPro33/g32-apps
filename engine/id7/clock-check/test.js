'use strict';
const assert=require('assert');
const check=require('./check');
const file=process.argv[2];
const name='g32-clock-check.service', dir='/etc/systemd/system/';
const unit={Id:name,LoadState:'loaded',SourcePath:'',NeedDaemonReload:'yes',
    FragmentPath:dir+name,DropInPaths:dir+name+'.d/zz-mgu-deploy-limits.conf'};
const probe=file ? require(file) : {rows:[unit],dates:{}};
const m={UnitsLoadFinishTimestamp:'Fri 2023-08-18 07:36:45 UTC',FinishTimestamp:'Mon 2026-12-28 07:20:34 UTC',SystemState:'running',NFailedUnits:'0'};
const good={type:'state',unit:{hmi:'ID7'},busy:null,safeMode:null,rebooting:false,components:[{id:'g32_comfort',installed:'1.0.11'}]};
const now=Date.parse('2026-12-28T07:21:11Z');
function info(p) {
    const row=probe.dates[p]||[1797781030,1797781031,500];
    return {isFile:()=>true,uid:0,mode:420,dev:1,ino:2,mtimeMs:row[0]*1000,ctimeMs:row[1]*1000,size:row[2]};
}
function make() {
    let claim=false,done=false,closed=false;
    const out=[];
    const io={out,closed:()=>closed,manager:()=>m,version:()=>true,uptime:()=>60,
        blocked:()=>claim,now:()=>now,elapsed:()=>60055,jobs:()=>true,stat:info,
        units:()=>done?[]:probe.rows,parking:verify=>{verify();return {at:60000,until:60500};},store:()=>({ok:()=>true,close:()=>{closed=true;}}),
        reserve:()=>{assert(!claim);claim=true;out.push('reserve');},
        reload:()=>{assert(claim);done=true;out.push('reload');}};
    return io;
}
async function run(){
    const a=make();
    assert((await check.run(a,true)).includes('remaining=0'));
    assert(a.closed());assert.deepStrictEqual(a.out,['reserve','reload']);
    await check.run(a,true).then(()=>assert.fail(),e=>assert(/blocked/.test(e.message)));
    assert.strictEqual(a.out.length,2);
    console.log('ok: '+probe.rows.length+' pending, exactly one call, duplicate blocked');
    const b=make();
    await check.run(b,false);assert.strictEqual(b.out.length,0);assert(b.closed());
    b.units=()=>[];assert.strictEqual(await check.run(b,true),'already current');assert(!b.out.length);
    console.log('ok: read-only and no pending');
    const setup=[
        ['signal expired',{parking:()=>({at:60000,until:60054})}],
        ['pending set changed',{units:(()=>{let n=0;return ()=>++n===1?probe.rows:probe.rows.concat([unit]);})()}],
        ['new drop-in',{units:(()=>{let n=0;return ()=>++n===1?probe.rows:[Object.assign({},unit,{DropInPaths:'/tmp/change.conf'})];})()}],
        ['wrong version',{version:()=>false}],['early',{uptime:()=>40}],['late',{uptime:()=>185}],
        ['lock',{blocked:()=>true}],['no P or speed',{parking:()=>null}],['stale',{parking:()=>({at:59001,until:60500})}],
        ['future sample',{parking:()=>({at:60100,until:60500})}],['other job',{jobs:()=>false}],
        ['clock unsynced',{manager:()=>Object.assign({},m,{FinishTimestamp:m.UnitsLoadFinishTimestamp})}],
        ['ordinary boot',{manager:()=>Object.assign({},m,{UnitsLoadFinishTimestamp:m.FinishTimestamp})}],
        ['degraded',{manager:()=>Object.assign({},m,{NFailedUnits:'1'})}],
        ['new file',{stat:p=>Object.assign(info(p),{ctimeMs:now})}],
        ['owner',{stat:p=>Object.assign(info(p),{uid:12201})}],
        ['writable',{stat:p=>Object.assign(info(p),{mode:438})}],
        ['symlink',{stat:p=>Object.assign(info(p),{isFile:()=>false})}],
        ['no clock explanation',{stat:p=>Object.assign(info(p),{mtimeMs:1000})}],
        ['foreign file',{units:()=>[Object.assign({},unit,{DropInPaths:unit.DropInPaths+' /tmp/unknown'})]}],
        ['different source',{units:()=>[Object.assign({},unit,{SourcePath:'/tmp/x'})]}],
        ['missing file',{stat:()=>{throw Error('missing');}}],
        ['busy',{store:()=>({ok:()=>false,close:()=>{}})}],
        ['store race',{store:()=>{let calls=0;return {ok:()=>++calls===1,close:()=>{}};}}],
        ['reservation failed',{reserve:()=>{throw Error('occupied');}}],
        ['metadata race',{stat:(()=>{let n=0;return p=>Object.assign(info(p),{ino:++n});})()}]
    ];
    for(const pair of setup){
        const io=Object.assign(make(),pair[1]);
        let failed=false;
        try{await check.run(io,true);}catch(e){failed=true;}
        assert(failed && !io.out.length,pair[0]);console.log('ok: skip '+pair[0]);
    }
    const c=make();
    c.reload=()=>{c.out.push('error');throw Error('failed');};
    for(let i=0;i<2;i++){try{await check.run(c,true);}catch(e){}}
    assert.deepStrictEqual(c.out,['reserve','error']);
    assert(check.jobsClear(''));assert(check.jobsClear('  123 g32-clock-check.service start running '));
    assert(!check.jobsClear('123 other.service start running'));
    assert(check.storeOK(good));
    for(const bad of [{busy:{}},{rebooting:true},{safeMode:true},{unit:{hmi:'ID8'}},{components:[]},
        {components:good.components.concat([{queued:true}])}]) assert(!check.storeOK(Object.assign({},good,bad)));
    assert.strictEqual(check.readRows('Id=foo\nSourcePath=\n\nId=bar\n')[0].SourcePath,'');
    console.log('ok: no retry on failed reload, jobs, Store, parsing');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
