'use strict';
const {withAlpha: alpha} = require('./kit/canvas');
const fonts = require('./kit/fonts');
const {keys, touring} = require('./studio');
const S = require('./scenes');
const ring = {cx:1003, cy:219, r:126, R:164};
const slider = {left:918, right:1484, y:476};
const sliderAt = (x,y) => x>=slider.left-18 && x<=slider.right+18 && Math.abs(y-slider.y)<=29;
const sliderValue = x => Math.min(100, Math.max(5, Math.round(5+95*(x-slider.left)/(slider.right-slider.left))));
const canShowCar = rhd => !rhd && fonts.has('g32cabin');
const text='#f7f9ff', dim='#b5bfcb', seam='#3b434e';
const mid={align:'center',literal:true}, right={align:'right',literal:true}, label={literal:true};
const rgbCode=c=>S.hex(c.rgb).toUpperCase();
const ramp=['#ff0000','#ffff00','#00ff00','#00ffff','#0000ff','#ff00ff','#ff0000'];

function chip(cv,x,y,c,r) {
    cv.circle(x,y,r+6,alpha(c.rgb,.21));
    cv.circle(x,y,r,c.rgb);
    cv.arc(x,y,r-1,r,0,360,alpha(text,.5));
}
function drawWheel(cv,{cx,cy,r,R},paints,name) {
    // Let each colour interval use the renderer's entire interpolation table.
    for(let i=0;i<6;i++) {
        const from=i*60, to=from+60;
        cv.arc(cx,cy,r,R,from,to+.35,ramp[i],{ramp:[ramp[i],ramp[i+1]],rampFrom:from,rampTo:to});
    }
    for(const paint of paints){
        if(name(paint.rgb)==='White') continue;
        const a=S.hueOf(paint.rgb)*Math.PI/180;
        const x=cx+Math.sin(a)*(r+R)/2, y=cy-Math.cos(a)*(r+R)/2;
        const radius=(R-r)/2+1;
        cv.circle(x,y,radius,'#04080f');
        cv.circle(x,y,radius-2,text);
        cv.circle(x,y,radius-7,paint.rgb);
    }
}
function spectrum(cv,v,button) {
    const {cx,cy,r}=ring, {upper,lower}=v.look;
    const c=v.part==='lower'?lower:upper;
    const two=v.part==='all' && rgbCode(upper)!==rgbCode(lower);
    drawWheel(cv,ring,two?[upper,lower]:[c],v.name);
    cv.circle(cx,cy,r-11,'#090d13');
    if(two){
        chip(cv,cx-32,cy-38,upper,23);
        chip(cv,cx+32,cy-38,lower,23);
        cv.text('Два цвета',cx,cy+21,30,text,mid);
        cv.text('Верх и низ',cx,cy+55,22,dim,mid);
    }else{
        cv.circle(cx,cy,r-11,alpha(c.rgb,.09));
        chip(cv,cx,cy-41,c,26);
        cv.text(v.name(c.rgb),cx,cy+23,29,text,{align:'center'});
        cv.text(rgbCode(c),cx,cy+57,23,dim,mid);
    }
    for(const sign of [-1,1]){
        const x=sign<0?823:1123;
        button(sign<0?'h-':'h+',x,350,60,50,()=>v.hue(sign*15));
        cv.polyline([[x+30-5*sign,364],[x+30+6*sign,375],[x+30-5*sign,386]],3,text);
    }
}
function controls(cv,t,v) {
    const {target,keycap}=keys(cv,t.sel);
    const {upper,lower}=v.look, c=v.part==='lower'?lower:upper;
    cv.card(813,41,777,465,0,[[0,'#141a21'],[1,'#070a0e']]);
    spectrum(cv,v,keycap);
    const parts=[['all','Весь салон'],['upper','Верхняя зона'],['lower','Нижняя зона']];
    parts.forEach(([part,name],i)=>{
        const x=1200,y=51+i*88, active=v.part===part;
        if(active){
            cv.card(x,y,376,84,3,[[0,'#343c47'],[1,'#1c232d']]);
            cv.roundRect(x,y+3,4,78,2,t.sel);
        }
        if(i<2) cv.line(x,y+86,x+375,y+86,1,seam);
        if(!i){
            chip(cv,x+34,y+33,upper,12);
            chip(cv,x+48,y+48,lower,12);
        }else chip(cv,x+40,y+42,v.look[part],17);
        cv.text(name,x+78,y+37,27,text,label);
        const desc=i===0?'Обе зоны вместе':i===1?(v.decorLower?'Двери':'Панель и двери'):
            (v.decorLower?'Панель и низ салона':'Ноги и карманы');
        cv.text(desc,x+78,y+65,20,dim,label);
        if(i) cv.text(v.look[part].bright+'%',1559,y+50,23,active?text:dim,right);
        target('part-'+part,x,y,376,84,()=>v.pick(part));
    });
    const white=rgbCode(c)==='#FFFFFF' && (v.part!=='all'||rgbCode(lower)==='#FFFFFF');
    keycap('white',1200,328,376,64,v.white,white);
    chip(cv,1240,360,{rgb:[255,255,255]},14);
    cv.text('Белый свет',1278,369,26,text,label);
    cv.line(826,406,1578,406,1,seam);
    const {left,right:end,y}=slider;
    const dual=v.part==='all' && upper.bright!==lower.bright;
    cv.text(v.part==='all'?'Общая яркость':'Яркость',left,442,24,text,label);
    cv.text(dual?upper.bright+'%  /  '+lower.bright+'%':c.bright+'%',end,442,26,text,right);
    const point=spec=>left+(end-left)*(spec.bright-5)/95;
    const track=(spec,b,rad)=>{
        const knob=point(spec);
        cv.roundRect(left,b-3,end-left,6,3,'#454e5a');
        if(knob>left) cv.roundRect(left,b-3,knob-left,6,3,spec.rgb);
        cv.circle(knob,b,rad+4,alpha(spec.rgb,.33));
        cv.circle(knob,b,rad,text);
    };
    if(dual){ track(upper,y-11,8); track(lower,y+11,8); }
    else track(c,y,11);
    for(const sign of [-1,1]){
        const x=sign<0?823:1512;
        keycap(sign<0?'b-':'b+',x,431,64,68,()=>v.adjust(sign*10));
        cv.line(x+20,465,x+44,465,3,text);
        if(sign>0) cv.line(x+32,453,x+32,477,3,text);
    }
}
function draw(cv,t,v){
    const {keycap}=keys(cv,t.sel);
    const button=(key,x,y,w,title,fn,active)=>{
        keycap(key,x,y,w,60,fn,active);
        cv.text(title,x+w/2,y+39,w<200?22:25,fn?text:'#818997',mid);
    };
    cv.roundRect(0,36,1600,484,0,'#000000');
    if(v.model){
        v.drawModel();
        cv.text('3D-схема',509,138,31,text,label);
        cv.text('Проведите пальцем',509,179,22,dim,label);
        cv.text('по модели, чтобы',509,207,22,dim,label);
        cv.text('повернуть её',509,235,22,dim,label);
        if(!v.fallback) button('view-reset',509,273,261,'Сбросить ракурс',v.reset);
    }else{
        touring(cv,v);
        cv.text('G32',30,83,32,text,label);
        cv.text('LIGHT',101,83,32,dim,label);
    }
    if(v.notice) cv.text(v.notice,785,78,v.profile?24:21,v.warn?t.warn:v.profile?t.sel:dim,right);
    if(v.error) {
        cv.roundRect(16,392,776,45,4,'#10151c');
        cv.text(String(v.error).slice(0,62),404,421,19,t.warn,mid);
    }
    if(v.fallback){
        cv.card(813,41,777,465,0,[[0,'#141a21'],[1,'#070a0e']]);
        cv.text('Штатные цвета BMW',845,100,32,text,label);
        cv.text('Нет ответа от блока кузова. Цветовое кольцо недоступно.',845,142,23,t.warn,label);
        cv.text(v.available?'Выберите номер цвета из меню BMW':'Выбор станет доступен после подключения',845,183,22,dim,label);
        for(let i=0;i<v.slots;i++){
            const n=i+1;
            button('slot-'+n,845+i%4*181,208+Math.floor(i/4)*75,165,String(n),v.available?()=>v.slot(n):null,n===v.current);
        }
        button('again',845,437,708,'Повторить поиск',v.again);
        cv.text('Показаны сохранённые настройки',24,485,23,dim,label);
        button('light-diag',528,446,252,'Диагностика',v.diagnostics);
        return;
    }
    controls(cv,t,v);
    if(canShowCar(v.rhd)) button('view-toggle',24,446,v.profile?232:172,v.model?'Вид G32':'3D-схема',v.toggle);
    if(v.profile){
        cv.text('Профиль '+v.profile,396,485,25,t.sel,mid);
        button('done',535,446,245,'Готово',v.done,true);
    }else{
        button('car',206,446,190,'Штатный цвет',v.stock,!v.on);
        button('save',406,446,178,'В избранное',v.save);
        button('light-diag',594,446,186,'Диагностика',v.diagnostics,!!v.error);
    }
}
function diagnostics(cv,t,lights,others,back) {
    others=others||{};
    const comfort=typeof others==='boolean'?others:others.comfort;
    const reason=others.status?require('./others').description(others.status):'Светом управляет Comfort';
    const report=lights.status, last=report.last, accent='#48dedf';
    const {keycap}=keys(cv,accent);
    cv.roundRect(0,36,1600,484,0,'#070d15');
    cv.text('Диагностика подсветки',32,94,34,text,label);
    const status=comfort?reason:lights.notice ||
        (lights.state==='none'?'Нет связи с подсветкой':lights.state==='finding'?'Поиск модулей':'Нет текущих ошибок');
    cv.text(status,1566,92,24,lights.error || lights.state==='none' || comfort?t.warn:accent,right);
    const row=(x,y,w,name,value,colour)=>{
        cv.card(x,y,w,80,4,[[0,'#202f40'],[1,'#101925']]);
        cv.text(name,x+22,y+31,20,dim,label);
        cv.text(String(value),x+22,y+63,25,colour||text,label);
    };
    const when=ms=>{
        const d=new Date(ms);
        return [d.getHours(),d.getMinutes(),d.getSeconds()].map(v=>('0'+v).slice(-2)).join(':');
    };
    const op={read:'Чтение модулей',write:'Изменение света',release:'Возврат штатного света'};
    row(32,124,498,'Модулей в списке',lights.lights.length);
    row(32,214,498,'Команд подтверждено BDC',lights.writes);
    row(32,304,498,'Ошибок за сеанс',report.count+'     /     Канал занят    '+report.busyCount);
    row(546,124,1022,'Последняя ошибка',last?when(last.at)+'     /     '+op[last.op]+'     /     Шина '+(last.bus+1):'Нет записей');
    row(546,214,1022,'Код ответа',last?last.code:'—',last?t.warn:dim);
    row(546,304,1022,'Управление',comfort?'Пауза':lights.held?'Приостановлено':lights.state==='finding'?'Поиск модулей':
        lights.state==='none'?'Нет модулей':lights.scene?'G32 Light':'Штатный свет BMW');
    keycap('light-diag-back',32,432,340,66,back);
    cv.text('Вернуться к цвету',202,475,25,text,mid);
    cv.text(others.status?'Проверка настроек    '+(others.checkedAt?when(others.checkedAt):'—')+'    /    '+reason:
        'Последняя ошибка сохраняется до перезапуска приложения',1566,474,22,dim,right);
}
module.exports={draw,diagnostics,ring,sliderAt,sliderValue,canShowCar,drawWheel};
