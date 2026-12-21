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
    const txt=(v,x,y,size,color,align) => c.text(String(v),x,y,size,color||t.text,{align:align||'left'});
    const button=(key,title,x,w,fn,primary,disabled) =>
        G.button(c,t,x,443+extra,w,55,title,fn,{key:'b1-'+key,primary:!!primary,busy:!!disabled});
    txt(page===1?'Муфта '+packs[pack]+'   /   Изменения по времени':
        'История   /   Давление, мбар   ·   Время, мс',28,76,25);
    txt('В истории   '+rows.length+' / '+LIMIT,1570,76,21,t.dim,'right');
    if (page===2) {
        const offset=view.offset=Math.max(0,Math.min(view.offset,Math.floor((rows.length-1)/6)*6));
        G.panel(c,t,24,97,1552,325,'Дата и время ГУ');
        packs.forEach((v,i)=>txt(v,460+i*244,138,24,blue,'center'));
        if (!rows.length) txt(archive.blocked?archive.note:'Ждём полный замер давления и времени',800,272,26,t.dim,'center');
        rows.slice().reverse().slice(offset,offset+6).forEach((r,i)=>{
            const y=188+42*i;
            txt(stamp(r.at),46,y,21,t.dim);
            packs.forEach((_,j)=>txt(sign(r.pressure[j])+'  /  '+sign(r.time[j]),460+j*244,y,23,i===0&&!offset?mint:t.text,'center'));
        });
        txt(rows.length?'Новые сверху     ·     '+(offset+1)+'–'+Math.min(offset+6,rows.length)+' из '+rows.length:'Архив хранится на ГУ',32,478+extra,22,t.dim);
        button('newer','Новее',1100,216,()=>{view.offset-=6;},false,!offset);
        button('older','Старше',1332,216,()=>{view.offset+=6;},false,offset+6>=rows.length);
        return;
    }
    function chart(x,key,title,color) {
        G.panel(c,t,x,97,765,320,title);
        if (!rows.length) {
            txt(archive.blocked?'Архив недоступен':'Пока нет сохранённых замеров',x+382,267,24,t.dim,'center');
            return;
        }
        const first=rows[0],last=rows[rows.length-1],values=rows.map(r=>r[key][pack]);
        const v=last[key][pack],delta=v-values[0];
        txt(sign(v),x+735,145,35,color,'right');
        if (rows.length===1) {
            txt('Первый замер   ·   '+stamp(first.at),x+382,250,24,t.text,'center');
            txt('График появится после второго замера',x+382,302,22,t.dim,'center');
            return;
        }
        const min=Math.min.apply(null,values),max=Math.max.apply(null,values);
        const step=Math.max(1,Math.ceil((max-min)/4));
        const mid=Math.round((max+min)/2),left=x+105,right=x+731;
        for(let i=-2;i<=2;i++){
            const y=255-i*39;
            txt(sign(mid+i*step),x+85,y+7,19,t.dim,'right');
            c.line(left,y,right,y,1,withAlpha(t.text,mid+i*step===0?0.42:0.14));
        }
        const pts=rows.map((r,i)=>[left+(right-left)*(r.at-first.at)/(last.at-first.at),255-(values[i]-mid)*39/step]);
        c.polyline(pts,3,color);
        pts.forEach((p,i)=>c.circle(p[0],p[1],i===pts.length-1?6:3,color));
        txt(stamp(first.at,true),left,367,19,t.dim);
        txt(stamp(last.at,true),right,367,19,t.dim,'right');
        txt('Изменение за период   '+sign(delta),left,399,20,color);
    }
    chart(24,'pressure','Давление, мбар',blue);
    chart(811,'time','Быстрое наполнение, мс',mint);
    txt('Выбор муфты',34,480+extra,23,t.dim);
    packs.forEach((p,i)=>button('pack-'+i,p,245+i*130,113,()=>{view.pack=i;},i===pack));
    txt('По сохранённым замерам',1558,480+extra,22,t.dim,'right');
}
module.exports={draw,stamp};
