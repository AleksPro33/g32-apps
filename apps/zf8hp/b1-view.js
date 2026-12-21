'use strict';
const G = require('./kit/gauges');
const { withAlpha } = require('./kit/canvas');
const { LIMIT } = require('./b1-history');
const packs = ['A','B','C','D','E'];
const blue = '#8bcaff', mint = '#5ddbc7';
const sign = v => (v > 0 ? '+' : '') + v;
const pad = n => ('0'+n).slice(-2);
function stamp(at,short) {
    const d = new Date(at);
    return pad(d.getDate())+'.'+pad(d.getMonth()+1)+'.'+d.getFullYear()+'   '+
        pad(d.getHours())+':'+pad(d.getMinutes())+(short?'':':'+pad(d.getSeconds()));
}
function draw(c,t,page,archive,view) {
    const rows = archive.rows, pack=view.pack, extra=c.extra||0;
    const oil=pack===packs.length, unit=view.fahr?'°F':'°C';
    const temp=v=>Number.isInteger(v)?(view.fahr?Math.round(v*9/5+32):v):null;
    const degrees=v=>Number.isInteger(v)?temp(v):'—';
    const txt=(v,x,y,size,color,align) => c.text(String(v),x,y,size,color||t.text,{align:align||'left'});
    const button=(key,title,x,w,fn,primary,disabled) =>
        G.button(c,t,x,443+extra,w,55,title,fn,{key:'b1-'+key,primary:!!primary,busy:!!disabled});
    txt(page===1?(oil?'Масло АКПП':'Муфта '+packs[pack])+'   /   Изменения по времени':
        'История   /   Давление, мбар   ·   Время, мс',28,76,25);
    txt('В истории   '+rows.length+' / '+LIMIT,1570,76,21,t.dim,'right');
    if (page===2) {
        const offset=view.offset=Math.max(0,Math.min(view.offset,Math.floor((rows.length-1)/6)*6));
        G.panel(c,t,24,97,1552,325,'Дата и время ГУ');
        packs.forEach((v,i)=>txt(v,390+i*213,138,24,blue,'center'));
        txt('Масло, '+unit,1460,138,23,blue,'center');
        if (!rows.length) txt(archive.blocked?archive.note:'Ждём полный замер давления и времени',800,272,26,t.dim,'center');
        const visible=rows.slice().reverse().slice(offset,offset+6);
        visible.forEach((r,i)=>{
            const y=188+42*i;
            txt(stamp(r.at),46,y,21,t.dim);
            const color=i===0&&!offset?mint:t.text;
            packs.forEach((_,j)=>txt(sign(r.pressure[j])+'  /  '+sign(r.time[j]),390+j*213,y,23,color,'center'));
            txt(r.mismatch?degrees(r.t6000)+' / '+degrees(r.tDA12):degrees(r.oil),
                1460,y,23,r.mismatch?t.warn:color,'center');
        });
        txt(rows.length?'Новые сверху     ·     '+(offset+1)+'–'+Math.min(offset+6,rows.length)+' из '+rows.length:'Архив хранится на ГУ',32,478+extra,22,t.dim);
        if (visible.some(r=>r.mismatch))
            txt('Расхождение температур   ·   6000 / DA12',575,478+extra,21,t.warn);
        button('newer','Новее',1100,216,()=>{view.offset-=6;},false,!offset);
        button('older','Старше',1332,216,()=>{view.offset+=6;},false,offset+6>=rows.length);
        return;
    }
    // Both oil charts share time and temperature axes. Older archives have no oil fields.
    const temperatures=[];
    const start=oil?rows.findIndex(r=>Number.isInteger(r.t6000)||Number.isInteger(r.tDA12)):0;
    const timeline=start>0?rows.slice(start):rows;
    if (oil) timeline.forEach(r=>{
        if (Number.isInteger(r.t6000)) temperatures.push(temp(r.t6000));
        if (Number.isInteger(r.tDA12)) temperatures.push(temp(r.tDA12));
    });
    function chart(x,key,title,color) {
        G.panel(c,t,x,97,765,320,title);
        if (!rows.length) {
            txt(archive.blocked?'Архив недоступен':'Пока нет сохранённых замеров',x+382,267,24,t.dim,'center');
            return;
        }
        const first=timeline[0],last=timeline[timeline.length-1],series=timeline.map(r=>oil?temp(r[key]):r[key][pack]);
        const values=series.filter(Number.isInteger);
        if (!values.length) {
            txt('Нет сохранённых показаний '+key.slice(1),x+382,267,24,t.dim,'center');
            return;
        }
        const v=series[series.length-1],delta=values[values.length-1]-values[0];
        txt(oil?(v===null?'—':v+' '+unit):sign(v),x+735,145,35,color,'right');
        if (values.length===1) {
            const only=timeline[series.indexOf(values[0])];
            txt('Первый замер   ·   '+stamp(only.at)+(oil?'   ·   '+values[0]+' '+unit:''),x+382,250,24,t.text,'center');
            txt('График появится после второго замера',x+382,302,22,t.dim,'center');
            return;
        }
        const scale=oil?temperatures:values;
        const min=Math.min.apply(null,scale),max=Math.max.apply(null,scale);
        const step=Math.max(1,Math.ceil((max-min)/4));
        const mid=Math.round((max+min)/2),left=x+105,right=x+731;
        for(let i=-2;i<=2;i++){
            const y=255-i*39;
            txt(oil?mid+i*step:sign(mid+i*step),x+85,y+7,19,t.dim,'right');
            c.line(left,y,right,y,1,withAlpha(t.text,mid+i*step===0?0.42:0.14));
        }
        let prev=null;
        timeline.forEach((r,i)=>{
            if (series[i]===null) { prev=null; return; }
            const px=left+(right-left)*(r.at-first.at)/(last.at-first.at),py=255-(series[i]-mid)*39/step;
            if (prev) c.line(prev.x,prev.y,px,py,3,color);
            c.circle(px,py,i===timeline.length-1?6:3,oil&&r.mismatch?t.warn:color);
            prev={x:px,y:py};
        });
        txt(stamp(first.at,true),left,367,19,t.dim);
        txt(stamp(last.at,true),right,367,19,t.dim,'right');
        txt('Изменение за период   '+sign(delta)+(oil?' '+unit+'     ·     Замеров   '+values.length:''),left,399,20,color);
    }
    if (oil) {
        chart(24,'t6000','6000, '+unit,blue);
        chart(811,'tDA12','DA12, '+unit,mint);
    } else {
        chart(24,'pressure','Давление, мбар',blue);
        chart(811,'time','Быстрое наполнение, мс',mint);
    }
    txt('Показатель',34,480+extra,23,t.dim);
    packs.forEach((p,i)=>button('pack-'+i,p,245+i*130,113,()=>{view.pack=i;},i===pack));
    button('pack-5','Масло',895,180,()=>{view.pack=packs.length;},oil);
    const different=oil&&rows.some(r=>r.mismatch);
    txt(different?'Жёлтые точки — расхождения':'По сохранённым замерам',1558,480+extra,22,different?t.warn:t.dim,'right');
}
module.exports={draw,stamp};
