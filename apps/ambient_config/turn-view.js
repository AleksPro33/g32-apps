'use strict';
// Tab 3: ПОВОРОТНИКИ — BMW Munich Cockpit v2.0 with 3D Luxury Cabin Interior Render & live door-strip flash preview.
const Studio = require('./studio');
const { hex } = require('./scenes');

const text = Studio.white, dim = Studio.dim, amber = '#ff9d2e', champagne = Studio.champagne;
const right = { align: 'right', literal: true }, label = { literal: true }, mid = { align: 'center', literal: true };
const { cycle } = require('./turn-stalk');

function phase(input) {
    const { enabled, sync, shift, timing, manual, elapsed, applied, frame } = input;
    const live = timing && timing.side;
    const hazard=live==='both';
    const driven=!!(live && timing.source && (hazard || sync));
    const period=driven ? timing.period : timing ? timing.fallback(!live || timing.stalkIndex!=null,input.period) : cycle;
    let side = 0, lit = false, source = 'Ожидание поворота';
    if(hazard){
        side=input.hazardOn?'both':0;
        lit=!!(side && input.hazardLit);
        source=!side?'Мигание выключено':!driven?'Расчётный ритм':
            timing.source==='repeat'?'По повторам · оценка':
            (timing.fromRead?'Чтение ламп':'Сигнал BMW')+' · '+(timing.source==='CDS2'?'CDS2':'Light');
    }
    else if (!enabled) source = 'Мигание выключено';
    else if (live) {
        side = live === 'left' ? -1 : 1;
        source = !sync ? 'Собственный ритм' : !driven ?
            (timing.stalkIndex!=null?'Рычаг · расчёт':'По направлению') :
            timing.source==='repeat' ? 'По повторам · оценка' :
            timing.rhythm && timing.rhythm.marker && !timing.toggles ? 'Метки начала · '+(timing.source==='CDS2'?'CDS2':'Light') :
            (timing.fromRead?'Чтение ламп':'Сигнал ламп')+' · '+(timing.source==='CDS2'?'CDS2':'Light');
        if (applied !== undefined) lit = applied;
        else if (!sync && frame !== undefined) lit = frame;
        else if (sync) lit=timing.phaseAt(timing.clock.now(),shift,period).lit;
        else lit=(timing.clock.now()-timing.rise)%660<330;
    } else {
        const p=sync ? period : 660;
        const age = elapsed - (sync ? shift : 0);
        if (manual && age < 3*p) {
            side = manual;
            lit = age >= 0 && age % p < p/2;
            source='Проверка на экране';
        }
        if (!sync) source = 'Собственный ритм';
    }
    const test = !!side && !live;
    const measured=driven && timing.periodKnown && timing.rhythm && timing.rhythm.stable;
    return { side, lit, source, test, period, driven, measured, hazard, hazardRgb:input.hazardRgb,
        key: [side, lit, source, test, Math.round(period), measured, hazard, hazard && input.hazardRgb].join('/') };
}

