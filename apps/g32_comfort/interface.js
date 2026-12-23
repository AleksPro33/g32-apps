'use strict';
// Native MGU canvas. Adapted from design/build-car.js, now maintained here.
const monitor=require('./monitor'); const panel=require('./comfort-panel');
const {OP,atlasId,pack}=require('./kit/record');
const pages=require('./art');
pages.forEach((f,i)=>{
    f.alpha=require('zlib').inflateSync(Buffer.from(f.alpha,'base64'));
    f.family='g32-seat-'+i;
    f.cacheKey='g32-native-020';
    f.id=atlasId(f,f.family);
});
// Use the original texture for graphite trim and metal. The upholstery pass
// shares its UVs so the stitching follows the seat through every demo pose.
function leatherLayer(source){
    const [left,top,w,h]=source.glyphs[76], right=source.glyphs[82][0];
    const atlasW=right+w+2,atlasH=top+h+2;
    const layer={atlasW,atlasH,size:source.size,alpha:Buffer.alloc(atlasW*atlasH),
        family:'g32-leather',cacheKey:'beige-1'};
    // Lower seam of the cushion in the 318 x 424 driver projection.
    const seam=[[0,300],[29,299],[36,296],[43,298],[55,308],[62,329],
        [68,335],[118,363],[128,373],[135,388],[142,399],[150,403],
        [167,405],[187,403],[215,398],[245,391],[269,385],[289,377],[318,355]];
    const tone=[];
    for(let i=0;i<256;i++)tone.push(Math.round(244*(1-Math.exp(-i/70))));
    for(let x=0,j=1;x<w;x++){
        if(x>seam[j][0])j++;
        const [u,v]=seam[j-1],[a,b]=seam[j];
        const limit=v+(b-v)*(x-u)/(a-u);
        for(let y=0;y<limit;y++){
            if((x>=56&&x<=64&&y>=82&&y<=92)||(x>=109&&x<=116&&y>=85&&y<=93))continue;
            const light=source.alpha[(top+y)*source.atlasW+left+x];
            const opacity=Math.round(tone[light]*Math.min(1,limit-y));
            const row=(top+y)*atlasW;
            layer.alpha[row+left+x]=layer.alpha[row+right+w-1-x]=opacity;
        }
    }
    layer.id=atlasId(layer,layer.family);
    return layer;
}
const leather=leatherLayer(pages[0]);
function fit(cv,s,size,w){
    const len=v=>cv.textWidth(v,size,{font:'label',literal:true});
    if(len(s)<=w)return s;
    while(s&&len(s+'...')>w)s=s.slice(0,-1);
    return s+'...';
}
// Fit the reviewed layout between the kit's title bar and the bottom menu.
// Both drawing and focus rectangles use the same transform.
function surface(r,time){
    const k=.915, X=x=>68+k*x,Y=y=>40+k*y;
    function sprite(key,x,y,color,scale,side,patches,overlay){
        const page=pages[side===undefined?0:1+side];
        const f=overlay||page;
        const g=page.glyphs[side===undefined?key.charCodeAt(0):key];
        const d=side===undefined?1:2;
        const count=patches?patches.length:1;
        r._grow(4+8*count);
        r.atlases.add(f.id);
        let i=r.n;
        r.u[i++]=OP.GLYPHS;r.u[i++]=f.id;r.u[i++]=pack(color);r.u[i++]=count;
        const a=r.f;
        function quad(dx,dy,w,h,u,v,du,dv){
            a[i++]=X(x+dx);a[i++]=Y(y+dy);a[i++]=w*k;a[i++]=h*k;
            a[i++]=g[0]+u/d;a[i++]=g[1]+v/d;a[i++]=g[0]+(u+du)/d;a[i++]=g[1]+(v+dv)/d;
        }
        if(!patches)quad(0,0,g[2]*scale*d,g[3]*scale*d,0,0,g[2]*d,g[3]*d);
        else for(const p of patches)quad(...p);
        r.n=i;
        if(!overlay&&side===undefined&&(key==='L'||key==='R'))
            sprite(key,x,y,'#ffe0b6',scale,side,patches,leather);
    }
    return {
        sprite,time,
        target(h,fn){r.target(X(h.x),Y(h.y),k*h.w,k*h.h,fn,h.id,8);},
        text(s,x,y,size,c,opt){
            if(opt.font==='g32seat'){sprite(s,x,y,c,size/424);return 0;}
            return r.text(s,X(x),Y(y),k*size,c,opt)/k;
        },
        textWidth(s,n,o){return r.textWidth(s,n*k,o)/k;},
        fillRect(x,y,w,h,c){r.fillRect(X(x),Y(y),k*w,k*h,c);},
        gradientRect(x,y,w,h,s){r.gradientRect(X(x),Y(y),k*w,k*h,s);},
        roundRect(x,y,w,h,a,c){r.roundRect(X(x),Y(y),k*w,k*h,k*a,c);},
        strokeRoundRect(x,y,w,h,a,b,c){r.strokeRoundRect(X(x),Y(y),k*w,k*h,k*a,k*b,c);},
        circle(x,y,a,c){r.circle(X(x),Y(y),a*k,c);},
        arc(x,y,a,b,start,end,c){r.arc(X(x),Y(y),a*k,b*k,start,end,c);},
        line(x,y,u,v,w,c){r.line(X(x),Y(y),X(u),Y(v),w*k,c);},
        fill(points,c){r.fill(points.map(p=>[X(p[0]),Y(p[1])]),c);},
        polyline(points,w,c){r.polyline(points.map(p=>[X(p[0]),Y(p[1])]),w*k,c);}
    };
}
// Project the original seat model onto short strips. Bind the zone mask
// to the same texture coordinates as the upholstery on both sides.
function drawPose(cv,side,mode,p){
    const key=side?'R':'L', zone=adjust.labels[mode];
    let strips;
    if(p.some(v=>v!==0)){
        const n=pose.columns.length;
        const at=(i,j)=>pose.project(pose.nodes[i*n+j],p);
        const bands=[];
        for(let i=0;i<pose.rows.length;i++){
            const mid=at(i,21),edge=at(i,46),a=at(i,6),b=at(i,31);
            const width=(b.x-a.x)/150;
            const bottom=pose.rows[i]>287;
            const stretch=bottom?(edge.x-mid.x)/150:width;
            const length=Math.max(.82,Math.min(1.16,stretch));
            bands.push({x:mid.x-126*length,y:bottom ? .55*edge.y+.45*mid.y : mid.y,w:318*length,v:pose.rows[i]});
        }
        const lo=Math.min(...bands.map(b=>b.y)), hi=Math.max(...bands.map(b=>b.y));
        const s=Math.min(1,450/(hi-lo)),dy=Math.max(-10-lo*s,Math.min(438-hi*s,0));
        strips=[];
        for(let i=0;i<bands.length-1;i++){
            const a=bands[i],b=bands[i+1];
            if(b.y<=a.y)continue;
            strips.push([159+((side?318-a.x-a.w:a.x)-159)*s,dy+a.y*s,a.w*s,(b.y-a.y)*s+.12,0,a.v,318,b.v-a.v]);
        }
    }
    if(strips)for(const part of strips)part[0]=Math.max(-53,Math.min(368-part[2],part[0]));
    cv.sprite(key,875,75,'#e1ecff',1,undefined,strips);
    cv.sprite(zone,875,75,'#30baff',1,side,strips);
}

