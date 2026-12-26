'use strict';
/**
 * seqview.js - the Sequencer and Stealth tabs (from Exterior Lights by Paget96, PR #254), drawn from the state main.js
 * hands over.
 *
 *   Sequencer  six sequences: the beat grid (tap a cell to switch a light in that beat), the car from above playing it,
 *              Play / Stop and the beat length. The body controller's light functions, parked, 30 s at most a press.
 *   Stealth    (its own setting) the headlight units dark while parked: the car as it would look, what it covers,
 *              start / stop, how long.
 *
 *   drawSequencer(cv, t, s)   drawStealth(cv, t, s)   carView(cv, t, x, y, w, h, lit, o)
 */
// Keep the simple schematic below as a fallback for installations without cabin artwork.
const presetName = name => ({Welcome:'Приветствие','Left right':'Слева направо',Pulse:'Пульс','Rear only':'Сзади',
    Wave:'Волна','Hazard style':'Аварийка'})[name] || name;
const { withAlpha } = require('./kit/canvas');
const { LIGHTS, BEATS } = require('./presets');

const GO = '#2fd27a', AMBER = '#ffb020', RED = '#ff3b3b', WHITE = '#f4f6ff';
const COLOR = { high: WHITE, cornL: WHITE, cornR: WHITE, fog: '#fff4c8', indL: AMBER, indR: AMBER, parkL: '#dfe8ff', parkR: '#dfe8ff',
    brake: RED, reverse: WHITE, rearFog: '#ff6060' };

/* The car from above, front up; lit = Set of light functions on; o.front: false draws the headlights dark (Stealth). */
function carView(cv, t, x, y, w, h, lit, o) {
    o = o || {};
    const cw = Math.min(w * 0.62, h * 0.46), ch = h - 40, cx = x + w / 2, top = y + 20, l = cx - cw / 2, r = cx + cw / 2, bot = top + ch;
    cv.roundRect(l, top, cw, ch, cw * 0.28, withAlpha('#ffffff', 0.06));
    cv.strokeRoundRect(l, top, cw, ch, cw * 0.28, 2, withAlpha('#ffffff', 0.35));
    cv.roundRect(l + cw * 0.14, top + ch * 0.24, cw * 0.72, ch * 0.2, 14, withAlpha('#9ab8ff', 0.12));   // windscreen
    cv.roundRect(l + cw * 0.16, top + ch * 0.48, cw * 0.68, ch * 0.24, 10, withAlpha('#ffffff', 0.04));  // roof
    cv.roundRect(l + cw * 0.18, top + ch * 0.76, cw * 0.64, ch * 0.1, 10, withAlpha('#9ab8ff', 0.1));    // rear window
    const lamp = (fn, lx, ly, lw, lh, glow) => {
        const on = lit.has(fn) && !(o.front === false && glow === 'front'), c = COLOR[fn];
        if (on) {
            cv.roundRect(lx - 8, ly - 8, lw + 16, lh + 16, 10, withAlpha(c, 0.22));
            if (glow === 'front' || glow === 'rear') {
                const dy = glow === 'front' ? -1 : 1, by = glow === 'front' ? ly - 4 : ly + lh + 4;
                cv.fill([[lx + lw / 2, by], [lx + lw / 2 - 20, by + dy * 30], [lx + lw / 2 + 20, by + dy * 30]], withAlpha(c, 0.12));
            }
        }
        cv.roundRect(lx, ly, lw, lh, 5, on ? c : withAlpha('#ffffff', 0.14));
    };
    const fw = cw * 0.2, fy = top + 14;
    // front: headlight (high beam inner, parking ring outer), cornering at the corner, indicator, fog low on the bumper
    lamp('parkL', l + cw * 0.08, fy, fw, 12, 'front'); lamp('parkR', r - cw * 0.08 - fw, fy, fw, 12, 'front');
    lamp('high', l + cw * 0.3, fy + 2, fw * 0.6, 12, 'front'); lamp('high', r - cw * 0.3 - fw * 0.6, fy + 2, fw * 0.6, 12, 'front');
    lamp('cornL', l + 4, fy + 22, 14, 22, 'front'); lamp('cornR', r - 18, fy + 22, 14, 22, 'front');
    lamp('indL', l + cw * 0.1, fy + 24, fw * 0.7, 8); lamp('indR', r - cw * 0.1 - fw * 0.7, fy + 24, fw * 0.7, 8);
    for(const left of [true,false]){
        const mx=left?l-16:r-2, my=top+ch*.31;
        cv.roundRect(mx,my,18,10,4,'#414857');
        lamp(left?'indL':'indR',mx+1,my+2,16,4);
    }
    lamp('fog', l + cw * 0.22, top - 6, cw * 0.14, 8, 'front'); lamp('fog', r - cw * 0.22 - cw * 0.14, top - 6, cw * 0.14, 8, 'front');
    // rear: brake / tail outer, indicators, reverse, rear fog
    const ry = bot - 26;
    lamp('brake', l + cw * 0.06, ry, fw, 14, 'rear'); lamp('brake', r - cw * 0.06 - fw, ry, fw, 14, 'rear');
    lamp('indL', l + cw * 0.06, ry - 14, fw * 0.6, 8); lamp('indR', r - cw * 0.06 - fw * 0.6, ry - 14, fw * 0.6, 8);
    lamp('reverse', cx - cw * 0.18, bot - 8, cw * 0.1, 8, 'rear'); lamp('rearFog', cx + cw * 0.08, bot - 8, cw * 0.1, 8, 'rear');
    cv.text('Front', cx, top - 14, 14, t.dim, { align: 'center', font: 'bold', spacing: 0.3 });
    if (o.front === false) cv.text('Headlights dark', cx, top + ch * 0.53, 16, GO, { align: 'center', font: 'bold', spacing: 0.3 });
}