function draw(cv, t, v) {
    const { side, lit, source, hazard } = v.phase;
    const rgb = v.rgb;
    const turnHex = hex(rgb);
    Studio.backdrop(cv, {
        accent: amber,
        heroGlow: amber,
        glowX: 400,
        glowY: 270,
        glowSize: 780,
        glowAlpha: lit ? 0.24 : 0.14,
        fiber: ['#0c40a8', amber, '#2078ff']
    });

    // Left Hero: Real 3D Glacier Silver + Brown/Beige Luxury Cabin (interior door strips flash only when active/tested)
    Studio.cabinHero(cv, 22, 60, 700, 390, {
        night: t.cabinNight,
        upper: v.look.upper,
        lower: v.look.lower,
        flashSide: lit ? side : 0,
        darkSide: lit ? 0 : side,
        decorLower: v.decorLower,
        flashRgb: hazard?v.phase.hazardRgb:rgb,
        lights: v.lights, frontOnly: !hazard && v.front
    });

    // Bottom left test controls & diagnostics
    const usable = v.enabled && !v.live;
    Studio.rotary(cv, 'turn-left', 38, 444, 158, 48, 'Тест Левый', usable ? () => v.demo(-1) : null, side === -1, amber);
    Studio.rotary(cv, 'turn-right', 208, 444, 158, 48, 'Тест Правый', usable ? () => v.demo(1) : null, side === 1, amber);
    Studio.rotary(cv, 'turn-diagnostics', 378, 444, 178, 48, 'Диагностика', () => v.diagnostics(false), false, Studio.ice);
    Studio.rotary(cv, 'turn-rhythm', 568, 444, 144, 48, 'Ритм', () => v.diagnostics(true), true, Studio.ice);

    // RIGHT WING: Sculptural BMW Munich Cockpit typography & telemetry controls
    Studio.blade(cv, 815, 104, 60, amber, 4);
    cv.text(hazard?'АВАРИЙНАЯ СИГНАЛИЗАЦИЯ':'РИТМ ПОВОРОТНИКА',840,106,15,champagne,label);
    Studio.fitLabel(cv,source,840,145,332,26,v.phase.measured?Studio.emerald:amber,label);
    cv.text(hazard?'Верхние полосы четырёх дверей · автоматическая синхронизация':'Мигает только верхняя полоса со стороны поворота',840,178,16,dim,label);
    if(hazard && !v.phase.driven){
        cv.text('ОЖИДАНИЕ МЕТОК BMW',1550,106,15,champagne,right);
    }else if(v.sync || hazard){
        const p=Math.round(v.phase.period);
        cv.text(v.phase.driven ? (v.phase.measured?'ИЗМЕРЕННЫЙ ПЕРИОД':'ОЖИДАНИЕ ЗАМЕРА') :
            'ПЕРИОД БЕЗ СИГНАЛА ЛАМП',1550,106,15,champagne,right);
        if(v.phase.driven){
            cv.text(v.phase.measured?p+' мс':'—',1550,150,29,Studio.emerald,right);
        }else{
            Studio.rotary(cv,'turn-faster',1190,119,68,43,'-5',p>480?()=>v.adjustPeriod(-5):null,false,Studio.ice);
            cv.text(p+' мс',1314,147,21,text,mid);
            Studio.rotary(cv,'turn-slower',1370,119,68,43,'+5',p<1100?()=>v.adjustPeriod(5):null,false,Studio.ice);
            Studio.rotary(cv,'turn-auto',1450,119,102,43,'Авто',()=>v.adjustPeriod(0),!v.period,Studio.ice);
        }
    }

    Studio.hairline(cv, 840, 198, 712, true);

    // Row 1: Enable toggle
    cv.text(hazard?'НАСТРОЙКИ ПОВОРОТНИКОВ':'МИГАНИЕ ВЕРХНЕЙ ПОЛОСЫ', 840, 236, 16, '#7d96b6', label);
    cv.text(v.enabled ? 'АКТИВНО' : 'ВЫКЛЮЧЕНО', 1456, 236, 18, v.enabled ? Studio.emerald : dim, right);
    Studio.togglePill(cv, 1478, 229, v.enabled, Studio.emerald);
    if (cv.own) cv.target(836, 206, 720, 46, v.toggle, 'turn-glow', 4);

    // Row 2: Doors scope
    cv.text('ДВЕРИ ПРИ ПОВОРОТЕ', 840, 286, 16, '#7d96b6', label);
    Studio.rotary(cv, 'turn-front', 1110, 260, 206, 40, 'Только передние', () => v.doors(true), v.front, amber);
    Studio.rotary(cv, 'turn-all', 1328, 260, 224, 40, 'Передние и задние', () => v.doors(false), !v.front, amber);

    // Row 3: Sync & phase shift
    cv.text(hazard?'ПОВОРОТНИКИ':'СИНХРОНИЗАЦИЯ', 840, 338, 16, '#7d96b6', label);
    Studio.fitLabel(cv, v.sync ? 'Сдвиг вспышки' : 'Выключена', 1048, 338, 170, 17, v.sync ? '#8bd4ff' : dim, label);
    Studio.togglePill(cv, 1234, 331, v.sync, Studio.ice);
    if (cv.own) cv.target(836, 310, 476, 44, v.toggleSync, 'turn-sync', 4);
    if (v.sync) {
        Studio.rotary(cv, 'turn-earlier', 1326, 312, 68, 38, '-25', v.shift > -200 ? () => v.adjust(-25) : null, false, Studio.ice);
        cv.text((v.shift > 0 ? '+' : '') + v.shift + ' мс', 1438, 337, 17, text, mid);
        Studio.rotary(cv, 'turn-later', 1484, 312, 68, 38, '+25', v.shift < 200 ? () => v.adjust(25) : null, false, Studio.ice);
    }

    // Row 4: Quick luminous color orbs (10 quick colors, evenly spaced inside right wing)
    cv.text('ЦВЕТ ВСПЫШКИ', 840, 381, 15, '#7d96b6', label);
    Studio.rotary(cv, 'turn-hue-minus', 839, 388, 62, 38, '-', () => v.hue(-15), false, amber);
    Studio.rotary(cv, 'turn-hue-plus', 912, 388, 62, 38, '+', () => v.hue(15), false, amber);
    v.quick.slice(0, 10).forEach(([name, paint], i) => {
        const cx = 1004 + i * 58, cy = 392;
        const selected = turnHex === hex(paint);
        Studio.orb(cv, cx, cy, selected ? 15 : 12, paint, selected);
        if (cv.own) cv.target(cx - 24, cy - 22, 48, 44, () => v.paint(paint), 'turn-' + name, 4);
    });

    // Bottom right actions
    Studio.rotary(cv, 'turn-cancel', 1126, 444, 200, 48, 'Отмена', v.cancel, false, Studio.ice);
    Studio.rotary(cv, 'turn-save', 1340, 444, 212, 48, 'Сохранить', v.save, true, amber);
}

