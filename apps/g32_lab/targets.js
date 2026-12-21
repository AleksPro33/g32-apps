'use strict';
// A 4NB option does not imply four MGU signals. Require a separate panel
// comparison for each zone, source and scale. Never infer °C from one byte.
const fs=require('fs'),path=require('path');
const iface='de.bmw.infotainment.climate.Climate2';
const zones=['DR','PS','DRR','PSR'];
const names=['Водитель','Пассажир','Сзади слева','Сзади справа'];
const fields=zones.map((side,i)=>Object.freeze({
    group:'climate',key:'target'+side,label:names[i]+' · задано',unit:'°C',
    min:16,max:30,step:0.5,iface,field:i<2?'statusAirCondition'+side+'Status':'statusACRear'
}));
const points=[20,20.5,21,20];
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const aliases=[['DR','FL'],['PS','FR'],['DRR','RL'],['PSR','RR']];
const contexts=new Map();
const file=dir=>path.join(dir,'lab-climate-zones.json');

// For a combined status the side must be explicit, including in the rear.
// DR is documented on another ID7 build. All other leaves are candidates.
function candidate(i,field,key){
    if(typeof key!=='string'||key.length>64)return false;
    const match=/^(?:temperatureTarget|targetTemperature|temperatureSetpoint|setpointTemperature)(DRR|PSR|DR|PS|FL|FR|RL|RR)?(?:IHKA)?$/i.exec(key);
    if(!match)return false;
    return match[1]?aliases[i].includes(match[1].toUpperCase()):i<2&&field===fields[i].field;
}
function extract(i,field,value){
    const out=Object.create(null);
    let remaining=96;
    function parse(v,depth){
        if(--remaining<0||depth>5){remaining=-1;return;}
        if(!v||typeof v!=='object')return;
        const keys=Object.keys(v);
        if(keys.length>40){remaining=-1;return;}
        for(const key of keys){
            if(remaining<0)return;
            if(candidate(i,field,key)){
                const n=v[key];
                out[key]=!own(out,key)&&Number.isFinite(n)?n:null;
            }else parse(v[key],depth+1);
        }
    }
    parse(value,0);
    return remaining<0?Object.create(null):out;
}
function validZone(p,i){
    return p&&i<fields.length&&(p.field===fields[i].field||(i<2&&p.field==='statusACFront'))&&
        candidate(i,p.field,p.key)&&[1,2].includes(p.scale)?{field:p.field,key:p.key,scale:p.scale}:null;
}
function load(dir){
    try{
        const f=file(dir);
        if(fs.statSync(f).size>2048)return [];
        const data=JSON.parse(fs.readFileSync(f,'utf8'));
        if(!data||data.version!==1||!Array.isArray(data.zones)||data.zones.length>4)return [];
        return data.zones.map(validZone);
    }catch(_){return [];}
}
function save(dir,c,i,profile){
    const all=c.profiles.slice();
    all[i]=profile;
    const f=file(dir);
    fs.writeFileSync(f+'.tmp',JSON.stringify({version:1,zones:all}),{mode:384});
    fs.renameSync(f+'.tmp',f);
    try{require('./outbox').changed(dir,'zones');}catch(_){}
    c.profiles=all;
}
function profile(c,i){
    const p=c&&c.profiles[i];
    return p&&p.field===c.sources[i]?p:null;
}
function read(n,scale){
    const temp=n/scale;
    return Number.isFinite(n)&&temp>=16&&temp<=30&&Number.isInteger(2*temp)?temp:null;
}

function createFields(dir,signals){
    // Recorder and screen run in the same process. Reopening subscriptions
    // invalidates any unfinished comparison, including its previous events.
    let cfg={};
    try{cfg=signals.loadConfig(iface).fields||{};}catch(_){}
    const available=k=>!!cfg[k]&&(!cfg[k].getter||!!cfg[k].notifier);
    const c={profiles:load(dir),sources:[],found:[],trial:null};
    contexts.set(dir,c);
    return fields.map((f,i)=>{
        const field=i<2&&!available(f.field)&&available('statusACFront')?'statusACFront':f.field;
        c.sources.push(field);
        c.found.push(available(field));
        function decode(v){
            const p=profile(c,i),trial=c.trial;
            if(!p&&!trial)return null;
            const data=extract(i,field,v);
            if(trial){
                if(trial.i===i){
                    trial.actual=data;
                    trial.at=Date.now();
                    // Never write intermediate comparison steps to the archive.
                    return null;
                }
                for(const key of Object.keys(data)){
                    const channel=i+'-'+key,n=data[key];
                    if(n===null)continue;
                    if(own(trial.other,channel)&&trial.other[channel]!==n)trial.sync=true;
                    trial.other[channel]=n;
                }
            }
            return p?read(data[p.key],p.scale):null;
        }
        return Object.assign({},f,{field,decode});
    });
}