// The selected upholstery mask is illustrative. A counter cannot establish
// absolute travel, so never animate an assumed position on the BMW screen.
function controlView(cv,text,hit,v){
    const white='#eef6ff',muted='#a3bdd2',blue='#6acaff',green='#62e0bd',amber='#ffca87';
    const center=(s,x,y,n,c)=>text(s,x,y,n,c,'center');
    const items=[
        ['Продольное положение','position','Назад','Вперёд'],
        ['Высота сиденья','height','Ниже','Выше'],
        ['Спинка целиком','backrest','Назад','Вперёд'],
        ['Наклон подушки','tilt','Ниже','Выше'],
        ['Высота подголовника','headrest','Ниже','Выше']
    ];
    cv.gradientRect(0,61,1600,458,[[0,'#060c14'],[.7,'#10233a'],[1,'#070e18']]);
    ['Водитель','Пассажир'].forEach((label,i)=>{
        const x=605+i*220;
        if(v.index===i)cv.fillRect(x,55,213,5,blue);
        center(label,x+106,40,28,v.index===i?white:muted);
        hit('owner-'+i,label,x,0,213,60);
    });
    cv.roundRect(1100,6,220,48,8,'#14304b');
    const back=v.presets?'К стрелкам':'К проверке';
    center(back,1210,39,24,blue);
    hit(v.presets?'preset-back':'manual-back',back,1100,3,220,53);
    function button(id,label,x,y,w,h,enabled,highlight){
        const color=enabled?(highlight?amber:blue):'#8295a9';
        cv.roundRect(x,y,w,h,10,enabled?(highlight?'#433222':'#153b59'):'#112233');
        cv.strokeRoundRect(x,y,w,h,10,2,enabled?color:'#2d4458');
        center(label,x+w/2,y+h/2+9,26,color);
        if(enabled)hit(id,label,x,y,w,h);
    }
    const p=v.presets;
    if(!p)items.forEach((item,i)=>{
        const y=87+82*i,on=v.zone===i;
        cv.roundRect(30,y,453,73,9,on?'#164571':'#102035');
        if(on)cv.fillRect(30,y,5,73,blue);
        text(item[0],56,y+46,27,on?white:muted);
        cv.polyline([[443,y+28],[451,y+36],[443,y+44]],3,on?blue:muted);
        hit('axis-'+i,item[0],30,y,453,73,on);
    });
    const sx=589,sy=74;
    cv.sprite('B',481,62,'#21578f9a',2.2);
    cv.sprite('F',sx-23,447,'#2d6fab99',1);
    cv.sprite(v.index?'T':'S',sx,sy,'#02050aec',424/80);
    cv.sprite(v.index?'R':'L',sx,sy,'#e1ecff',1);
    if(p){
        const m='M'+(p.slot+1),who=v.index?'Пассажир':'Водитель';
        const scope=p.legacy&&!v.index&&!p.full?'Нужны P и 0 км/ч':p.wheel?'Кресло и рулевая колонка':v.index?'Положение кресла':'Только кресло';
        const on=p.auto===null?'—':p.auto?'Вкл.':'Выкл.';
        if(p.arm==='room'||p.arm==='ride'){
            const room=p.arm==='room', returning=p.returning;
            const action=returning?'Вернуть кресло':room?'Освободить место':'В позицию выхода';
            center(room?'Джентльмен':'Лёгкий выход',280,128,34,white);
            center(who,280,174,27,blue);
            center(room?'Кресло пассажира должно быть пустым':scope,280,238,23,amber);
            center('Проверьте пространство перед креслом',280,288,23,white);
            center('и за ним по всей длине хода.',280,322,23,white);
            center('Не оставляйте детей рядом.',280,378,23,amber);
            center(action,1260,122,32,white);
            center('Удерживайте пальцем. Старт через 1,2 с.',1260,164,23,muted);
            center('Для остановки отпустите кнопку.',1260,199,23,white);
            button('hold-confirm',action,985,228,555,91,room?p.room:p.ride,true);
            button('preset-cancel','Отменить',985,342,555,68,true);
        }else if(p.arm){
            const save=p.arm==='save',auto=p.arm==='auto';
            const occupied=save?p.slots[p.slot]:p.exits[v.index];
            const action=auto?(p.auto?'Отключить':'Включить')+' авто для обоих':
                (occupied?'Заменить ':'Сохранить ')+(save?m:'положение выхода');
            center(auto?'Оба кресла':who,280,136,35,white);
            center(auto?'Лёгкий выход':scope,280,185,28,blue);
            center(auto?'При открытии своей двери':occupied?'Старая позиция будет потеряна':'Запись текущей позиции',280,252,25,amber);
            center(auto?(p.auto?'Начатый возврат может продолжиться':'Возможно движение кресел и руля'):'Позицию хранит служба Comfort',280,293,23,muted);
            center('Подтверждение',1260,140,34,white);
            center('Удерживайте 1,2 с и отпустите',1260,192,25,muted);
            button('hold-confirm',action,985,228,555,91,auto?p.toggle:save?p.save:p.exit,true);
            button('preset-cancel','Отменить',985,342,555,68,true);
        }else{
            text('Память',42,117,32,white);
            text(scope,538,115,23,muted,'right');
            p.slots.forEach((used,i)=>{
                const x=40+170*i,sel=p.slot===i;
                cv.roundRect(x,143,156,98,10,sel?'#164571':'#102035');
                if(sel)cv.fillRect(x+8,236,140,4,blue);
                center('M'+(i+1),x+78,182,29,sel?white:blue);
                center(used===null?'—':used?'Занято':'Свободно',x+78,219,22,used?green:muted);
                hit('preset-slot-'+i,'M'+(i+1),x,143,156,98,sel);
            });
            button('hold-recall',p.slot<0?'Вызвать · удерживать':'Вызвать '+m+' · удерживать',40,255,496,60,p.recall);
            button('preset-save',p.slot<0?'Записать позицию':p.slots[p.slot]?'Заменить '+m:'Записать в '+m,40,325,496,59,p.save);
            if(v.index){
                button('preset-room',p.roomOut?'Джентльмен · вернуть':'Джентльмен',40,394,496,59,p.room);
                center(p.roomHint||'Только для пустого кресла',288,488,22,p.room?muted:amber);
            }else{
                center('Позиции хранит служба Comfort',288,434,22,muted);
                center('«Джентльмен» на вкладке пассажира',288,473,22,muted);
            }
            text('Лёгкий выход',990,117,32,white);
            text('Авто · '+on,1537,116,26,p.auto?green:muted,'right');
            p.exits.forEach((stored,i)=>{
                const y=164+i*38;
                text(i?'Пассажир':'Водитель',991,y,25,i===v.index?white:muted);
                text(stored===null?'—':stored?'Сохранено':'Нет позиции',1537,y,24,stored?green:muted,'right');
            });
            button('preset-exit',p.exits[v.index]?'Заменить позицию выхода':'Записать позицию выхода',986,216,555,58,p.exit);
            button('preset-auto',(p.auto?'Отключить':'Включить')+' авто для обоих',986,283,555,58,p.toggle);
            button('preset-ride',p.away?'Вернуть кресло':'В позицию выхода',986,350,555,58,p.ride);
            center(p.moveHint||'Ручной вызов при удержании',1260,441,22,p.ride?muted:amber);
        }
        center(p.message,1260,486,22,blue);
        return;
    }
    cv.sprite(items[v.zone][1],sx,sy,'#33bcff',1,v.index);
    const indicator=(x,label,value)=>{
        cv.roundRect(x,88,269,56,8,'#11283b');
        cv.circle(x+24,116,6,value===true?green:value===false?amber:muted);
        center(label,x+143,125,24,value===true?green:muted);
    };
    const usable=v.enabled||v.testing;
    if(v.testing){
        cv.roundRect(984,88,551,56,8,'#14304b');
        center('Тест касаний',1260,125,27,blue);
    }else{
        indicator(984,v.gear===true?'Селектор P':v.gear===false?'Вне P':'Селектор · —',v.gear);
        indicator(1266,v.speed===true?'0 км/ч':v.speed===false?'В движении':'Скорость · —',v.speed);
    }
    center(items[v.zone][0],1260,207,31,white);
    const horizontal=[0,2].includes(v.zone);
    for(let i=0;i<2;i++){
        const positive=horizontal&&v.index?i===0:i===1;
        const dir=positive?1:-1,x=984+282*i,y=242,down=v.direction===dir;
        const label=items[v.zone][positive?3:2],c=down?white:usable?blue:'#7991a7';
        cv.roundRect(x,y,269,115,12,down?'#136ba2':usable?'#163854':'#122334');
        cv.strokeRoundRect(x,y,269,115,12,2,usable?blue:'#2d4458');
        const dx=horizontal?(i?1:-1):0,dy=horizontal?0:-dir;
        const p=(a,b)=>[x+134+a*dx-b*dy,y+34+a*dy+b*dx];
        cv.polyline([p(-17,0),p(17,0)],3,c);
        cv.polyline([p(5,-11),p(17,0),p(5,11)],3,c);
        center(label,x+134,y+92,29,c);
        const kind=v.testing?'check':v.enabled?'hold':'locked';
        hit(kind+(positive?'-plus':'-minus'),label,x,y,269,115);
    }
    if(v.detail)center(v.detail,1260,384,23,white);
    center(v.reason,1260,v.detail?413:403,25,usable?blue:amber);
    if(v.testing){
        center('Выход через «К проверке»',1260,471,24,muted);
        return;
    }
    button('preset-open','Память и выход',984,429,551,66,true);
}

