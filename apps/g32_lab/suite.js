'use strict';
const catalog=require('./suite-catalog'),network=require('./link-state');
const oap='/var/opt/public/oap/oap_';
const valid=v=>typeof v==='string'&&/^\d{1,4}\.\d{1,4}\.\d{1,6}$/.test(v);
function compare(a,b){
    const l=a.split('.'),r=b.split('.');
    for(let i=0;i<3;i++)if(+l[i]!==+r[i])return +l[i]-r[i];
    return 0;
}
function json(io,path){
    const stat=io.statSync(path);
    if(!stat.isFile()||stat.size>65536)throw Error('format');
    return JSON.parse(io.readFileSync(path,'utf8'));
}
// Only inspect the known DPF client, without probing alternative locations.
// The setting indicates possible concurrent polling, not a live process lock.
function dpfPanel(io){
    try{
        const uid=json(io,oap+'12201/data/apps/dpf.json').userId;
        if(!(typeof uid==='string'||Number.isSafeInteger(uid))||!/^[1-9]\d{0,8}$/.test(String(uid)))return null;
        const root=oap+uid;
        if(json(io,root+'/source/package.json').name!=='dpf')return null;
        const flag=json(io,root+'/data/settings.json').regenClusterPanel;
        return typeof flag==='boolean'?flag:null;
    }catch(_){return null;}
}
// The updater's registry may be unreadable by an OAP app. Never enumerate
// accounts, try other identities or fall back to a version from the catalog.
function read(io,r){
    try{
        let d;
        if(r.kind==='app'){
            const uid=json(io,oap+'12201/data/apps/'+r.id+'.json').userId;
            if(!(typeof uid==='string'||Number.isSafeInteger(uid))||!/^[1-9]\d{0,8}$/.test(String(uid)))throw Error();
            d=json(io,oap+uid+'/source/package.json');
            if(d.name!==r.id)throw Error();
        }else{
            d=json(io,'/var/opt/'+r.id+'/current/component.json');
            if(d.id!==r.id)throw Error();
        }
        if(valid(d.version))return {version:d.version};
    }catch(e){
        if(e.code==='ENOENT')return {error:'Нет файла'};
        if(e.code==='EACCES'||e.code==='EPERM')return {error:'Нет доступа'};
    }
    return {error:'Не прочитан'};
}
function ambient(io,now){
    try{
        const v=json(io,'/run/iteriodev-comfort/ambient-status.json');
        if(v.v===1&&Number.isSafeInteger(v.at)&&v.at>0&&typeof v.configured==='boolean'&&typeof v.owns==='boolean'){
            if(now<v.at||now-v.at>=3000)return 'Данные устарели';
            return v.owns?'Свет занят':v.configured?'Профиль в ожидании':'Свет свободен';
        }
    }catch(_){}
    return 'Нет данных';
}
function evaluate(disk){
    return catalog.rows.map(r=>{
        const item=disk[r.id]||{},v=item.version;
        const deps=Object.keys(r.requires);
        const low=deps.find(k=>disk[k]&&disk[k].version&&compare(disk[k].version,r.requires[k])<0);
        const unknown=deps.some(k=>!disk[k]||!disk[k].version);
        const diff=v?compare(v,r.version):null;
        const status=!v?item.error||'Чтение':diff>0?'Новее':diff===0?'Совпадает':
            r.source==='снимок'?'Ниже снимка':'Версия ниже';
        const need=low&&catalog.rows.find(x=>x.id===low);
        const seatClient=r.id==='iteriodev_seats'||r.id==='g32_comfort';
        const comfort=disk['iteriodev-comfort'];
        const auto=seatClient&&comfort&&comfort.version&&compare(comfort.version,'0.6.15')<0;
        const transfer=r.id==='g32_comfort'&&(!comfort||!comfort.version||compare(comfort.version,'0.6.16')<0);
        return Object.assign({},r,{current:v,status,diff,low,unknown,
            dependency:need?need.name+' от '+r.requires[low]:unknown?'Не проверены':
                transfer?'Импорт с 0.6.16':auto?'Авто с Comfort 0.6.15':deps.length?'Минимум соблюдён':'—'});
    });
}
// Only the six additional package IDs verified on this head unit. Display only:
// neither the compatibility gate nor the inventory of required tools is changed.
const secondIds = ['ambient_config','dtc_scanner','live_data','sys_monitor','warmup','jap_ridetube'];
function observed(disk) {
    const rows = [];
    for (const row of evaluate(disk)) {
        const second = disk[row.id+'2'];
        if (!second || !second.version) { rows.push(row); continue; }
        if (row.current) rows.push(Object.assign({},row,{name:row.name+' · 1'}));
        const variant = evaluate(Object.assign({},disk,{[row.id]:second})).find(x=>x.id===row.id);
        rows.push(Object.assign({},variant,{id:row.id+'2', name:row.name+' · 2'}));
    }
    return rows;
}
// This is an offline comparison with this build, not a Store availability check.
function updates(rows){
    const candidates=rows.filter(r=>r.diff!==null&&r.diff<0&&r.source!=='снимок');
    const ordered=[],seen=new Set();
    function visit(r){
        if(seen.has(r.id))return;
        seen.add(r.id);
        for(const other of candidates)if(r.requires[other.id])visit(other);
        ordered.push(r);
    }
    for(const kind of ['tool','app'])for(const r of candidates)if(r.kind===kind)visit(r);
    return ordered;
}
function create(redraw,io,clock,defer){
    io=io||require('fs');clock=clock||Date.now;defer=defer||setImmediate;
    let token=0,active=false;
    const state={group:'overview',page:0,busy:false,rows:evaluate({}),at:null,links:{},ambient:'Нет данных'};
    function poll(){
        if(!active)return;
        state.links=network.read(io);
        state.ambient=ambient(io,clock());
    }
    function start(){
        active=true;
        const epoch=++token,disk={};
        let i=0;
        state.at=null;state.busy=true;state.rows=evaluate({});state.page=0;poll();
        function step(){
            if(epoch!==token)return;
            const end=Math.min(i+3,catalog.rows.length);
            while(i<end){
                const row=catalog.rows[i++];
                disk[row.id]=read(io,row);
                if(secondIds.indexOf(row.id)>=0)disk[row.id+'2']=read(io,{id:row.id+'2',kind:'app'});
            }
            if(i<catalog.rows.length)return defer(step);
            state.rows=observed(disk);
            state.at=clock();state.busy=false;redraw();
        }
        defer(step);
    }
    function stop(){token++;active=false;state.busy=false;}
    function act(key){
        if(!active)return;
        if(key==='reload'&&!state.busy)start();
        if(['overview','app','tool','updates'].includes(key)){state.page=0;state.group=key;}
        if(key==='prev'&&state.page>0)state.page--;
        if(key==='next'&&(state.page+1)*5<list().length)state.page++;
    }
    function list(){return state.group==='updates'?updates(state.rows):state.rows.filter(x=>x.kind===state.group);}
    return {state,act,stop,start,poll,list};
}
module.exports={read,create,compare,ambient,evaluate,dpfPanel};