function screen(dir,trips,usable){
    let opened=false,i=0,note='',session=null,reset=false;
    const context=()=>contexts.get(dir);
    const connected=()=>!trips.health||!['offline','missing','error'].includes(trips.health().state[fields[i].key]);
    function stop(){
        if(session)session.trial=null;
        session=null;note='';reset=false;
    }
    function cancel(){stop();opened=false;}
    function active(){
        const c=context();
        if(session&&(session!==c||!connected())){stop();note='Связь обновилась. Повторите сверку.';}
        if(!session)return null;
        const t=session.trial,age=Date.now()-t.start;
        if(t.sync||age<0||age>120000){
            stop();
            note=t.sync?'Изменилась другая зона. Отключите SYNC и повторите.':'Время истекло. Повторите сверку.';
            return null;
        }
        return t;
    }
    function fresh(t){
        const age=Date.now()-t.at;
        return !!t.actual&&age>=0&&age<=15000;
    }
    function compare(t){
        if(!fresh(t)){note='Поверните регулятор и верните указанную температуру.';return;}
        const goal=points[t.step];
        const matches=t.step?t.matches:Object.keys(t.actual).map(key=>({field:session.sources[i],key,scale:t.actual[key]/goal}));
        t.matches=matches.filter(p=>[1,2].includes(p.scale)&&read(t.actual[p.key],p.scale)===goal);
        if(!t.matches.length){note='Совпадений нет. Проверьте температуру на панели.';return;}
        t.step++;t.actual=null;note='';
        if(t.step===points.length&&t.matches.length!==1){
            stop();note='Подходят несколько полей. Зона не подтверждена.';
        }
    }
    function act(key){
        if(key==='calibrate'&&usable()&&trips.recording()){cancel();opened=true;return true;}
        if(!opened||key.startsWith('section-')){cancel();return false;}
        if(key==='targetsBack'||!usable()||!trips.recording()){cancel();return true;}
        const c=context(),t=active();
        if(/^zone(DR|PS)R?$/.test(key)){stop();i=zones.indexOf(key.slice(4));}
        else if(key==='targetCancel')stop();
        else if(key==='targetStart'&&c&&c.found[i]&&!t&&connected()){
            stop();session=c;
            c.trial={i,step:0,start:Date.now(),actual:null,other:Object.create(null)};
        }else if(key==='targetPoint'&&t&&t.step<points.length)compare(t);
        else if(key==='targetForget'&&!t&&profile(c,i))reset=true;
        else if((key==='targetSave'&&t&&t.step===points.length)||(key==='targetClear'&&reset)){
            try{
                save(dir,c,i,reset?null:t.matches[0]);
                const clear=reset;
                stop();note=clear?'Сверка удалена. История сохранена.':'Сохранено. Верните регулятор в исходное положение.';
            }catch(_){note='Не удалось сохранить. Проверьте свободное место.';}
        }
        return true;
    }
    function draw(u){
        if(!opened)return false;
        if(!trips.recording()||!usable()){cancel();return false;}
        const {txt,button,box,aqua,muted,orange,ink}=u;
        const c=context(),t=active(),p=profile(c,i),found=c&&c.found[i]&&(t||connected());
        zones.forEach((side,j)=>button('zone'+side,names[j],360+j*302,119,294,57,i===j?'sel':''));
        box(360,186,1200,247);
        const line=(s,y,size,color)=>txt(s,386,y,size,color||ink,1145);
        const action=(key,label,disabled)=>button(key,label,1080,446,480,61,'main',disabled);
        button('targetsBack','К климату',360,446,260,61);
        if(t||reset)button('targetCancel','Отмена',640,446,250,61);
        if(reset){
            line('Забыть сверку этой зоны?',245,31);
            line('Прежняя история останется. Для новых замеров нужна повторная сверка.',302,24,muted);
            action('targetClear','Забыть сверку');
        }else if(!t){
            line(!found?'Нет подписки для этой зоны':p?'Сверка сохранена':'Температура пока не подтверждена',233,29,p&&found?aqua:ink);
            line(!found?'Сверьте доступные сигналы в «Каталог / Климат».':
                'На стоянке отключите SYNC. Меняйте только выбранную зону.',282,25);
            line(p?p.field+' / '+p.key:'Порядок сверки     20  /  20,5  /  21  /  20 °C',335,24,muted);
            action('targetStart',p?'Повторить сверку':'Начать сверку',!found);
            if(p)button('targetForget','Забыть',640,446,250,61);
        }else if(t.step===points.length){
            line('Все четыре показания совпали',232,31,aqua);
            line(t.matches[0].field+' / '+t.matches[0].key,282,23,muted);
            line('Остальные зоны не менялись? Подтвердите показания панели.',337,24);
            action('targetSave','Подтвердить и сохранить');
        }else{
            line('Шаг '+(t.step+1)+' из 4    ·    Установите '+String(points[t.step]).replace('.',',')+' °C',235,31,aqua);
            line('Меняйте только эту зону при отключённой синхронизации.',285,24);
            line(!fresh(t)?'Ждём изменения ручки температуры':Object.keys(t.actual).length?
                'Сигнал получен. Сверьте число на панели.':'В ответе нет подходящего поля температуры.',336,24,muted);
            action('targetPoint','На панели выставлено',!fresh(t));
        }
        if(note)line(note,401,23,orange);
        return true;
    }
    return {draw,act,cancel,unverified:key=>!profile(context(),zones.indexOf(key.slice(6)))};
}

module.exports={fields,createFields,screen,validZone};