/*
 * s: { presets, slot, preset, beat (null when not playing), playing, lit (Set), blocked (why Play can't start, or
 * null), note, noteType, effectName, pick(i), toggle(beat, fn), effect(), play(), stop(), speed(ms), switchList() }
 */
const V=require('./exterior');
const {ice,gold,red,white,dim,seam,label,mid,right,choice,action,fit}=V;
const effects={'Wig-Wag':'Маятник','Dual Flash':'Двойная вспышка','Chase':'Бегущий свет','Knight Rider':'Туда и обратно',
    'Front-Rear Wave':'Перед и зад','All Flash':'Общая вспышка','Alternating':'Чередование','Heartbeat':'Сердцебиение','Sparkle':'Искры'};
const nameOf=s=>effects[s]||presetName(s);
const Programs=require('./front-programs');
function sequenceStatus(note){
    if(!note || !/^Sequence/.test(note))return '';
    if(/^Sequence done/.test(note))return 'Сценарий завершён';
    if(/^Sequence stopped$/.test(note))return 'Сценарий остановлен';
    if(/стоянки|standing still/.test(note))return 'Сценарий остановлен · нет подтверждения стоянки';
    if(/^Sequence not started/.test(note))return 'Запуск недоступен · проверьте состояние фар';
    if(/^Sequence stopped/.test(note))return 'Сценарий прерван · подробности в журнале';
    return '';
}
const rows=['Дальний свет','Поворотный лев.','Поворотный прав.','Передние ПТФ','Поворотник лев.','Поворотник прав.',
    'Габарит лев.','Габарит прав.','Стоп-сигналы','Задний ход','Задние ПТФ'];