const pose=(()=>{
    const {sin,cos,min,max,abs,exp,floor,ceil}=Math;
    const yaw=.74, cross=Math.sqrt(1-yaw*yaw), pitch=.17, up=Math.sqrt(1-pitch*pitch);
    const smooth=(a,b,t)=>{const u=min(1,max(0,(t-a)/(b-a)));return u*u*(3-2*u);};
    const bell=x=>exp(-x*x);
    const columns=Array.from({length:54},(_,i)=>6*i);
    const rows=[...new Set([...Array.from({length:71},(_,i)=>6*i),81,83,86,89,91,424])].sort((a,b)=>a-b);
    const nodes=[],faces=[],materials=[];
    for(const v of rows)for(const u of columns){
        const center=100+.18*(v-137);
        const offset=u-center;
        const seam=v+.16*(u-121);
        const back=1-smooth(285,318,seam);
        const neck=1-smooth(82,91,v);
        const wing=smooth(140,207,v)*(1-smooth(245,315,v))*smooth(22,74,abs(offset));
        const lumbar=bell(offset/43)*bell((seam-273)/31);
        const rise=smooth(161,247,seam)*(1-smooth(286,335,seam))*bell(offset/72);
        const pan=smooth(278,313,seam)*(1-smooth(344,426,v+.13*(u-174)))*smooth(64,163,u);
        const tip=smooth(277,350,v+.24*(u-202))*smooth(90,172,u)*(1-smooth(352,417,v+.17*(u-202)));
        // Resolve forward, transverse and vertical coordinates from the camera
        // basis and the depth of the two padded wings and the cushion.
        const f=back*(.17*(v-303)+32*wing+8*lumbar)+(1-back)*max(0,(u-96)*.92+(v-317)*.32);
        const w=(u-126-yaw*f)/cross, d=cross*f-yaw*w;
        const h=(302-v+pitch*d)/up;
        nodes.push({u,v,f,h,w,back,neck,wing,lumbar,rise,pan,tip,
            upper:1-smooth(163,200,v+.045*offset),
            sign:offset>0?1:-1,offset});
    }
    const n=columns.length;
    for(let i=n;i<nodes.length;i++)if(i%n){
        faces.push([i-n-1,i-n,i],[i-n-1,i,i-1]);
    }
    function project(a,p){
        let {f,h,w}=a;
        const lift=p[0]*(p[0]>=0?3.5:1.65)*a.neck;
        h+=lift; f-=lift*.1;
        // Two separate rotations about transverse axes. The headrest and its
        // telescopic posts inherit both rotations from the upper backrest.
        const shoulder=p[1]*.059*a.upper, c=cos(shoulder),s=sin(shoulder);
        const df=f+21,dh=h-119;
        f+=df*(c-1)+dh*s;
        h+=dh*(c-1)-df*s;
        const width=p[6]*.096;
        w+=a.sign*50*sin(width)*a.wing;
        f+=50*(cos(width)-1)*a.wing;
        h+=p[7]*(p[7]>0?5.4:3.5)*a.rise;
        f+=p[9]*4.3*a.lumbar;
        const back=p[2]*.039*a.back-p[3]*.030*a.pan;
        const cr=cos(back),sr=sin(back);
        const forward=f*cr+h*sr+p[8]*(p[8]>0?8.6:5.9)*a.tip+p[5]*13;
        const height=h*cr-f*sr+p[4]*3.6;
        const depth=cross*forward-yaw*w;
        const shade=1+.13*sr+.09*s+a.lumbar*p[9]*(.052-.002*(a.v-273))
            -.035*p[6]*a.wing*a.sign;
        return {x:126+yaw*forward+cross*w,y:302+pitch*depth-up*height,
            z:up*depth+pitch*height,u:a.u,v:a.v,shade};
    }

return {nodes,project,columns,rows};})();
const adjust=(()=>{
const blue = '#55c3ff', white = '#f3f8ff', muted = '#a4bad0';
const seats = ['Водитель', 'Пассажир'];
const modes = [
    ['Подголовник','Высота подголовника','Ниже','Выше'],
    ['Верх спинки','Наклон на уровне плеч','Назад','Вперёд'],
    ['Спинка целиком','Наклон от основания спинки','Назад','Вперёд'],
    ['Наклон подушки','Высота переднего края','Ниже','Выше'],
    ['Высота сиденья','Подъём и опускание кресла','Ниже','Выше'],
    ['Продольное положение','Сдвиг кресла по направляющим','Назад','Вперёд'],
    ['Боковая поддержка','Ширина спинки','Уже','Шире'],
    ['Поясничный упор','Высота и сила поддержки','Выше','Ниже','Сильнее','Слабее'],
    ['Длина подушки','Выдвижная опора под бёдра','Короче','Длиннее']
];
const order = [0,1,2,6,7,8,3,4,5];
const rowY = i=>90+50*i;
const positions = [552,1252];
const labels = ['headrest','shoulder','backrest','tilt','height','position','bolsters','lumbar','length'];
// Use the same coordinates for each painted button and its HTML touch target.
function buttons(side,mode) {
    const v=modes[mode];
    if(mode===7) return v.slice(2).map((title,i)=>({
        title, x:positions[i>>1], y:i%2?343:237, right:i>1, symbol:['up','down','plus','minus'][i]
    }));
    const horizontal=[1,2,5,8].includes(mode);
    const symbols=mode===6?['in','out']:horizontal?['left','right']:['down','up'];
    return positions.map((x,i)=>({
        title:v[2+(side&&horizontal?1-i:i)], x, y:290, right:i===1, symbol:symbols[i]
    }));
}
function render(c,side,mode){
    function text(s,x,y,size,color,align,max) {
        const w=c.text(s,x,y,size,color,{font:'label',literal:true,align});
        if(w>max) throw Error(s+' too wide '+w);
    }
    function glyph(k,x,y,tint,scale) {
        c.text(k,x,y,424*(scale||1),tint,{font:'g32seat',literal:true});
    }
    function arrow(x,y,dx,dy,color,size) {
        const pt=(a,b)=>[x+size*(a*dx-b*dy),y+size*(a*dy+b*dx)];
        c.polyline([pt(-1,0),pt(1,0)],3,color);
        c.polyline([pt(.45,-.55),pt(1,0),pt(.45,.55)],3,color);
    }
    function icon(x,y,m) {
        const k=.215;
        const shade=i=>i===m||m===4||m===5||(m===2&&i===1)?blue:'#a1bbd3';
        if(m===6){
            c.roundRect(x-7,y-18,14,7,3,muted);
            c.strokeRoundRect(x-11,y-9,22,22,5,2,muted);
            c.line(x-12,y-4,x-10,y+9,5,blue);
            c.line(x+12,y-4,x+10,y+9,5,blue);
            c.line(x-11,y+16,x+11,y+16,3,muted);
            return;
        }
        const line=(a,b,u,v,w,color)=>c.line(x+a*k,y+b*k,x+u*k,y+v*k,w*k,color);
        line(-34,67,60,67,5,'#4e677e');
        line(-14,54,41,54,9,shade(4));
        line(-42,-53,-38,-37,5,shade(0));
        line(-43,-74,-40,-59,21,shade(0));
        line(-36,-40,-24,-4,18,shade(1));
        line(-23,4,-14,40,20,shade(2));
        line(-12,40,55,35,18,shade(3));
        if(m===4)arrow(x+23,y,0,-1,blue,7);
        if(m===5)arrow(x+2,y+18,1,0,blue,7);
        if(m===7)c.polyline([[x-5,y],[x,y+3],[x-3,y+8]],5,blue);
        if(m===8)c.line(x+9,y+8,x+19,y+7,5,blue);
    }
    c.gradientRect(0,60,1600,460,[[0,'#060c14'],[.76,'#0c1a2a'],[1,'#040a11']]);
    glyph('B',518,60,'#235484a6',4.1);
    glyph('F',572,320,'#107cda5a',2.45);
    c.fillRect(28,16,5,28,blue);
    text('КОМФОРТ G32',49,42,27,blue);
    text('Регулировка сидений',278,42,29,white);
    for(let i=0;i<2;i++){
        const x=746+i*210;
        text(seats[i],x,42,28,i===side?white:muted,'center',196);
        if(side===i)c.fillRect(x-94,56,188,4,blue);
    }
    c.fillRect(25,60,1550,1,'#334d66');
    order.forEach((i,row)=>{
        const y=rowY(row);
        if(i===mode){
            c.gradientRect(26,y-24,442,48,[[0,'#205885'],[1,'#0e334f']]);
            c.fillRect(26,y-24,5,48,blue);
            c.polyline([[437,y-8],[445,y],[437,y+8]],3,blue);
        }
        icon(70,y,i);
        text(modes[i][0],110,y+9,26,i===mode?white:'#c5d5e5','left',322);
        if(row<order.length-1)c.fillRect(32,y+25,432,1,'#284058');
    });
    const sx=875, sy=75;
    glyph('F',sx-23,447,'#2d6fab99');
    glyph('F',sx+6,457,'#000611',.83);

    for(const {title,x,y,right,symbol} of buttons(side,mode)){
        c.roundRect(x,y-44,264,88,10,'#11293f');
        c.strokeRoundRect(x,y-44,264,88,10,1.5,'#3b6487');
        const a=x+(right?216:48);
        if(symbol==='in'||symbol==='out'){
            for(const sign of [-1,1])arrow(a+sign*13,y,sign*(symbol==='in'?-1:1),0,blue,10);
        }else if(symbol==='plus'||symbol==='minus'){
            c.line(a-13,y,a+13,y,3.5,blue);
            if(symbol==='plus')c.line(a,y-13,a,y+13,3.5,blue);
        }else{
            const axis={left:[-1,0],right:[1,0],up:[0,-1],down:[0,1]};
            arrow(a,y,...axis[symbol],blue,17);
        }
        text(title,x+(right?108:156),y+10,30,white,'center',174);
    }

} return {render,labels,modes,buttons,order,rowY};})();
const seats=(()=>{
const TINT = ['#ff7848', '#42caff', '#c19aff'];
const WHITE = '#f2f6fc', MUTED = '#9aafc4';
function glyph(cv, key, x, y, colour, scale) {
    cv.text(key, x, y, 424 * (scale || 1), colour, { font: 'g32seat', literal: true });
}
function glow(cv, x, y, diameter, colour) {
    glyph(cv, 'G', x - diameter / 2, y - diameter / 2, colour, diameter / 116);
}
function active(row) {
    const d = row.data;
    if (!d || row.stale || !d.known) return 0;
    return row.field.pos ? (d.active ? d.intensity || 1 : 0) : d.level || 0;
}


const programs=[
    ['Массаж спины',[0,1,2]],
    ['Массаж плеч',[0]],
    ['Массаж поясницы',[2]],
    ['Активация таза',[3]],
    ['Активация верха тела',[0,1]],
    ['Активация всего тела',[0,1,2,3]],
    ['Тренировка верха тела',[0,1,2]],
    ['Тренировка всего тела',[0,1,2,3]]
];
const points=[[103,166],[117,216],[129,272],[179,317]];

const periods=[0,3600,2400,1800];
function pressure(program,row,column,phase){
    const pulse=(delay,width)=>{
        const distance=Math.abs(phase-delay-Math.round(phase-delay));
        if(distance>=width)return 0;
        const w=1-distance*distance/(width*width);
        return w*w;
    };
    switch(program){
        case 0: return pulse((2-row)/3,.32);                      // back, bottom up
        case 1: return pulse(column*.5,.41);                      // alternating shoulders
        case 2: return Math.max(pulse(0,.27),.72*pulse(.38,.19)); // paired lumbar pulses
        case 3: return pulse(.25*column,.33);                     // roll across the cushion
        case 4: return pulse((column^row)*.5,.4);                // diagonal pairs
        case 5: return pulse((3-row)*.25,.27);                   // cushion to shoulders
        case 6: return pulse(column*.5+row*.085,.28);            // one side, then the other
        case 7: return pulse((row*2+(column^(row%2)))/8,.22);    // alternating downwards
    }
}

const airPeriods=[0,2400,1800,1200];

function air(cv,x,y,dir,level,massage,heat,cushion,phase=null){
    for(let k=-1;k<=1;k++){
        const flow=phase===null?0:(phase+.06*k+1)%1;
        const reach=phase===null?1:.70+.11*level+.14*Math.sin(2*Math.PI*flow);
        const upper=[],lower=[];
        for(let i=0;i<=14;i++){
            const u=i/14,t=u*reach, bend=u*u*(3-2*u);
            upper.push([x+dir*((massage||heat?150:130)+4*k+68*t),y+193+k*24-20*bend*reach]);
            lower.push([x+dir*((cushion?237+k*19:(heat?226:191)+k*22)+9*bend*reach),y+318-k*2-(37+6*level)*t]);
        }
        for(const path of [upper,lower]){
            cv.polyline(path,10,'#009aff42');
            cv.polyline(path,5,'#34cdffb0');
            cv.polyline(path,2.4,phase===null?'#d2faff':'#98edffad');
            if(phase!==null){
                // A moving crest travels along the stream toward its tip.
                for(let j=0;j<14;j++){
                    const d=Math.abs((j+.5)/14-flow);
                    const light=Math.max(0,1-Math.min(d,1-d)*4);
                    if(!light)continue;
                    cv.line(...path[j],...path[j+1],4+level,[60,216,255,light*120]);
                    cv.line(...path[j],...path[j+1],2.3+level*.38,[247,255,255,light*255]);
                }
            }
        }
        const [a,b]=upper[14], [c,d]=lower[14];
        cv.polyline([[a-dir*8,b-6],[a,b],[a-dir*8,b+6]],3,'#adf6ff');
        cv.polyline([[c-6,d+8],[c,d],[c+6,d+8]],3,'#adf6ff');
    }
}
function warmth(cv,x,y,dir,vent,cushion,level,phase=null){
    for(let k=-1;k<=1;k++){
        const points=[], angle=phase===null?0:(phase-.07*k)*2*Math.PI;
        const size=phase===null?32:24+6*level+4*Math.sin(angle);
        for(let j=0;j<=20;j++){
            const t=j/20;
            const offset=(cushion?143+k*14:(vent?155:173)+k*19);
            const wave=phase===null?3*Math.sin(t*6):(2.1+.63*level)*Math.sin(t*7-angle)*(.55+.6*t);
            points.push([x+dir*(offset+wave),y+(cushion?321:327)-k*2-size*t]);
        }
        cv.polyline(points,7,'#ff440480');
        if(phase!==null)cv.polyline(points,4+level,[255,93,15,115+45*Math.cos(angle)]);
        cv.polyline(points,phase===null?2.7:1.9+.38*level,'#ffe0a2');
    }
}

function seat(cv,side,levels,program,left=side?844:438){
    const [heat,vent,massage]=levels, y=74;
    const dir=side?-1:1, x=side?left+318:left;
    const bands=program===undefined?[]:programs[program][1];
    const cushion=massage&&bands.includes(3);
    glyph(cv,'F',left-23,446,'#2467a79c');
    glyph(cv,'F',left+6,456,'#000511ff',.83);
    glyph(cv,side?'T':'S',left,y,'#02050aec',424/80);
    glyph(cv,side?'R':'L',left,y,'#e1ecff');
    const phase=t=>cv.time%t/t;
    if(heat||vent){
        const hot=heat&&vent?[[0,0,158,424,0,0,158,424]]:undefined;
        const cold=heat&&vent?[[158,0,160,424,158,0,160,424]]:undefined;
        const opacity=n=>90+45*n+23*Math.sin(6.283*phase(periods[n]));
        if(heat)cv.sprite('climate',left,y,[255,69,12,opacity(heat)],1,side,side?cold:hot);
        if(vent)cv.sprite('climate',left,y,[28,179,255,opacity(vent)],1,side,side?hot:cold);
    }
    if(heat)warmth(cv,x,y,dir,vent,cushion,heat,phase(periods[heat]));
    if(vent)air(cv,x,y,dir,vent,massage,heat,cushion,phase(airPeriods[vent]));
    if(massage&&program!==undefined)for(const band of bands){
        const [u,v]=points[band];
        for(const dx of band===3&&(heat||vent)?[-2,22]:[-17,17]){
            const a=x+dir*(u+dx), b=y+v-dx*.12;
            const level=pressure(program,band,dx>0?1:0,phase(periods[massage]));
            const radius=6+level*(4+2*massage);
            glow(cv,a,b,radius*4,'#792affed');
            cv.circle(a,b,radius,'#6544bd');
            cv.arc(a,b,radius-2,radius,0,360,'#ebdcff');
            cv.circle(a,b,2+level*3,'#ffffff');
        }
    }
}
// No inferred program or pressure pattern in a live frame.
function status(cv,rows,text){
    backdrop(cv);
    for(let side=0;side<2;side++){
        const row=rows[side*3+2],x=side?1194:42;
        seat(cv,side,[0,0,0]);
        text(side?'Пассажир':'Водитель',x,122,37,WHITE);
        cv.roundRect(x,160,364,118,10,'#152438');
        text('Массаж',x+20,203,26,MUTED);
        text(row.label,x+20,248,29,active(row)||(!row.stale&&row.data&&row.data.reportedStrength)?TINT[2]:WHITE);
        text('Смените программу',x,349,26,MUTED);
        text('штатной кнопкой',x,386,26,MUTED);
        text('или откройте демо.',x,423,26,MUTED);
    }
}

function climatePage(cv,rows,text,hit,live,state){
    cv.gradientRect(0,60,1600,460,[[0,'#060c14'],[.76,'#0c1c2e'],[1,'#050a12']]);
    glyph(cv,'B',300,62,'#19457289',4.1);
    glyph(cv,'F',260,302,'#157bd95c',2.97);
    const checking=live&&live.checking;
    if(live&&!state.enabled){
        const label=checking?'Завершить сверку':live.summary?'Новая сверка':'Начать сверку';
        cv.roundRect(752,6,320,48,9,checking?'#154763':'#142b42');
        text(label,912,39,25,'#79d4ff','center');
        hit('compare',label,752,4,320,52);
    }
    for(let s=0;s<2;s++){
        const x=s?1194:42, a=s*3, name=s?'Пассажир':'Водитель';
        seat(cv,s,[active(rows[a]),active(rows[a+1]),0]);
        text(name,x,115,36,WHITE);
        if(live)text(live.modes[s]==='AUTO'?'AUTO':live.modes[s]==='manual'?'Вручную':'Режим —',
            x+360,113,22,live.modes[s]? '#7ae3dc':MUTED,'right');
        for(let k=0;k<2;k++){
            const i=a+k,r=rows[i],y=139+154*k,c=TINT[k];
            const valid=r.data&&r.data.known&&!r.stale;
            const can=!live||state.allowed.includes(i);
            cv.roundRect(x,y,364,138,13,'#101e2e');
            symbol(cv,k,x+34,y+33,c);
            text(r.field.kind,x+68,y+43,28,WHITE);
            if(!valid&&live&&live.summary)text('Нет данных',x+352,y+42,19,MUTED,'right');
            if(!valid&&!(live&&live.summary))text(r.label,x+182,y+106,25,MUTED,'center');
            else for(let n=0;n<4;n++){
                const on=valid&&r.data.level===n, u=x+10+(n?110+(n-1)*80:0), w=n?74:104;
                const ink=on?(n?c:'#c3cfda'):(can?WHITE:MUTED);
                const label=n?String(n):'Выкл.';
                cv.roundRect(u,y+63,w,60,8,on?(n?(k?'#143f5b':'#4a2a23'):'#294056'):can?'#1b334d':'#142536');
                text(label,u+w/2,y+103,n?29:24,ink,'center');
                if(on)cv.roundRect(u+11,y+118,w-22,4,2,ink);
                if(live&&(checking||live.summary)&&(r.seen&(1<<n)))cv.circle(u+w-10,y+73,4,'#6ce1ce');
                if(can)hit('temp-'+i+'-'+n,name+' · '+r.field.kind+' · '+label,u,y+60,w,68,on);
            }
        }
        if(live){
            const count=[a,a+1].reduce((sum,i)=>sum+[0,1,2,3].filter(n=>rows[i].seen&(1<<n)).length,0);
            const hint=checking?'Точки отмечают изменения':live.summary?'Отмечено уровней  '+count+' из 8':state.enabled?(state.hints[s]||'Выберите уровень'):'Меняйте штатной кнопкой';
            text(hint,x+182,477,23,state.hints[s]?'#ffcd87':checking?'#78e2d4':MUTED,'center');
        }
    }
}

function massagePage(cv,rows,text,hit,state){
    cv.gradientRect(0,61,1600,459,[[0,'#080f19'],[.82,'#112035'],[1,'#060d18']]);
    glyph(cv,'B',300,62,'#39386e78',4.1);
    glyph(cv,'F',260,302,'#60469565',2.97);
    for(let s=0;s<2;s++){
        const x=s?1194:42,i=s*3+2,r=rows[i],d=!r.stale&&r.data;
        const title=s?'Пассажир':'Водитель',can=state.allowed.includes(i);
        const status=d?d.label:r.label;
        const chosen=state.programs[s], options=state.options[s]||[];
        seat(cv,s,[0,0,0]);
        text(title,x,110,35,WHITE);
        text(d&&d.reportedStrength?status+' · статус неизвестен':status,x,152,23,d?'#d2afff':MUTED);
        text('BMW  ·  '+(d&&d.program?'Программа '+d.program:'Программа неизвестна'),x,187,22,MUTED);
        if(!state.enabled)continue;
        cv.roundRect(x,209,364,72,10,'#182c43');
        text(chosen?'Программа '+chosen:'Программа —',x+182,254,26,WHITE,'center');
        for(const dir of [-1,1]){
            const u=dir<0?x:x+292;
            const color=can?'#caafff':MUTED;
            cv.line(u+25,245,u+47,245,3,color);
            if(dir>0)cv.line(u+36,234,u+36,256,3,color);
            if(can&&options.length>(chosen?1:0)){
                const next=chosen?options[(options.indexOf(chosen)+dir+options.length)%options.length]:
                    options[dir>0?0:options.length-1];
                if(!chosen&&options.length===1&&dir<0)continue;
                hit('pick-'+s+'-'+next,title+' · программа '+next,u,209,72,72);
            }
        }
        text('Сила массажа',x,327,26,WHITE);
        for(let n=0;n<4;n++){
            const u=x+(n?116+(n-1)*84:0),w=n?79:110,label=n?String(n):'Выкл.';
            const on=d&&(n===0?d.active===false:d.active===true&&d.intensity===n);
            cv.roundRect(u,348,w,69,9,on?'#594580':can&&chosen?'#213954':'#152637');
            text(label,u+w/2,392,26,can&&chosen?WHITE:MUTED,'center');
            if(can&&chosen)hit('massage-'+s+'-'+n,title+' · '+label,u,348,w,69,on);
        }
        text(state.hints[s]||'Выберите силу для запуска',x+182,466,23,state.hints[s]?'#ffcd87':MUTED,'center');
    }
}

function backdrop(cv){
    cv.gradientRect(0,59,1600,461,[[0,'#060b12'],[.7,'#11172d'],[1,'#040a11']]);
    glyph(cv,'B',300,58,'#44377899',4.1);
    glyph(cv,'F',260,302,'#5b43cd50',2.97);
}
function picker(cv,rows,text,hit,side){
    backdrop(cv);
    const row=rows[side*3+2], selected=row.program;
    seat(cv,side,[0,0,active(row)],selected,82);
    cv.roundRect(1100,8,224,43,9,'#12283e');
    cv.polyline([[1166,21],[1157,30],[1166,39]],2.6,'#59c4ff');
    text('Назад',1183,38,25,'#59c4ff');
    hit('back','Назад к массажу',1100,5,224,50);
    programs.forEach(([label,bands],i)=>{
        const x=i<4?465:1024,y=85+i%4*106, on=i===selected, color=on?'#dbbcff':'#a7bed2';
        cv.roundRect(x,y,534,92,10,on?'#3d2c60':'#122235');
        cv.strokeRoundRect(x,y,534,92,10,on?2:1,on?'#c298ff':'#2b425b');
        cv.strokeRoundRect(x+24,y+17,38,43,9,1.8,color);
        cv.strokeRoundRect(x+21,y+63,44,12,5,1.8,color);
        for(const b of bands)for(const d of [-7,7]){
            cv.circle(x+43+d,y+[27,38,49,69][b],3.5,on?'#efdfff':'#c099ff');
        }
        text(label,x+89,y+55,29,on?WHITE:'#d9e7f5');
        cv.arc(x+490,y+46,12,14,0,360,on?'#d8bdff':'#637f98');
        if(on)cv.circle(x+490,y+46,7,'#d7b6ff');
        hit('choose-'+i,label,x,y,534,92,on);
    });
}
function setting(cv,rows,text,hit,pending){
    backdrop(cv);
    const choices=['Выкл.','Слабый','Средний','Сильный'];
    for(let side=0;side<2;side++){
        const row=rows[side*3+2], power=active(row);
        const known=row.data&&row.data.known&&!row.stale, x=side?1194:42;
        const owner=side?'Пассажир':'Водитель', program=programs[row.program][0];
        seat(cv,side,[0,0,power],row.program);
        text(owner,x,114,37,WHITE);
        text(known?(power?'Массаж включён':'Массаж выключен'):row.label,x,146,23,power?TINT[2]:MUTED);
        cv.roundRect(x,165,364,82,9,'#1a2e47');
        cv.strokeRoundRect(x,165,364,82,9,1.4,'#396184');
        text('Программа',x+20,195,22,'#78caff');
        text(program,x+20,228,cv.textWidth(program,28,{font:'label',literal:true})>294?24:28,WHITE);
        cv.polyline([[x+329,196],[x+339,206],[x+329,216]],3,'#76cbff');
        if(!pending)hit('program-'+side,owner+' · программа · '+program,x,165,364,82);
        for(let n=0;n<4;n++){
            const y=261+61*n, on=known&&n===power;
            cv.roundRect(x,y,364,53,8,on?(n?'#433063':'#24394d'):'#132235');
            cv.strokeRoundRect(x,y,364,53,8,on?2:1,on?(n?'#c198ff':'#93afc7'):'#2b415a');
            text(choices[n],x+20,y+35,26,on?WHITE:'#c6d6e5');
            if(!pending)hit('power-'+(side*4+n),owner+' · массаж · '+choices[n],x,y,364,53,!!on);
            if(n)for(let k=0;k<3;k++){
                const h=10+8*k;
                cv.roundRect(x+277+k*20,y+39-h,12,h,2,k<n?(on?'#dabdff':'#96a9bf'):'#314760');
            }
            else {
                cv.arc(x+303,y+27,11,14,37,323,on?WHITE:MUTED);
                cv.line(x+303,y+12,x+303,y+25,3,on?WHITE:MUTED);
            }
        }
    }
}

function symbol(cv, index, x, y, c) {
    if (index === 0) {
        for (let k = -1; k <= 1; k++) {
            const line = [];
            for (let j = 0; j <= 16; j++) line.push([x+k*10+2.6*Math.sin(j*.39),y+9-j*1.6]);
            cv.polyline(line, 3, c);
        }
        cv.line(x-16,y+16,x+16,y+16,3,c);
    } else if (index === 1) {
        for (let k = 0; k < 4; k++) {
            const a = k*Math.PI/2, s = Math.sin(a), t = Math.cos(a);
            const blade = [[5,0],[11,-6],[16,-6],[19,-3],[19,2],[16,5],[5,3]];
            cv.fill(blade.map(p => [x+t*p[0]-s*p[1],y+s*p[0]+t*p[1]]),c);
        }
        cv.circle(x,y,3.2,c);
    } else {
        for (let k = -1; k <= 1; k++) {
            for (const d of [-1,1]) {
                cv.circle(x+d*8, y+13*k, 4.3, c);
            }
        }
    }
}

function home(cv, rows, text) {
    cv.gradientRect(0, 59, 1600, 461, [[0,'#060b12'],[.60,'#0a1422'],[.82,'#0a192a'],[1,'#040a11']]);
    glyph(cv, 'B', 300, 58, '#19457294', 4.1);
    glyph(cv, 'F', 260, 302, '#157bd95c', 2.97);
    // Faint blue horizon behind the seats, fading at the edges.
    cv.fillRect(744,389,112,1,'#52baff80');
    cv.fillRect(25, 59, 1550, 1, '#2b4562');
    cv.fillRect(25, 59, 156, 2, '#44b8ff');
    for (const i of [0, 1]) {
        const group = rows.slice(i*3,i*3+3), levels = group.map(active);
        seat(cv,i,levels,group[2].program);
        const x = i ? 1194 : 42;
        text(i ? 'Пассажир' : 'Водитель', x, 128, 40, WHITE);
        cv.fillRect(x, 148, 364, 2, '#365373');
        cv.fillRect(x, 148, 68, 2, '#65bfff');
        group.forEach((row, j) => {
            const y = 202 + 107*j, n = levels[j], d = row.data;
            const reported = j === 2 && !row.stale && d && d.reportedStrength;
            const colour = n || reported ? TINT[j] : MUTED;
            const known = d && d.known && !row.stale;
            if (n) glow(cv,x+23,y,85,TINT[j]+'44');
            symbol(cv, j, x+23, y, colour);
            text(row.field.kind, x+66, y+1, 29, WHITE);
            let detail = row.label;
            if (n && j !== 2) detail = 'Уровень ' + n;
            if (n && j === 2) detail = d.intensity ? 'Сила ' + d.intensity : 'Вкл.';
            text(detail, x+66, y+34, 24, colour, 'left', known ? 172 : 290);
            if (reported || (known && (j !== 2 || !n || d.intensity))) {
                for (let k = 0; k < 3; k++) {
                    cv.roundRect(x+238+43*k,y+19,37,8,2,k < (reported || n) ? colour : '#344658');
                }
            }
            if (j < 2) cv.fillRect(x, y+63, 364, 1, '#25384b');
        });
    }
}

return {home,status,programs,picker,setting,climatePage,massagePage};})();
function seatMemory(storage){
    const key='comfort-g32.preview.seating.v1';
    const valid=s=>s&&Array.isArray(s.m1)&&s.m1.length===10&&
        s.m1.every(x=>Number.isInteger(x)&&Math.abs(x)<=4)&&
        typeof s.enabled==='boolean'&&Number.isInteger(s.travel)&&s.travel>=1&&s.travel<=8;
    let profiles,doors,confirm,message;
    function load(){
        profiles=[0,1].map(()=>({m1:Array(10).fill(0),enabled:true,travel:4}));
        try{
            const value=JSON.parse(storage.getItem(key));
            if(Array.isArray(value)&&value.length===2&&value.every(valid))profiles=value;
        }catch(e){/* The file can run with storage disabled. */}
        doors=[0,1].map(()=>({open:false,before:null}));
        confirm=false;message='';
        return profiles.map(p=>p.m1.slice());
    }
    function persist(){
        try{storage.setItem(key,JSON.stringify(profiles));}
        catch(e){message='Только на время просмотра';}
    }
    function view(side,positions){
        const {m1,enabled,travel}=profiles[side],door=doors[side];
        return {enabled,travel,open:door.open,away:!!door.before,confirm,message,
            distance:door.before?door.before[5]-positions[side][5]:0,
            selected:positions[side].every((v,i)=>v===m1[i])};
    }
    function act(type,side,positions,zones){
        const p=profiles[side],door=doors[side],here=positions[side];
        const accepted=confirm&&type==='accept';
        message='';confirm=false;
        if(type==='easy'){
            p.enabled=!p.enabled;
            persist();
        }
        if(type==='door'){
            door.open=!door.open;
            if(door.open&&p.enabled){
                door.before=here.slice();
                here[5]=Math.max(-4,here[5]-p.travel);
                zones[side]=5;
            }else if(!door.open&&door.before){
                positions[side]=door.before;
                door.before=null;
                zones[side]=5;
            }
        }
        if(type==='recall'&&!door.before)positions[side]=p.m1.slice();
        if(type==='save'){
            if(door.before){
                const travel=door.before[5]-here[5];
                if(travel>0){
                    p.travel=travel;message='Отъезд сохранён';persist();
                }else message='Сдвиньте кресло назад';
            }else if(here.every((v,i)=>v===p.m1[i]))message='M1 уже сохранена';
            else confirm=true;
        }
        if(accepted&&!door.before){
            p.m1=here.slice();message='M1 сохранена';persist();
        }
    }
    return {load,act,view};
}
function memoryControls(cv,hit,text,seat){
    const {enabled,open,away,selected,confirm,message}=seat;
    const left=514,right=1252,width=302,top=82,low=421;
    const card=(x,y,h,on)=>{
        cv.roundRect(x,y,width,h,11,on?'#133350':'#101f30');
        cv.strokeRoundRect(x,y,width,h,11,1.4,on?'#3a7ca6':'#2b465f');
    };
    const blue='#69caff',white='#eff6ff',muted='#a3bbd1';
    card(left,top,82,selected&&!away);
    cv.roundRect(left+16,top+18,57,46,8,selected&&!away?'#57c5ff':'#244360');
    text('M1',left+44,top+50,25,selected&&!away?'#0c2139':blue,'center');
    text('Основная',left+89,top+35,28,away?muted:white);
    text(away?'В памяти':selected?'Выбрана':'Восстановить',left+89,top+63,21,selected&&!away?blue:muted);
    if(selected&&!away)cv.polyline([[left+255,top+42],[left+263,top+50],[left+278,top+33]],3,blue);
    if(!away)hit('recall','Восстановить основную посадку M1',left,top,width,82,selected);
    card(right,top,82,enabled);
    text('Лёгкий выход',right+17,top+35,27,white);
    text(enabled?'При открытии двери':'Выключен',right+17,top+63,21,enabled?blue:muted);
    cv.roundRect(right+225,top+25,60,32,16,enabled?'#39acfa':'#41556b');
    cv.circle(right+(enabled?269:241),top+41,12.5,'#f3faff');
    hit('easy','Лёгкий выход',right,top,width,82,enabled);
    if(confirm){
        text('Заменить посадку M1?',left+151,433,24,white,'center');
        for(const [i,name] of ['Отмена','Заменить'].entries()){
            const x=left+i*155;
            cv.roundRect(x,444,147,54,9,i?'#175787':'#182f46');
            text(name,x+73,479,23,i?white:muted,'center');
            hit(i?'accept':'cancel',name,x,444,147,54);
        }
    }else{
        card(left,low,71,false);
        const x=left+22,y=low+19;
        cv.polyline([[x,y],[x+23,y],[x+30,y+7],[x+30,y+31],[x,y+31],[x,y]],2.4,blue);
        cv.polyline([[x+7,y],[x+7,y+11],[x+21,y+11],[x+21,y]],2,blue);
        cv.strokeRoundRect(x+6,y+18,18,13,2,2,blue);
        const name=away?'Сохранить отъезд':'Сохранить M1';
        text(message||name,left+67,low+44,message.length>19?18:25,message?'#6de5c4':white);
        hit('save',name,left,low,width,71);
    }
    card(right,low,71,open);
    const x=right+19,y=low+17;
    // The door emblem changes with the simulated door, even with auto travel off.
    cv.polyline([[x+2,y+33],[x+2,y+13],[x+14,y+1],[x+34,y+1],[x+34,y+33],[x+2,y+33]],2.4,blue);
    cv.line(x+3,y+15,x+33,y+15,2,blue);
    cv.line(x+22,y+21,x+28,y+21,2.4,blue);
    if(open)cv.polyline([[x+36,y+5],[x+44,y+10],[x+44,y+36],[x+36,y+31]],2.5,'#e1f3ff');
    const door=open?'Закрыть дверь':'Открыть дверь';
    text(door,right+76,low+44,26,white);
    hit('door',door,right,low,width,71);
}

