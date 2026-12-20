'use strict';
// A schematic of the saved look, independent of LIN addresses and live overlays.
// Nothing in this view can command a lamp. The two preview buttons only select a side.
const { withAlpha: alpha } = require('./kit/canvas');
const fonts = require('./kit/fonts');
// Both Canvas and Recorder resolve the same app-local fonts module.
require('./cabin-art')(fonts);
const art = { font: 'g32cabin', literal: true };
const middle = { align: 'center', literal: true };
const regular = { literal: true };
const ink = '#09111e', edge = '#2c4057', ice = '#63d9ff';

function theme(base) {
    return Object.assign({}, base, { bg: '#060d17', text: '#f3f8ff', dim: '#afc1d7',
        crit: '#ff707b', sel: base.name === 'M Tricolour' ? ice : base.sel || base.accent });
}

function panel(cv, t, x, y, w, h, title) {
    cv.card(x, y, w, h, 14, [[0, '#142438'], [1, '#091320']]);
    cv.strokeRoundRect(x, y, w, h, 14, 1, edge);
    cv.roundRect(x + 17, y + 15, 4, 22, 2, t.sel);
    if (title) cv.text(String(title), x + 34, y + 35, 25, t.text, { font: 'bold' });
    return { x, y, w, h };
}

function glow(cv, line, rgb, w) {
    [[19, .06], [11, .13], [6, .26], [w, 1]].forEach(([size, opacity]) =>
        cv.polyline(line, size, alpha(rgb, opacity)));
    cv.polyline(line, 1, alpha('#ffffff', .46));
}

function cabin(cv, v) {
    const cx = 350;
    const colour = c => c.rgb.map(n => Math.round(n * (.22 + .78 * c.bright / 100)));
    const upper = colour(v.look.upper), lower = colour(v.look.lower);
    const decor = v.decorLower ? lower : upper;
    const half = [[0,62],[44,65],[76,75],[90,93],[97,128],[99,173],[103,209],
        [103,392],[96,446],[84,473],[65,486],[36,492],[0,494]];
    const map = (side, pts) => pts.map(([x, y]) => [cx + side*x, y]);
    const shell = map(1,half).concat(map(-1,half.slice(1,-1).reverse()));
    cv.fill(shell, '#152639');
    cv.polyline(shell.concat([shell[0]]), 2, '#617990');
    cv.roundRect(cx-88,153,176,278,43,ink);
    for (const sign of [-1,1]) {
        const points = a => map(sign,a);
        const line = (a,w,c) => cv.polyline(points(a),w,c);
        const fill = (a,c) => cv.fill(points(a),c);
        const flash = v.flash === sign;
        // Bonnet, lamps, side mirrors and glazing.
        fill([[0,72],[62,84],[86,122],[85,149],[0,131]], '#1a3046');
        line([[47,89],[59,106],[72,135]], 2, '#354b60');
        line([[8,80],[28,80],[29,72]], 3, '#07101a');
        line([[39,81],[63,85],[77,97]], 4, '#a7c7df');
        fill([[0,137],[57,142],[86,154],[76,188],[0,182]], '#060d17');
        line([[0,136],[56,141],[85,153],[92,174]], 2, '#48677e');
        fill([[54,145],[70,149],[41,179],[18,177]], '#142232');
        fill([[97,185],[118,193],[123,202],[98,200]], '#2e465d');
        line([[98,185],[117,192],[121,197]], 2, '#67849c');
        line([[93,190],[96,273],[96,376],[89,418]], 3, '#395169');
        line([[0,459],[62,450],[78,426]], 2, '#506a83');
        fill([[0,416],[75,417],[59,445],[0,452]], '#070f19');
        line([[34,476],[67,470],[80,458]], 3, '#bc4e63');
        // Front and rear seats, pockets and footwells.
        const x = cx + sign*42;
        for (const y of [232,340]) {
            cv.roundRect(x-30,y-22,60,37,11,alpha(lower,.14));
            glow(cv,[[x-20,y-16],[x+20,y-16]],lower,2);
            cv.card(x-28,y,56,66,13,[[0,'#2d4258'],[1,'#111f31']]);
            cv.strokeRoundRect(x-28,y,56,66,13,1,'#536880');
            cv.roundRect(x-18,y+4,36,37,7,'#162638');
            for (let i=0;i<4;i++) cv.line(x-13,y+11+i*7,x+13,y+11+i*7,1,'#33485c');
            cv.roundRect(x-21,y+44,42,19,6,'#354b62');
            cv.roundRect(x-16,y+46,32,14,5,'#1b2b40');
            line([[74,y+8],[74,y+38]], 3, lower);
        }
        glow(cv,points([[0,191],[54,191],[78,198]]),decor,3);
        for (const rear of [false,true]) {
            const active = flash && (!rear || !v.front);
            const strip = rear ? [[85,314],[85,377],[80,395]] : [[81,203],[85,227],[85,294]];
            if(!(v.dark===sign && (!rear || !v.front))) glow(cv,points(strip),active ? v.rgb : upper,active ? 6 : 3);
        }
    }
    const wheel = cx + (v.rhd ? 42 : -42);
    cv.circle(wheel,206,17,'#0a1422');
    cv.arc(wheel,206,14,17,0,360,'#a2b7c9');
    cv.polyline([[wheel-14,203],[wheel,207],[wheel+14,203]],3,'#7790a9');
    cv.line(wheel,205,wheel,220,3,'#7790a9');
    cv.circle(wheel,206,6,'#394e65');
    cv.roundRect(cx-11,207,22,101,6,'#293e54');
    cv.roundRect(cx-8,211,16,50,5,ink);
    cv.circle(cx,246,6,'#7f98ae');
    cv.roundRect(cx-8,267,16,36,5,'#142234');
}