function progress(s){
    return s.beat==null?'Ожидание ответа блока':'Шаг '+(s.beat+1)+' из 16 · состояние ламп не считывается';
}
function mirrorHint(cv,s){
    if(!s.playing && s.preset.beats.some(beat=>beat.includes('indL')||beat.includes('indR')))
        cv.text('Зеркала на модели мигают вместе с поворотниками',28,436,18,dim,label);
}
function drawPrograms(cv,t,s){
    const p=s.preset, accent=s.playing?gold:ice;
    V.header(cv,s.playing?'Управление фарами':s.tour?'На экране · повтор '+s.tour.repeat+' из 3':'Предпросмотр',655,accent);
    require('./front-view').car(cv,s.playing?{lamp:''}:Programs.frame(p,s.beat,s.phase),106);
    cv.text(p.name,330,341,31,white,mid);
    fit(cv,p.hint,30,380,608,22,dim);
    // The thin strip follows all 16 steps, including the silent ones.
    p.beats.forEach((v,i)=>{
        const x=30+i*38, marked=i===s.beat;
        const c=!v.length?'#334150':v[0].startsWith('ind')?gold:ice;
        cv.roundRect(x,404,30,6,2,c);
        if(marked)cv.strokeRoundRect(x-3,398,36,18,4,2,white);
    });
    cv.text(s.tour?'Сценарий '+(s.slot+1)+' из '+s.presets.length:'Готовые сценарии',688,81,25,white,label);
    cv.text('Один повтор за '+Programs.cycle(p),1567,81,21,accent,right);
    s.presets.forEach((q,i)=>{
        const x=685+i%2*449, y=99+Math.floor(i/2)*62;
        choice(cv,'program-'+q.id,x,y,438,53,q.name,()=>s.pick(i),i===s.slot,s.playing,accent);
    });
    cv.line(685,293,1572,293,1,seam);
    cv.text('Скорость',687,329,24,white,label);
    cv.text(s.playing?'Для смены скорости остановите сценарий':s.tour?'Общий темп только для просмотра':s.saveFailed?'Не удалось сохранить скорость':'У каждого сценария своя скорость',
        1569,329,20,s.saveFailed?gold:dim,right);
    Programs.speeds.forEach(([ms,title],i)=>{
        const x=685+i*179;
        const selected=p.beatMs===ms;
        choice(cv,'program-speed-'+ms,x,345,170,65,title,()=>s.speed(ms),selected,s.playing,accent);
        for(let j=0;j<5;j++)cv.roundRect(x+51+j*14,397,11,3,1,j>i?'#43505e':selected?accent:'#a7bacd');
    });
    mirrorHint(cv,s);
    if(s.tour){
        cv.text('Просмотр на модели · без команд на автомобиль',28,462,20,ice,label);
        cv.text('Выберите реплику, чтобы перейти к ней',28,497,21,dim,label);
        choice(cv,'program-tour-stop',668,448,912,56,'Завершить просмотр',s.previewAll,true,false,ice);
        return;
    }
    const blocked=!s.playing&&s.blocked;
    const status=blocked?V.reason(blocked):s.playing?progress(s):
        sequenceStatus(s.note)||'Предпросмотр не включает фары автомобиля';
    fit(cv,status,28,462,609,21,blocked||s.noteType==='warn'?red:dim);
    cv.text('Только на стоянке на закрытой территории',28,497,21,gold,label);
    choice(cv,'seq-custom',668,448,234,56,'Мои сценарии',s.switchList,false,s.playing);
    choice(cv,'program-tour',913,448,282,56,'Смотреть все по 3 раза',s.previewAll,false,s.playing,ice);
    action(cv,t,'program-play-'+p.id+'-'+p.beatMs+'-'+s.revision,1206,448,374,'Запустить на автомобиле',
        s.playing?s.stop:s.play,s.playing,s.blocked);
}
function drawSequencer(cv,t,s){
    if(s.ready)return drawPrograms(cv,t,s);
    const p=s.preset,b=s.beat,accent=s.playing?gold:ice;
    V.header(cv,s.playing?'Управление фарами':'Предпросмотр',592,accent);
    V.car(cv,12,100,.716,s.playing?new Set():s.lit);
    const step=b==null?'—':('0'+(b+1)).slice(-2);
    fit(cv,nameOf(p.name),29,405,326,27,white);
    cv.text('Шаг   '+step+' / 16',566,405,23,accent,right);
    s.presets.forEach((q,i)=>choice(cv,'seq-slot'+i,608+i*163,51,156,48,nameOf(q.name),()=>s.pick(i),i===s.slot,s.playing,accent));
    const gx=790,gy=134,cw=49,rh=26;
    for(let i=0;i<BEATS;i++){
        const x=gx+i*cw;
        if(i===b)cv.roundRect(x,105,cw,318,4,withAlpha(accent,.19));
        cv.text(String(i+1),x+cw/2,126,17,i===b?white:dim,mid);
        if(i%4===0&&i!==0)cv.line(x,108,x,418,1,seam);
    }
    LIGHTS.forEach(([fn],r)=>{
        const y=gy+r*rh;
        cv.text(rows[r],gx-13,y+19,18,dim,right);
        for(let i=0;i<BEATS;i++){
            const x=gx+i*cw,on=p.beats[i].indexOf(fn)>=0;
            cv.roundRect(x+3,y+3,cw-6,rh-6,3,on?COLOR[fn]:i===b?withAlpha(accent,.25):i%4===0?'#283442':'#202933');
            if(!s.playing&&cv.own&&cv.target)cv.target(x,y,cw,rh,()=>s.toggle(i,fn),'seq-cell'+r+'-'+i,3);
        }
    });
    if(b!=null)cv.strokeRoundRect(gx+b*cw,105,cw,318,4,2,accent);
    const blocked=!s.playing&&s.blocked;
    mirrorHint(cv,s);
    const note=s.saveFailed?'Не удалось сохранить изменения':blocked?V.reason(s.blocked):s.playing?progress(s):sequenceStatus(s.note)||'Изменения сохраняются сразу · до 30 с на стоянке';
    fit(cv,note,28,464,561,21,blocked||s.noteType==='warn'?red:dim);
    cv.text('Только на закрытой территории',28,497,21,gold,label);
    const speed=Programs.speeds.findIndex(([ms])=>ms===p.beatMs);
    choice(cv,'seq-ready',608,448,238,56,'Готовые сценарии',s.switchList,false,s.playing,ice);
    choice(cv,'seq-effect',857,448,228,56,s.effectName?nameOf(s.effectName):'Сменить эффект',s.effect,false,s.playing);
    choice(cv,'seq-beat',1096,448,273,56,'Темп · '+Programs.speeds[speed][1],
        ()=>s.speed(Programs.speeds[(speed+1)%Programs.speeds.length][0]),false,s.playing);
    action(cv,t,'seq-play-'+s.slot+'-'+p.beatMs+'-'+s.revision,1380,448,200,'Запустить',s.playing?s.stop:s.play,s.playing,s.blocked);
}

