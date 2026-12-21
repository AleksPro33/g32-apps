'use strict';
// Manual workshop observations. Never feed these into the live signal stream.
const path=require('path'),fs=require('fs');
const types=['front','rear','battery'],names=['Передняя ось','Задняя ось','АКБ 12 В'];
const odo=['Пробег','км',0,9999999,0];
const pads=[odo,...['Слева внутри','Слева снаружи','Справа внутри','Справа снаружи',
    'Новая накладка','Предел'].map(k=>[k,'мм',0,40,2])];
const battery=[odo,['На клеммах','В',0,20,3],['Ток (+ заряд)','А',-2000,2000,2],
    ['Температура','°C',-70,120,1],['Состояние SOH','%',0,100,1]];
const layout=k=>k==='battery'?battery:pads;
function valid(row){
    if(!row||!types.includes(row.kind)||!Number.isSafeInteger(row.at)||row.at<=0||row.at>8640000000000000||
        !Array.isArray(row.v)||row.v.length!==layout(row.kind).length||typeof row.changed!=='boolean')return false;
    const a=row.v;
    if(!layout(row.kind).every((f,i)=>a[i]===null||Number.isFinite(a[i])&&a[i]>=f[2]&&a[i]<=f[3]&&
        Number(a[i].toFixed(f[4]))===a[i]))return false;
    if(row.kind==='battery')return !row.changed&&a.slice(1).some(v=>v!==null);
    if(row.changed&&a[0]===null)return false;
    if(a[5]!==null||a[6]!==null){
        if(a[5]===null||a[6]===null||a[5]<=a[6]||a[6]<=0||a.slice(1,5).some(n=>n>a[5]))return false;
    }
    return row.changed||a.slice(1,5).some(v=>v!==null);
}
function summary(row){
    if(row.kind==='battery')return 'Замер вручную   ·   ток со знаком «+» при заряде';
    const a=row.v,values=a.slice(1,5).filter(n=>n!==null);
    if(!values.length)return 'Замена комплекта';
    const min=Math.min(...values);
    const wear=values.length===4&&a[5]>a[6]?'     Износ по минимуму   '+
        Math.min(100,Math.round((a[5]-min)*100/(a[5]-a[6])))+' %':'';
    return 'Мин.   '+String(min).replace('.',',')+' мм     Замерено   '+values.length+' / 4'+wear;
}
function load(dir){
    const file=path.join(dir,'lab-inspections.json');
    try{
        if(fs.statSync(file).size>65536)throw Error();
        const data=JSON.parse(fs.readFileSync(file,'utf8'));
        if(data.version!==1||!Array.isArray(data.rows)||data.rows.length>240||!data.rows.every(valid))throw Error();
        return data.rows.map(r=>({kind:r.kind,at:r.at,v:r.v,changed:r.changed}));
    }catch(e){if(e.code==='ENOENT')return [];throw e;}
}
function create(dir,health,clock=Date.now){
    const file=path.join(dir,'lab-inspections.json');
    let archive=[],locked=false,kind=null,index=0,edit=null,item=0,value='',note='';
    try{archive=load(dir);}catch(_){locked=true;}
    const rows=()=>archive.filter(row=>row.kind===kind);
    function cancel(){kind=null;edit=null;index=0;note='';}
    function select(i){item=i;value=edit.v[i]===null?'':String(edit.v[i]);}
    function commit(){
        const n=value===''?null:Number(value),f=layout(kind)[item];
        if(n!==null&&(!Number.isFinite(n)||n<f[2]||n>f[3]||Number(n.toFixed(f[4]))!==n)){
            note='Проверьте значение и единицу';return false;
        }
        edit.v[item]=n;return true;
    }
    function act(k){
        if(k==='inspect'||k==='testBattery'){cancel();kind=k==='inspect'?'front':'battery';return true;}
        if(!kind)return false;
        note='';
        if(k==='leaveLog'){cancel();return true;}
        if(!edit){
            if(k==='axle'){index=0;kind=kind==='front'?'rear':'front';}
            if(k==='prior')index=Math.min(index+1,Math.max(0,rows().length-1));
            if(k==='recentLog')index=Math.max(0,index-1);
            if(k==='newLog'&&!locked){
                edit={kind,v:layout(kind).map(()=>null),changed:false};
                const d=health();
                if(d.age.odo<=60000&&d.recent.odo)edit.v[0]=d.recent.odo.values.odo[0];
                select(edit.v[0]===null?0:1);
            }
            return true;
        }
        if(k==='discardLog'){edit=null;return true;}
        if(/^input[0-6]$/.test(k)&&+k.slice(-1)<edit.v.length&&commit())select(+k.slice(-1));
        if(/^num[0-9]$/.test(k)&&value.length<9)value+=k.slice(-1);
        if(k==='erase')value=value.slice(0,-1);
        if(k==='decimal'&&!value.includes('.'))value+=(value===''||value==='-'?'0':'')+'.';
        if(k==='sign')value=value[0]==='-'?value.slice(1):'-'+value;
        if(k==='changed'&&kind!=='battery')edit.changed=!edit.changed;
        if(k==='saveLog'&&commit()){
            edit.at=clock();
            if(!valid(edit)){
                note=kind==='battery'?'Нужен хотя бы один замер':'Нужен замер или замена с пробегом. Проверьте пару «Новая / Предел».';
                return true;
            }
            try{
                const next=[edit].concat(archive).slice(0,240);
                const json=JSON.stringify({version:1,rows:next});
                if(Buffer.byteLength(json)>65536)throw Error();
                fs.writeFileSync(file+'.tmp',json,{mode:384});
                fs.renameSync(file+'.tmp',file);
                try{require('./outbox').changed(dir,'inspection');}catch(_){}
                archive=next;edit=null;index=0;
            }catch(_){note='Не сохранено. Проверьте память ГУ.';}
        }
        return true;
    }
    function draw(u,date){
        if(!kind)return false;
        const {txt,button,box,aqua,muted,orange,ink}=u;
        const list=rows(),r=edit||list[index],isBat=kind==='battery';
        const title=names[types.indexOf(kind)]+'   ·   '+(edit?'Новый замер на стоянке':r?date(r.at)+'    '+(index+1)+' / '+list.length:'Записей пока нет');
        txt(title,365,145,25,aqua,860);
        if(!edit&&!isBat)button('axle',kind==='front'?'К задней оси':'К передней оси',1240,117,320,51);
        const cols=layout(kind);
        cols.forEach((f,i)=>{
            const x=360+i%2*341,y=173+Math.floor(i/2)*58,on=edit&&item===i;
            box(x,y,331,51,on?'#135051':'#102337');
            txt(f[0],x+13,y+33,21,on?aqua:muted,181);
            const n=on?value:r&&r.v[i];
            txt(n===null||n===undefined||n===''?'—':String(n).replace('.',',')+' '+f[1],x+318,y+33,22,ink,133,'right');
            if(edit)u.hit('input'+i,x,y,331,51);
        });
        if(edit){
            const f=cols[item];
            ['1','2','3','4','5','6','7','8','9','decimal','0','erase'].forEach((key,i)=>{
                button(i===9||i===11?key:'num'+key,i===9?',':i===11?'Стереть':key,
                    1060+i%3*169,173+Math.floor(i/3)*58,158,51,'',i===9&&!f[4]);
            });
            if(isBat)button('sign','Знак  + / -',701,347,330,51,'',f[2]>=0);
            else button('changed',edit.changed?'Замена отмечена':'Отметить замену',701,347,330,51,edit.changed?'sel':'');
            txt(note||(isBat?'Введите показания прибора. Ток заряда положительный.':'Толщина накладки без основания. Для расчёта износа нужны все 4 замера, новая и предельная толщина.'),
                365,429,21,note?orange:muted,1190);
            button('discardLog','Отмена',360,446,315,61);
            button('saveLog','Сохранить замер',1160,446,400,61,'main');
        }else{
            txt(isBat?'Показания прибора':'Фрикционный слой',1060,211,25,ink,492);
            txt(isBat?'Ввод вручную':'Только ручные замеры, мм',1060,251,22,muted,492);
            if(!isBat){
                const replacement=list.slice(index).find(e=>e.changed);
                if(replacement){
                    const d=health(),km=d.recent.odo;
                    txt('Замена при   '+replacement.v[0]+' км',1060,299,23,aqua,490);
                    const current=index===0&&d.age.odo<=60000&&km?km.values.odo[0]:r.v[0];
                    if(current!==null&&current>=replacement.v[0])txt('С замены   '+(current-replacement.v[0])+' км',1060,338,23,ink,480);
                }
            }
            txt(locked?'Журнал повреждён. Запись заблокирована.':r?summary(r):'Нажмите «Новый замер», чтобы записать показания.',365,427,23,locked?orange:muted,1190);
            button('leaveLog','К списку',360,446,237,61);
            button('prior','Раньше',610,446,255,61,'',index+1>=list.length);
            button('recentLog','Позже',878,446,255,61,'',index===0);
            button('newLog','Новый замер',1146,446,414,61,'main',locked);
        }
        return true;
    }
    return {cancel,act,draw};
}
module.exports={valid,summary,create,load,layout};