// Display only. The caller owns the sampling session and its interlocks.
function probeScreen(cv,probe){
    const s=probe.state(), ice=Studio.ice, muted='#9fb5cf';
    const stages=['Фон','Левый','Пауза','Правый','Пауза','Аварийка','Выкл.'];
    const accent=s.error?amber:s.done?Studio.emerald:ice;
    Studio.backdrop(cv,{accent,split:1000});
    Studio.blade(cv,40,80,26,accent,4);
    cv.text('ЗАМЕР ФАР',62,102,24,text,label);
    const status=s.auto?'АВТОЗАМЕР':s.running?'ШАГ '+s.step+' ИЗ 7':s.done?'ЗАМЕР ЗАВЕРШЁН':s.error?'УСЛОВИЯ ЗАМЕРА':'ПОДГОТОВКА';
    cv.text(status,950,101,17,accent,right);
    const title=s.running?s.title:s.error?'Выключите поворотники и аварийку':
        s.done?'Возможных каналов найдено  '+s.candidates:s.ready?'Можно начинать замер':'Остановитесь и выберите P';
    Studio.fitLabel(cv,title,60,182,s.running?718:890,42,text,label);
    if(s.running)cv.text(Math.ceil(s.seconds)+' с',950,182,45,ice,right);
    const hint=s.auto?'Идёт запись в фоне. Можно закрыть экран.':s.running?'Следуйте подсказкам до конца замера':
        s.done?'Для подтверждения ритма нужно сверить запись со вспышками BMW':
        'Выключите поворотники и аварийку. Следуйте подсказкам 70 секунд.';
    Studio.fitLabel(cv,s.error||hint,60,228,890,23,s.error?amber:muted,label);
    if(s.auto){
        Studio.fitLabel(cv,'Левый и правый по 15 с, затем аварийка на 20 с.',60,285,885,23,text,label);
        Studio.fitLabel(cv,'После выключения поворотника запись продолжается до 35 с.',60,325,885,20,ice,label);
    }else stages.forEach((name,i)=>{
        const x=60+i*129, selected=s.running && s.step===i+1;
        const completed=s.done || (s.running && s.step>i+1);
        cv.roundRect(x,280,116,selected?7:4,2,selected?ice:completed?Studio.emerald:'#263f58');
        cv.text(name,x+58,324,20,selected?text:completed?Studio.emerald:muted,mid);
    });
    Studio.hairline(cv,60,350,890,false);
    cv.text('Во время замера подсветка салона не обновляется.',60,391,21,muted,label);
    cv.text('Тест только считывает данные. Фарами управляете вы.',60,425,21,muted,label);

    cv.text('ПОЛУЧЕНО ЗНАЧЕНИЙ',1040,102,19,ice,label);
    [['bdc','Блок кузова'],['fl','Левая фара'],['fr','Правая фара'],
        ['trailer','Сигнал прицепа'],['phase','Спецрежимы фар'],['button','Кнопка аварийки']].forEach((row,i)=>{
        const y=154+51*i, count=s.counts[row[0]]||0;
        Studio.hairline(cv,1040,y-33,505,true);
        cv.text(row[1],1040,y,21,muted,label);
        cv.text(String(count),1540,y,24,count?text:dim,right);
    });
    Studio.fitLabel(cv,s.running?'Оставайтесь в P до конца замера':
        s.ready?'В P замер начнётся сам при фиксации поворотника':'Для старта нужны стоянка и подтверждение P',60,482,890,19,
        s.running||s.ready?muted:amber,label);
    if(s.running)Studio.rotary(cv,'probe-stop',1040,448,278,48,'Остановить',()=>probe.stop(),true,amber);
    else Studio.rotary(cv,'probe-start',1040,448,278,48,s.done?'Повторить вручную':'Ручной замер',
        s.ready?()=>probe.start():null,s.ready,ice);
    Studio.rotary(cv,'probe-back',1332,448,216,48,'Назад',()=>probe.close(),false,ice);
}