// The displayed strips and hit rectangles use the same local artwork coordinates.
function touring(cv, v) {
    const x=5, y=54;
    cv.text('C',x,y,380,'#e1e9fa',art);
    cv.text('R',x,y,380,'#ff0a14',art);
    if(!v.look)return;
    const {upper,lower}=v.look;
    const zone=(id,a,b,w,h,part)=>{
        if(cv.own && v.pick && !v.fallback) cv.target(x+a,y+b,w,h,()=>v.pick(part),'map-'+id,4);
    };
    const pool=(a,b,d,c,k)=>cv.text('G',x+a,y+b,d*380/128,alpha(c.rgb,k*c.bright/100),art);
    const strip=(points,c,active)=>{
        const pts=points.map(([a,b])=>[a+x,b+y]);
        const level=c.bright/100;
        for(const [w,k] of [[34,.08],[18,.19],[9,.4],[active?6:3.5,1]]) {
            cv.polyline(pts,w,alpha(c.rgb,Math.pow(level,.65)*k));
        }
        cv.polyline(pts,1.3,alpha('#ffffff',.72*level));
    };
    const doors=[
        [1,'fr',false,[[286,71],[334,67],[404,57]],[284,34,139,56]],
        [1,'rr',true, [[484,67],[530,65],[589,58]],[463,34,146,56]],
        [-1,'fl',false,[[272,263],[328,266],[403,265]],[264,252,146,53]],
        [-1,'rl',true, [[423,264],[514,262],[586,258]],[412,249,186,56]]
    ];
    for(const [side,id,rear,points,box] of doors){
        if(v.dark===side && (!rear || !v.front)) continue;
        const lit=v.flash===side && (!rear || !v.front);
        const c=lit?{rgb:v.rgb,bright:100}:v.lamp?v.lamp(id):upper;
        const [a,b]=points[1];
        pool(a,b,105,c,lit ? .65 : .26);
        for(const shift of [-34,34]) pool(a+shift,b+side*7,92,c,lit ? .54 : .26);
        strip(points,c,lit);
        zone(id,...box,'upper');
    }
    const decor=v.decorLower?'lower':'upper';
    strip([[275,75],[279,120],[287,131],[291,157]],v.lamp?v.lamp('dash'):v.look[decor]);
    zone('dash',223,72,61,107,decor);
    for(const [id,a,b,l,top,w,h] of [
        ['fr',305,143,291,90,75,90],['rr',483,144,447,90,84,90],
        ['fl',306,238,262,189,78,63],['rl',489,224,447,186,84,63]
    ]){
        const floor=v.lamp?v.lamp('floor-'+id):lower;
        pool(a,b,128,floor,.48);
        for(const off of [-14,12]) pool(a,b+off,88,floor,.54);
        zone('floor-'+id,l,top,w,h,'lower');
    }
}

