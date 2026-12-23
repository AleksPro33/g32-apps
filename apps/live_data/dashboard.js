'use strict';

// The overview uses fixed metric units. Input has already passed the live signal
// decoder and its age checks. Never infer a tyre unit or a fuel flow from the tank.
const corners = ['FL','FR','RL','RR'];
const finite = Number.isFinite;
const number = v => v && !v.bad && !v.stale && !v.raw && finite(v.n) ? v.n : null;
function snapshot(read, diag, pressureUnit, reason) {
    const n = id => number(read(id));
    const torque = n('torque'), rpm = n('rpm'), gear = read('gear');
    const power = finite(torque) && finite(rpm) ? Math.max(0, torque) * rpm / 9549 * 1.35962162 : null;
    const avg = read('avgCons1'), flow = n('flow'), speed = n('speed');
    const perHour = finite(speed) && speed < 5;
    const instant = finite(flow) && finite(speed) ? (perHour ? flow : flow * 100 / speed) : null;
    const unit = ['BAR','KPA','PSI'].includes(pressureUnit) ? pressureUnit : null;
    // Both TPMS signals are decoded to bar upstream. Compare exactly what is displayed.
    const pressure = id => {
        const v = n(id);
        return unit && finite(v) && v >= 0 && v < 10 ? Math.round(v*10)/10 : null;
    };
    return {
        torque, power, gear: gear && !gear.dim && !gear.bad && !gear.stale ? gear.text : null,
        oil: n('oil'), coolant: n('coolant'), atf: diag.atf, soot: diag.soot, regen: diag.regen,
        battery: n('battery'), tank: n('tank'), range: n('range'),
        avg: avg && avg.u === 'l/100km' ? number(avg) : null,
        instant, perHour, reason: finite(flow) ? 'Нет скорости' : reason,
        pressureUnit: unit,
        tyres: corners.map(k => {
            const pt = pressure('pt'+k);
            return {p:pressure('p'+k), pt:pt > 0 ? pt : null, t:n('t'+k)};
        })
    };
}

// Top view, facing up. Each pressure and temperature shares a row with its
// own tyre. Colour identifies the wheels, never an inferred pressure limit.
function car(cv, cx, cy, ink, accent) {
    const body = '#344355', glass = '#111922', rim = '#77899e';
    const path = (pts,w,c) => cv.polyline(pts.map(p=>[cx+p[0],cy+p[1]]),w,c);
    const pane = (l1,l2,y1,y2,c) => cv.quad([[cx-l1,cy+y1],[cx+l1,cy+y1],[cx+l2,cy+y2],[cx-l2,cy+y2]],c);
    cv.roundRect(cx-56,cy-135,112,270,30,body);
    cv.strokeRoundRect(cx-56,cy-135,112,270,30,2,rim);
    cv.roundRect(cx-49,cy-128,98,253,25,'#425367');
    pane(47,36,-63,-28,glass);
    pane(35,44,55,91,glass);
    cv.roundRect(cx-33,cy-23,66,74,9,body);
    for (const sign of [-1,1]) {
        const x = n => cx + sign*n;
        cv.quad([[x(48),cy-55],[x(38),cy-25],[x(38),cy+54],[x(48),cy+79]],glass);
        path([[sign*48,10],[sign*38,10]],3,rim);
        path([[sign*26,-111],[sign*38,-74]],2,rim);
        path([[sign*20,-124],[sign*40,-119],[sign*45,-112]],4,ink);
        path([[sign*21,124],[sign*41,120],[sign*47,114]],4,'#e34950');
        cv.roundRect(x(60)-6,cy-48,12,16,5,rim);
        for (const axle of [-85,85]) {
            cv.roundRect(x(57)-8,cy+axle-25,16,50,5,glass);
            cv.roundRect(x(57)-5,cy+axle-22,10,44,4,accent);
        }
    }
}