function rhythm(cv,sync,back,probe){
    if(probe && probe.page)return probeScreen(cv,probe);
    const r=sync.rhythm, active=!!sync.side;
    const source=r && r.source;
    const repeat=source==='repeat';
    const side=r && ({left:'Левый поворот',right:'Правый поворот',both:'Аварийка'})[r.side];
    const ready=r && r.stable, ms=r && r.ms;
    const accent=ready && !r.lost?Studio.emerald:amber;
    const muted='#9fb5cf', ice=Studio.ice;
    const input=repeat?'Повторы направления · Light '+r.field:
        source?(source==='CDS2'?'CDS2':'Light')+(r.read?' · чтение':' · события'):
        r && r.stalk?'Рычаг':'Направление';
    const state=!r?'Ожидание сигнала':r.lost?'Сигнал потерян':
        !source?'Расчётный ритм':ready?(repeat?'Устойчивые повторы':'Устойчивый ритм'):
        r.intervals.length>=2?'Ритм нестабилен':active?'Идёт замер':'Мало данных';
    const hazard=r && r.side==='both';
    const note=!sync.settings.get('turnGlow') && !(hazard && sync.settings.get('hazardRed'))?'Мигание верхней полосы выключено в настройках':
        !hazard && sync.settings.get('turnSync')===false?'Синхронизация выключена · показаны только данные BMW':
        !r?'Включите поворотник на стоянке. Экранный тест не участвует в замере.':
        r.lost?'Нет свежих меток. Управление полосой по этой серии завершено.':
        !source && r.saved?'Нет меток вспышек. Используется прошлый замер '+r.estimate+' мс.':
        !source?'Нет отдельных меток вспышек. Время рассчитывается по таймеру.':
        repeat?'Ритм оценён по повторным сообщениям. Выключение рассчитывается.':
        r.falls?'Начало и конец вспышки определяются по переходам сигнала.':
        'Получены метки начала. Длительность свечения рассчитывается.';
    Studio.backdrop(cv,{accent:ice,split:770});
    Studio.blade(cv,40, 80,26,ice,4);
    cv.text('РИТМ ПОВОРОТНИКОВ',62,102,24,text,label);
    cv.text(!r?'АВТОДИАГНОСТИКА':active?'ТЕКУЩАЯ СЕРИЯ':'ПОСЛЕДНЯЯ СЕРИЯ',722,101,16,ice,right);
    cv.text(r?side:'Нет поворота',60,160,29,text,label);
    cv.text(state,722,159,23,accent,right);
    cv.text('ИСТОЧНИК',60,207,16,muted,label);
    cv.text(r?input:'—',722,208,22,text,right);
    Studio.hairline(cv,60,234,662,false);
    cv.text('ПЕРИОД',60,278,16,muted,label);
    cv.text('МЕТОК В МИНУТУ',346,278,16,muted,label);
    cv.text('ВСЕГО МЕТОК',600,278,16,muted,label);
    cv.text(ms?ms+' мс':'—',60,344,49,ms?accent:muted,label);
    cv.text(ms?String(Math.round(60000/ms)):'—',346,344,49,text,label);
    cv.text(r?String(r.rises):'—',600,344,49,text,label);
    cv.text('Метки выключения  '+(r?r.falls:0)+'      Короткие повторы  '+(r?r.echoes:0),60,398,19,muted,label);
    cv.text('ПОСЛЕДНИЕ ИНТЕРВАЛЫ  /  МС',818,103,18,ice,label);
    const list=r?r.intervals:[];
    for(let i=0;i<9;i++){
        const x=820+81*i, n=list[i];
        const h=n?Math.min(96,Math.round(n/12)):2;
        cv.roundRect(x,220-h,60,h,1,n?accent:'#223a51');
        cv.text(n?String(n):'—',x+30,249,18,n?text:muted,mid);
    }
    Studio.hairline(cv,818,273,725,true);
    cv.text('КАНАЛ ЗА СЕАНС',818,309,15,muted,label);
    cv.text('СОБЫТИЯ',1082,309,15,muted,right);
    cv.text('ЧТЕНИЯ',1252,309,15,muted,right);
    cv.text('ПОСЛЕДНИЕ ПАУЗЫ  /  МС',1540,309,15,muted,right);
    sync.monitor.rows.forEach((row,i)=>{
        const y=339+28*i;
        const times=row.arrivals.slice(-4);
        const delta=times.slice(1).map((e,j)=>Math.round(e.time-times[j].time));
        cv.text(['Направление 1','Направление 2','Лампы Light','Лампы CDS2'][i],818,y,17,text,label);
        cv.text(String(row.events),1082,y,17,text,right);
        cv.text(String(row.reads),1252,y,17,text,right);
        Studio.fitLabel(cv,delta.join('   /   ')||'—',1540,y,258,17,muted,right);
    });
    Studio.hairline(cv,54,444,1488,false);
    Studio.fitLabel(cv,note,60,483,probe?972:1220,20,muted,label);
    if(probe)Studio.rotary(cv,'rhythm-probe',1060,452,258,44,'Замер фар',()=>probe.open(),false,ice);
    Studio.rotary(cv,'rhythm-back',1332,452,216,44,'Назад',back,false,ice);
}

module.exports = { draw, phase, rhythm };