const start=1234, end=1486;
function sliderAt(x,y){
    if(x<start-15 || x>end+15) return null;
    return Math.abs(y-119)<=34?'upper':Math.abs(y-231)<=34?'lower':null;
}
function sliderValue(x) {
    return Math.max(5,Math.min(100,Math.round(5+95*(x-start)/(end-start))));
}
function keys(cv,accent) {
    const target=(key,x,y,w,h,fn)=>{ if(cv.own && fn) cv.target(x,y,w,h,fn,key,4); };
    const keycap=(id,x,y,w,h,fn,active)=>{
        cv.card(x,y,w,h,4,active?[[0,alpha(accent,.35)],[1,alpha(accent,.12)]]:[[0,'#2c343e'],[1,'#11161c']]);
        cv.line(x+3,y,x+w-3,y,1,active?accent:'#606a78');
        target(id,x,y,w,h,fn);
    };
    return {target,keycap};
}
function dashboard(cv, t, v) {
    const dim='#b5bfcb', text='#f7f9ff', seam='#3b434e';
    const {target,keycap}=keys(cv,v.rgb);
    const chevron=(x,y)=>cv.polyline([[x-8,y-10],[x+2,y],[x-8,y+10]],3,dim);
    const swatch=(y,rgb)=>{
        cv.circle(863,y,24,alpha(rgb,.2));
        cv.circle(863,y,17,rgb);
        cv.arc(863,y,16,17,0,360,alpha(text,.4));
    };
    cv.roundRect(0,36,1600,484,0,'#000000');
    const detailed=!v.rhd && fonts.has('g32cabin');
    const model=v.modelLook?Object.assign({},v,{look:v.modelLook}):v;
    if(detailed){
        touring(cv,model);
        cv.text('G32',30,83,32,text,regular);
        cv.text('LIGHT',101,83,32,dim,regular);
    }else{
        cabin(cv,model);
        target('map-dash',262,161,176,42,()=>v.pick(v.decorLower?'lower':'upper'));
        for(const side of [-1,1]){
            target('map-door-'+side,side===1?425:225,203,50,207,()=>v.pick('upper'));
            target('map-floor-'+side,side===1?350:275,203,75,207,()=>v.pick('lower'));
        }
    }
    for (const side of [-1,1]) {
        const x=detailed?(side<0?24:576):(side<0?14:487), y=detailed?446:231;
        const on=v.side===side, a=x+(side<0?44:160), b=y+30;
        keycap(side<0?'demo-left':'demo-right',x,y,204,60,()=>v.preview(side),on);
        const c=on?v.rgb:text;
        cv.line(a-17,b,a+17,b,3,c);
        cv.polyline([[a+side*5,b-12],[a+side*17,b],[a+side*5,b+12]],3,c);
        cv.text(side<0?'Левый':'Правый',x+102-side*19,y+39,26,text,middle);
    }
    if(detailed) cv.text('Проверка на экране',402,484,23,dim,middle);
    else cv.text('Проверка на экране',581,324,20,dim,middle);
    cv.card(813,41,777,335,0,[[0,'#141a21'],[1,'#070a0e']]);
    for(const y of [152,264,376]) cv.line(826,y,1578,y,1,seam);
    ['upper','lower'].forEach((part,i)=>{
        const y=96+i*112, c=v.look[part], id='home-'+part;
        swatch(y,c.rgb);
        cv.text(i?'Нижняя зона':'Верхняя зона',907,y-3,29,text,regular);
        const note=i?(v.decorLower?'Панель и низ салона':'Ноги и карманы'):(v.decorLower?'Двери':'Панель и двери');
        cv.text(note,907,y+30,21,dim,regular);
        chevron(1138,y);
        target(id,822,y-52,326,104,()=>v.pick(part));
        for(const step of [-1,1]){
            const a=step<0?1184:1536;
            keycap(id+(step<0?'-minus':'-plus'),a-29,y-8,58,62,()=>v.adjust(part,step*5));
            cv.line(a-11,y+23,a+11,y+23,3,text);
            if(step>0) cv.line(a,y+12,a,y+34,3,text);
        }
        const b=y+23, knob=start+(end-start)*(c.bright-5)/95;
        cv.text('Яркость',start,y-7,22,dim,regular);
        cv.text(c.bright+'%',end,y-7,27,text,{align:'right',literal:true});
        cv.roundRect(start,b-3,end-start,6,3,'#48505d');
        if(knob>start) cv.roundRect(start,b-3,knob-start,6,3,c.rgb);
        cv.circle(knob,b,16,alpha(c.rgb,.30));
        cv.circle(knob,b,10,text);
    });
    swatch(320,v.rgb);
    cv.text('Поворотники',907,317,29,text,regular);
    cv.text((v.front?'Только передние':'Передние и задние')+(v.sync?'   /   Синхронно':'   /   Без синхронизации'),907,350,22,dim,regular);
    chevron(1356,320);
    target('home-turn',822,268,545,104,v.turns);
    cv.text(v.enabled?'Вкл.':'Выкл.',1426,328,24,text,middle);
    cv.roundRect(1475,301,82,38,19,v.enabled?t.sel:'#414953');
    cv.circle(v.enabled?1537:1495,320,15,text);
    target('home-glow',1372,275,206,90,v.toggle);
    cv.text(v.status,1201,418,22,v.warn?t.warn:dim,middle);
    const actions=[['all','Весь салон',()=>v.pick('all')],['original',v.on?'Штатный цвет':'Мой цвет',v.toggleLook],['fav','В избранное',v.save]];
    actions.forEach(([id,label,fn],i)=>{
        const x=819+i*256;
        keycap('home-'+id,x,446,246,60,fn);
        cv.text(label,x+123,485,25,text,middle);
    });
}

module.exports={ theme, panel, dashboard, sliderAt, sliderValue, keys, touring, cabin };