function draw(cv, t, G, d) {
    const extra = cv.extra || 0, dim = t.dim, ink = t.text, blue = t.stripes && t.stripes.length > 1 ? t.stripes[0] : t.cold;
    const hair = G.withAlpha(ink,0.17);
    const text = (s,x,y,size,c,align,font) => cv.text(s,x,y,size,c||ink,{literal:true, align:align||'left',font:font||'bold'});
    const fmt = (n,dec) => finite(n) ? n.toFixed(dec || 0).replace('.',',') : '—';
    function metric(n,unit,x,y,w,size,dec,color) {
        const label = fmt(n,dec), us = Math.min(24, Math.round(size*0.49));
        if (!finite(n)) { text('—',x,y,size*0.72,dim); return; }
        const space = cv.textWidth(unit,us,{font:'bold'})+10;
        let sz = size;
        while (sz > 23 && cv.textWidth(label,sz,{font:'num'}) + space > w) sz-=2;
        const numW = cv.textWidth(label,sz,{font:'num'});
        text(label,x,y,sz,color || ink,'left','num');
        text(unit,x+numW+8,y,us,dim);
    }
    function rail(x,y,w,n,limit) {
        const gap = 3, segments = 20, step = w/segments;
        const fraction = finite(n) ? G.clamp(n/limit,0,1) : 0;
        for(let i=0;i<segments;i++) {
            cv.fillRect(x+step*i,y,step-gap,8,t.track);
            const fill = G.clamp(fraction*segments-i,0,1)*(step-gap);
            if (fill>0) cv.fillRect(x+step*i,y,fill,8,blue);
        }
    }
    const lower = 350, offset = extra/2;
    G.panel(cv,t,24,52,548,286,'Двигатель');
    text(d.gear || '—',548,95,34,blue,'right');
    cv.fillRect(298,118,1,190,hair);
    text('Момент',46,147,24,dim);
    text('Мощность · расчёт',318,147,23,dim);
    metric(d.torque,'Н·м',46,237,235,78);
    metric(d.power,'л.с.',318,237,234,78);
    rail(46,262,232,d.torque,800);
    rail(318,262,232,d.power,400);
    text('0',46,306,20,dim);
    text('800',278,306,20,dim,'right');
    text('0',318,306,20,dim);
    text('400',550,306,20,dim,'right');

    G.panel(cv,t,24,lower,548,162,'Температуры');
    ['Масло ДВС','ОЖ','Масло АКПП'].forEach((label,i)=>{
        const x = 44+i*180;
        if (i) cv.fillRect(x-14,413,1,78+extra,hair);
        text(label,x,431+offset,22,dim);
        metric([d.oil,d.coolant,d.atf][i],'°C',x,491+offset,154,50);
    });

    G.panel(cv,t,584,52,496,286,'Топливо');
    cv.fillRect(832,110,1,196,hair);
    cv.fillRect(604,208,456,1,hair);
    text('В баке',606,131,22,dim);
    text('Запас хода',852,131,22,dim);
    metric(d.tank,'л',606,190,210,56);
    metric(d.range,'км',852,190,210,56);
    text('Мгновенный',606,240,22,dim);
    text('Средний · БК 1',852,240,22,dim);
    if (finite(d.instant)) metric(d.instant,d.perHour?'л/ч':'л/100 км',606,297,215,48,1);
    else {
        text('—',606,279,33,dim);
        text(d.reason==='Нет OBD 5E в списке блока'?'Нет данных от DDE':d.reason,606,314,18,dim);
    }
    metric(d.avg,'л/100 км',852,297,210,48,1);

    G.panel(cv,t,584,lower,242,162,'Сажа DPF');
    G.panel(cv,t,838,lower,242,162,'Заряд АКБ');
    const active = d.regen === 'active', requested = d.regen === 'requested';
    const status = active ? 'Идёт регенерация' : requested ? 'Есть запрос' :
        d.regen === 'idle' ? 'Нет запроса' : 'Статус неизвестен';
    const color = active ? t.warn : requested ? blue : dim;
    cv.roundRect(606,415+offset,12,12,6,color);
    text(status,626,429+offset,20,color);
    text('12 В',860,429+offset,20,dim);
    metric(d.soot,'г',606,491+offset,198,54,2);
    metric(d.battery,'%',860,491+offset,198,54);

    G.panel(cv,t,1092,52,484,460,'Шины');
    text('TPMS',1554,93,21,dim,'right');
    const cy = 301+offset;
    car(cv,1334,cy,ink,blue);
    text('Перед',1334,cy-153,20,dim,'center');
    text('Зад',1334,cy+166,20,dim,'center');
    d.tyres.forEach((v,i)=>{
        const x = i%2 ? 1424 : 1112, y = cy+(i<2?-85:85);
        // A continuous visual comparison in either direction, without a safety threshold.
        const steps = finite(v.p) && finite(v.pt) ? Math.round(Math.abs(v.p-v.pt)*10) : 0;
        const color = steps ? G.mix('#ffd17c','#ff6143',1-1/steps) : ink;
        metric(v.p,'бар',x,y-12,138,46,1,color);
        text('Цель '+fmt(v.pt,1)+(finite(v.pt)?' бар':''),x,y+19,22,dim);
        text(fmt(v.t)+(finite(v.t)?' °C':''),x,y+54,29,dim);
    });
    if (!d.pressureUnit) text('Единица давления неизвестна',1334,500+extra,19,t.warn,'center');
}
module.exports = { snapshot, draw };