function drawStealth(cv,t,s){
    const blocked=!s.on && (s.why||s.blocked);
    const front=require('./front-view');
    V.header(cv,s.on?'Команды блока фар':'Стоянка',655,ice);
    front.car(cv,{lamp:''},118);
    const status=s.on?'Управление фарами':blocked?'Запуск недоступен':'Фары на стоянке';
    const colour=s.on?gold:blocked?red:ice;
    cv.circle(694,116,7,colour);
    cv.text(status,714,125,26,white,label);
    const message=!s.permitted ? 'Гашение фар выключено. Допуск действует отдельно от шоу.' : s.why&&/no headlight/.test(s.why)?'Нет ответа от блоков фар':blocked?V.reason(blocked):'Блоки фар   /   '+s.headName;
    fit(cv,message,686,154,870,19,colour);
    const info=[
        ['Передние фары',s.on?'Ближний свет, дневные огни и габариты в фарах · запрос на отключение.':'Ближний свет, дневные огни и габариты в фарах погаснут.'],
        ['Задние фонари','Сохранят штатное управление.'],
        ['Завершение режима','По таймеру, кнопке «Стоп», при движении или запирании.']
    ];
    info.forEach(([a,b],i)=>{
        const y=174+i*84;
        cv.line(684,y,1565,y,1,seam);
        cv.text(a,692,y+32,22,white,label);
        cv.text(b,692,y+60,18,dim,label);
    });
    cv.text('Только на стоянке на закрытой территории.',28,456,19,gold,label);
    cv.text('Не начинайте движение с выключенными фарами.',28,486,18,dim,label);
    if (!s.on) choice(cv,'stealth-permit',44,367,560,50,
        s.permitted?'Запретить гашение фар':'Разрешить гашение фар на стоянке',
        s.toggle, s.permitted, !s.permitted && !s.canEnable);
    const left=Math.max(0,Math.round(s.leftMs/1000));
    const line=s.on?'Осталось   '+Math.floor(left/60)+':'+('0'+left%60).slice(-2):s.note&&/Stealth/.test(s.note)?s.note:'Таймер отключения';
    fit(cv,line,688,480,440,20,s.on||s.noteType==='warn'?gold:dim);
    choice(cv,'stealth-min',1148,446,175,54,s.minutes+' мин',s.cycleMinutes,false,s.on);
    action(cv,t,'stealth-go',1338,446,232,'Запустить',s.on?s.stop:s.start,s.on,blocked);
}

module.exports = { drawSequencer, drawStealth, carView };
