'use strict';
const catalog=require('./catalog');
const {inspect,groups}=require('./button-catalog');
const channels=[
    ['de.bmw.infotainment.vehicle.Vehicle','statusDayNightChangeOver','День / ночь'],
    ['de.bmw.body.interiorillumination.AmbientLight','brightnessAmbientLight','Яркость салона'],
    ['de.bmw.infotainment.misc.ComfortFunctionIuK','statusAmbientLightInteriorColour','Схема салона']
];
const status={waiting:'Ждём ответ',missing:'Нет поля',denied:'Нет доступа',offline:'Нет связи',failed:'Нет ответа',invalid:'Не распознано',paused:'Пауза'};
function decode(i,v){
    if(v&&typeof v==='object')v=v[['dayNightChangeOver','brightnessAmbientLight','statusMenuAmbientePanoramicRoofInteriorLighting'][i]];
    if(i===0){
        if(v===0||v==='KEINE_AENDERUNG')return undefined;
        return v===1||v==='TAG'?1:v===2||v==='NACHT'?2:null;
    }
    if(i===1)return Number.isFinite(v)&&v>=0&&v<=65535?v:null;
    if(typeof v==='string'&&/^(FARBAUSWAHL_)?\d{1,2}$/.test(v))v=Number(v.replace('FARBAUSWAHL_',''));
    return Number.isInteger(v)&&v>=1&&v<=12?v:null;
}
function value(i,v){
    if(v==null)return '—';
    return i===0?(v===1?'День':'Ночь'):i===1?String(v):'Схема '+v;
}
const sample=r=>r.value==null?r.state:String(r.value);
function report(s){
    const c=s.cat, pages=[];
    const head='G32Lab 0.8.11 | keys | ';
    const summary=[head+c.state+(c.limited?' partial':''),
        'scanned '+(c.scanned||0)+'  key/58g/color/hvac '+(c.counts||[]).join('/'),
        'day(1/2),ambient(raw),slot',
        s.live.map(r=>sample(r)+' x'+r.changes).join(', '),
        'visual LCD/keys (W/O/?) day '+s.notes[0].join('')+' night '+s.notes[1].join(''),
        'Schema only. RGB unverified.'];
    // Only bounded schema identifiers, enumerations and the three decoded scalars.
    // No errors, arbitrary payloads, timestamps, identifiers of the car or network.
    const short=(str,n)=>str.length<=n?str:'~'+str.slice(1-n);
    const list=s.detail?[s.detail]:c.rows.slice(0,12);
    if(!s.detail)pages.push(summary.concat('details '+list.length+'/'+c.rows.length,
        list.slice(0,2).map(r=>r.access+' '+short(r.name,38))).join('\n'));
    for(const r of list){
        pages.push([head+r.access+' '+r.kind,short(r.iface,64),short(r.name,66),
            short(r.type,42),short(r.hits.join(','),38),r.values.join(',').slice(0,40)].filter(Boolean).join('\n'));
    }
    return pages;
}
function create(signals,usable,refresh,redraw,io){
    const s={cat:{state:'loading',rows:[]},mode:'home',group:0,offset:0,notes:[['?','?'],['?','?']],live:[]};
    let epoch=0, cancel, timer, active=false;
    const pending=channels.map(()=>Promise.resolve());
    function load(){
        if(cancel)cancel();
        clearTimeout(timer);
        const id=++epoch;
        s.cat={state:'loading',rows:[]};
        let done=false;
        function end(cat){
            if(done||epoch!==id)return;
            done=true;clearTimeout(timer);
            if(cancel)cancel();
            cancel=null;
            s.cat=cat;refresh();
        }
        timer=setTimeout(()=>end({state:'timeout',rows:[]}),8000);
        cancel=catalog.load(signals,end,io,inspect);
    }
    async function watch(row,i){
        const valid=()=>active&&usable()&&s.live[i]===row;
        if(!valid())return;
        const [iface,key]=channels[i];
        let flags=0;
        try{
            const f=signals.loadConfig(iface).fields;
            flags=catalog.rights(Array.isArray(f)?f.find(x=>x&&x.name===key):f&&f[key]);
        }catch(_){row.state='denied';redraw();return;}
        if(!flags){row.state='missing';redraw();return;}
        let blocked=false, rev=0, sub, busy=false;
        function clear(st){
            row.value=null;row.state=st;redraw();
        }
        function accept(raw){
            if(!valid()||blocked)return;
            const v=decode(i,raw);
            if(v===undefined)return;
            rev++;
            if(v===null)return clear('invalid');
            if(row.value!=null&&v!==row.value)row.changes++;
            row.value=v;row.state='ok';redraw();
        }
        function read(){
            if(!valid()||busy||blocked||!(flags&1)||!sub||!sub.proxy)return;
            busy=true;
            const ticket=rev;
            Promise.resolve().then(()=>{
                if(valid()&&!blocked&&ticket===rev)return sub.proxy.getValue(key,1800);
            }).then(v=>{
                if(valid()&&ticket===rev&&!blocked)accept(v);
            }).catch(()=>{
                if(valid()&&ticket===rev&&row.value==null)clear('failed');
            }).then(()=>{busy=false;});
        }
        row.read=read;
        try{
            sub=await signals.watch(iface,'1',flags&2?{[key]:accept}:{},null,{
                manualRead:true,
                onService(state){
                    if(!valid()||state==='unknown')return;
                    const was=blocked;
                    blocked=state==='offline'||state==='error';
                    if(blocked){rev++;clear(state==='offline'?'offline':'failed');}
                    else if(was){clear('waiting');read();}
                },
                onSubscription(field,st){
                    if(valid()&&!blocked&&row.value==null&&!(flags&1)&&/^(failed|skipped)$/.test(st))clear('failed');
                }
            });
            if(!valid())return await sub.shutdown();
            row.close=()=>sub.shutdown();
            if(sub.error)clear('failed');
            else read();
        }catch(_){if(valid())clear('failed');}
    }
    function stop(){
        active=false;epoch++;
        clearTimeout(timer);
        if(cancel)cancel();
        cancel=null;
        s.live.forEach((r,i)=>{
            if(r.close)pending[i]=pending[i].then(r.close).catch(()=>{});
            r.close=null;r.read=null;
        });
        s.live=[];s.pages=null;s.code=null;s.detail=null;s.mode='home';
    }
    function start(){
        if(active||!usable())return;
        active=true;
        s.live=channels.map(()=>({state:'waiting',value:null,changes:0}));
        s.live.forEach((r,i)=>{pending[i]=pending[i].then(()=>watch(r,i)).catch(()=>{});});
        load();
    }
    function filtered(){return s.cat.rows.filter(r=>r.bits&(1<<s.group));}
    function act(key){
        if(!active||!usable())return;
        if(key==='report'&&s.cat.state!=='loading'){
            s.pages=report(s);s.index=0;s.code=null;s.previous=s.mode;s.mode='qr';
        }else if(key==='back'){
            if(s.mode==='qr'){s.pages=null;s.code=null;s.mode=s.previous;}
            else if(s.detail){s.detail=null;s.mode='list';}
            else s.mode='home';
        }else if(key==='refresh'){
            s.mode='home';s.detail=null;
            load();s.live.forEach(r=>{if(r.read)r.read();});
        }else if(key==='visual')s.mode='visual';
        else if(key==='reset'){
            s.notes=[['?','?'],['?','?']];
            s.live.forEach(r=>{r.changes=0;});
        }else if(/^mark[01][01][WO?]$/.test(key)){
            s.notes[+key[4]][+key[5]]=key[6];
        }else if(/^group[0-3]$/.test(key)){
            s.group=Number(key[5]);s.offset=0;s.mode='list';
        }else if(/^item[0-3]$/.test(key)){
            s.detail=filtered()[s.offset+Number(key[4])];
            if(s.detail)s.mode='detail';
        }else if(key==='prev'||key==='next'){
            const d=key==='prev'?-1:1;
            if(s.mode==='qr'){s.index=Math.max(0,Math.min(s.pages.length-1,s.index+d));s.code=null;}
            else s.offset=Math.max(0,Math.min(Math.floor((filtered().length-1)/4)*4,s.offset+4*d));
        }
    }
    return {s,start,stop,act,filtered};
}
module.exports={channels,status,groups,decode,value,create,report};