const menu=['Сиденья','Регулировки','Массаж','Диагностика'];
const tabs=['Сигналы','Изменения'];
const presets=['Пример 1','Пример 2','Всё выкл.','Часть данных','Ожидание','Нет обновлений'];
const cyan='#59c4ff', paper='#f1f7ff', grey='#9eb5cc';
const seatNames=['Водитель','Пассажир'];
const demos=[
    [2,0,2,0,3,0], [0,2,3,3,0,0], [0,0,0,0,0,0],
    [15,null,'unknown',1,null,null], [null,null,null,null,null,null], [2,0,1,0,2,0]
];
function createReview(clock=Date.now,storage=null){
    let page=0, side=0, preset=0, values=[], history=[], start, pending=false, zones, positions;
    let expired, missing, details=false, tab=0, picker=-1, programs;
    const describe=d=>!d.known?(d.label||'Не распознано'):d.active===undefined?d.label:
        d.active&&!d.intensity?'Вкл.':d.active?['Вкл.','Слабый','Средний','Сильный'][d.intensity]:'Выкл.';
    const memory=seatMemory(storage);
    function unpack(i,n){
        const f=monitor.FIELDS[i];
        if(n===null)return null;
        if(!f.pos)return monitor.decode(f,{[f.key]:n===15?15:'STUFE_'+n});
        if(n==='unknown')return monitor.decode(f,{unknown:9});
        const raw={['statusMassage'+f.pos]:n?'MASSAGE_ACTIVE':'MASSAGE_INACTIVE'};
        if(n){
            raw['statusIntensityPneumaticSeat'+f.pos]=n;
            raw['statusProgramPneumaticSeat'+f.pos]=programs[f.side]+1;
        }
        return monitor.decode(f,raw);
    }
    function record(field,from,to){
        history.unshift({field,from,to,sec:Math.floor((clock()-start)/1000)});
        history.length=Math.min(6,history.length);
    }
    function change(i,n){
        expired[i]=false;
        const from=unpack(i,values[i]),to=unpack(i,n);
        if(from&&to&&from.raw!==to.raw){
            record(monitor.FIELDS[i],from,to);
        }
        values[i]=n;
    }
    function load(i){
        programs=i===1?[4,5]:[0,2];picker=-1;
        details=false; pending=false; preset=i; start=clock(); history=[]; values=Array(6).fill(0);
        expired=Array(6).fill(i===5);
        missing=i===3?'Нет данных':'Ожидание';
        if(i<3){
            for(let k=0;k<6;k++)if(demos[i][k]){
                change(k,demos[i][k]);
                start-=2000;
            }
        }
        else values=demos[i].slice();
    }
    function reset(){
        side=page=0; positions=memory.load(); zones=[6,6]; load(0);
    }
    reset();
    function state(){
        const rows=monitor.FIELDS.map((field,i)=>{
            const data=pending?null:unpack(i,values[i]);
            const stale=!!data&&expired[i];
            const age=data?(stale?19:0):null;
            return {field,data,age,stale,program:programs[field.side],label:stale?'Нет обновлений':data?data.label:
                pending?'Ожидание':missing};
        });
        return {rows,history};
    }
    function act(key){
        const [type,raw]=key.split('-'),n=Number(raw);
        if(page===1&&type!=='ready')memory.act(type,side,positions,zones);
        if(type==='page'){page=n;picker=-1;}
        if(type==='program'&&page===2&&!pending)picker=n;
        if(type==='back')picker=-1;
        if(type==='choose'&&picker>=0&&seats.programs[n]){
            const prev=programs[picker];
            if(prev!==n){
                const entry=k=>({known:true,label:seats.programs[k][0]});
                record({kind:'Программа',side:picker},entry(prev),entry(n));
                programs[picker]=n;
            }
            picker=-1;
        }
        if(type==='tab'&&page===3)tab=n;
        if(type==='details'&&page===3&&tab===0)details=!details;
        if(type==='seat'){side=n;page=1;}
        if(type==='zone')zones[side]=n;
        if(type==='preset'){load(n);page=0;}
        if(type==='reset')reset();
        if(page!==3)tab=0;
        if(page!==3||tab!==0)details=false;
        if(/^temp-[0134]-[0-3]$/.test(key)&&!pending){change(n,Number(key.slice(-1)));preset=-1;}if(type==='level'&&!pending){
            const prev=values[n];
            change(n,Number.isInteger(prev)&&prev>=0&&prev<=3?(prev+1)%4:1);
            preset=-1;
        }
        if(type==='power'&&!pending){
            change(n<4?2:5,n%4);
            preset=-1;
        }
        if(type==='step'){
            const mode=zones[side], b=adjust.buttons(side,mode)[n];
            const index=mode===7&&n>1?9:mode;
            const up=['Выше','Сильнее','Шире','Длиннее','Вперёд'].includes(b.title);
            positions[side][index]=Math.min(4,Math.max(-4,positions[side][index]+(up?1:-1)));
        }
        if(type==='center'){
            positions[side][zones[side]]=0;
            if(zones[side]===7)positions[side][9]=0;
        }
        if(type==='read'){
            history=[]; start=clock(); pending=true;
        }
        if(type==='ready'&&pending){
            pending=false;
            expired.fill(false);
            if(preset===4){values=demos[0].slice();preset=0;}
            else if(preset===5)preset=-1;
        }
    }
    function render(cv,live,animate,climate){
        const hits=[];
        const snap=live||state(), historyRows=snap.history;
        const seen=snap.rows.filter(r=>r.data&&!r.stale).length;
        const text=(s,x,y,size,color=paper,align='left')=>cv.text(s,x,y,size,color,{font:'label',literal:true,align});
        const hit=(id,label,x,y,w,h,selected)=>hits.push({id,label,x,y,w,h,selected});
        const line=(x,y,u,v,col,width=3)=>cv.line(x,y,u,v,width,col);
        const box=(x,y,w,h,active)=>cv.roundRect(x,y,w,h,9,active?'#18507b':'#12283e');
        const center=(s,x,y,size,col)=>text(s,x,y,size,col,'center');
        function title(heading){
            cv.fillRect(28,17,5,28,cyan);
            text('КОМФОРТ G32',49,42,28,cyan);
            text(heading,320,42,30,paper);
            cv.fillRect(25,59,1550,1,'#2b4562');
        }
        const accents={'Подогрев':'#ff9361','Вентиляция':cyan,'Массаж':'#bc9aff','Программа':'#bc9aff'};
        if(page===1&&live){title('Регулировки');if(live.manual)controlView(cv,text,hit,live.manual);else panel(cv,text,hit,live.comfort,false);}else if(page===1){
            const m=zones[side];
            adjust.render(cv,side,m);
            drawPose(cv,side,m,animate(side,positions[side]));
            cv.fillRect(1080,0,520,59,'#080f19');
            for(let s=0;s<2;s++)hit('seat-'+s,seatNames[s],641+s*210,0,210,60,s===side);
            adjust.order.forEach((zone,row)=>hit('zone-'+zone,adjust.modes[zone][0],25,adjust.rowY(row)-24,443,48,m===zone));
            const list=adjust.buttons(side,m);
            list.forEach(({x,y,title},i)=>hit('step-'+i,title,x,y-44,264,88));
            function meter(x,y,n,flipped){
                const selected=4+(flipped?-n:n);

                for(let a=0;a<9;a++){
                    const u=x+22*a;
                    const on=a===selected;
                    cv.roundRect(u,y-(on?6:3),14,on?12:6,3,on?cyan:a===4?'#849db4':'#2a445d');
                }
            }
            if(m===7){
                meter(589,290,positions[side][7],false);
                meter(1289,290,positions[side][9],false);
            }else{
                for(const x of [589,1289])meter(x,363,positions[side][m],side&&[1,2,5,8].includes(m));
            }
            box(1112,8,212,43,false);center('Сброс зоны',1218,38,24,cyan);
            hit('center','Сбросить выбранную регулировку',1112,6,212,49);
            memoryControls(cv,hit,text,memory.view(side,positions));
        }else{
            cv.fillRect(0,0,1600,520,'#080f19');
            if(page===0&&live&&live.overview){
                title('Подогрев четырёх мест');
                require('./all-seats').draw(cv,live,text,hit);
                return {page,side,hits,seen};
            }
            title(picker>=0?'Программы массажа  ·  '+seatNames[picker]:page===0?(climate?'Климат сидений':'Передние сиденья'):menu[page]);
            if(page===0){
                if(live&&!climate){
                    box(792,6,284,48,false);
                    center('Все четыре места',934,39,25,cyan);
                    hit('all-seats','Подогрев четырёх мест',792,4,284,52);
                }
                box(1094,6,230,48,false);
                const label=climate?'Назад':'Климат';
                center(label,1209,39,26,cyan);
                hit(climate?'climate-back':'climate',label,1094,4,230,52);
            }
            if(page===0&&climate)seats.climatePage(cv,snap.rows,text,hit,live,climate);
            else if(page===0){
                seats.home(cv,snap.rows,text);
                for(let s=0;s<2;s++){
                    const x=s?1194:42;
                    cv.polyline([[x+338,104],[x+349,115],[x+338,126]],3,cyan);
                    hit('seat-'+s,seatNames[s]+' · открыть регулировки',x,73,364,76);
                    hit('picture-'+s,seatNames[s]+' · кресло',s?833:424,66,343,440);
                    for(let k=0;k<3;k++){
                        const i=3*s+k, r=snap.rows[i];
                        if(live&&k<2)hit('climate-'+i,r.field.kind,x-9,157+107*k,383,101);if(!live&&!pending)hit('level-'+i,seatNames[s]+' · '+r.field.kind+' · '+r.label,x-9,157+107*k,383,101);
                    }
                }
            }
            if(page===2){
                if(live)seats.massagePage(cv,snap.rows,text,hit,climate);
                else if(picker>=0)seats.picker(cv,snap.rows,text,hit,picker);
                else seats.setting(cv,snap.rows,text,hit,pending);
            }
            if(page===3){
                if(live){
                    box(665,6,412,48,false);
                    center('Возможности автомобиля',871,39,25,cyan);
                    hit('cap-open','Возможности автомобиля',665,3,412,53);
                }
                if(tab!==2){
                    box(1100,8,224,43,false);
                    center('Ответы   '+seen+' / 6',1212,39,25,seen===6?'#5de0b0':paper);
                }
                cv.fillRect(25,132,1550,1,'#2b4562');
                (live?tabs.concat('Приводы'):tabs).forEach((name,i)=>{
                    const x=25+i*287, on=tab===i, color=on?cyan:grey;
                    if(on){
                        cv.gradientRect(x,61,284,70,[[0,'#080f19'],[1,'#13334d']]);
                        cv.fillRect(x,129,284,4,cyan);
                    }
                    const u=x+(i?52:69),y=96;
                    if(i===2){
                        cv.strokeRoundRect(u-14,y-10,28,20,5,2,color);
                        cv.line(u-21,y,u-14,y,3,color);
                        cv.line(u+14,y,u+21,y,3,color);
                    }else if(i){
                        cv.arc(u,y,12,15,-55,283,color);
                        cv.polyline([[u-17,y-11],[u-10,y-9],[u-9,y-16]],2.6,color);
                        cv.polyline([[u,y-8],[u,y],[u+6,y+4]],2.6,color);
                    }else{
                        for(let j=0;j<3;j++){
                            cv.circle(u-13,y-9+j*9,2.4,color);
                            line(u-6,y-9+j*9,u+14,y-9+j*9,color,2.6);
                        }
                    }
                    text(name,u+30,106,29,on?paper:grey);
                    hit('tab-'+i,name,x,61,284,71,on);
                });
                box(1342,74,230,44,false);
                if(tab===2 && live){
                    center('Регулировки',1457,105,24,cyan);
                    hit('page-1','Регулировки',1342,69,230,54);
                    panel(cv,text,hit,live.comfort,true);
                }else{
                    center(pending?'Ожидание':'Перечитать',1457,105,24,cyan);
                    if(!pending)hit('read','Перечитать данные и очистить журнал',1342,69,230,54);
                }
            }
            if(page===3&&tab===0){
                box(1100,74,224,44,details);
                center(details?'Скрыть коды':'Коды BMW',1212,105,24,cyan);
                hit('details','Коды BMW',1100,69,224,54,details);
                text('Кресло',33,169,23,grey);
                text(details?'Код BMW':'Функция',296,169,23,grey);
                text(details?'Ответ блока':'Состояние',756,169,23,grey);
                text('Давность',1558,169,23,grey,'right');
                snap.rows.forEach((r,i)=>{
                    const y=218+53*i;
                    if(i%2===0)cv.fillRect(23,y-34,1554,50,'#101e2d');
                    text(seatNames[r.field.side],33,y,27);
                    text(details?r.field.name:r.field.kind,296,y,26,accents[r.field.kind]);
                    let label=r.data&&!r.stale?describe(r.data):r.label;
                    if(!live&&!r.stale&&r.data&&r.data.active)label=seats.programs[r.program][0]+' · '+label;
                    if(details&&r.data&&r.data.codeLines){
                        const lines=r.data.codeLines;
                        text(fit(cv,lines[0],22,675),756,y-12,22,r.stale?grey:paper);
                        text(fit(cv,lines[1],22,675),756,y+11,22,r.stale?grey:paper);
                    }else text(details&&r.data?fit(cv,r.data.raw,24,675):label,756,y,details?24:27,r.data&&!r.stale?paper:grey);
                    text(r.data?r.age+' с':'—',1558,y,26,grey,'right');
                });
            }
            if(page===3&&tab===1){
                if(!historyRows.length){
                    center('Пока нет изменений',800,301,39,paper);
                    center(live?'Измените режим штатной кнопкой после первого ответа.':'В разделе «Сиденья» нажмите на подогрев, вентиляцию или массаж.',800,358,28,grey);
                }else{
                    for(const [name,x] of [['Время',36],['Кресло',221],['Функция',527],['Было',779],['Стало',1210]])text(name,x,169,23,grey);
                    historyRows.forEach((h,i)=>{
                        const y=218+i*53;
                        if(i%2===0)cv.fillRect(23,y-34,1554,50,'#101e2d');
                        text('+'+h.sec+' с',36,y,25,grey);
                        text(h.field.rear?['Сзади слева','Сзади справа'][h.field.side]:seatNames[h.field.side],221,y,27);
                        text(h.field.kind,527,y,27,accents[h.field.kind]);
                        text(describe(h.from),779,y,26,grey);
                        cv.polyline([[1162,y-9],[1190,y-9],[1183,y-16]],2,grey);
                        line(1190,y-9,1183,y-2,grey,2);
                        text(describe(h.to),1210,y,27);
                    });
                }
            }
        }

        if(live&&climate&&(page===0||page===2)&&!live.checking){
            const x=page===0?552:762, w=page===0?188:290;
            cv.roundRect(x,6,w,48,9,climate.enabled?'#483524':'#125572');
            const action=climate.enabled?'Завершить':'Управлять';
            center(action,x+w/2,39,24,climate.enabled?'#ffd19d':paper);
            hit('live-switch',action,x,4,w,51);
            if(climate.enabled&&climate.result)
                center(climate.result,page===0?912:610,39,20,'#88e2ed');
        }
        cv.roundRect(1342,6,230,48,9,live?'#123947':'#493018');
        center(live?(live.manual?'Открыть демо':'Данные BMW'):'Демо-режим',1457,39,24,live?'#73e7e0':'#ffc680');
        hit('toggle','Сменить режим',1342,3,230,53);
        return {page,side,hits,seen};
    }
    return {act(key){act(key.replace('picture-','seat-'));},render};
}
module.exports={createReview,surface,menu};
