'use strict';
const G = require('./kit/gauges');
const coverage = require('./coverage');
const RIGHT = {align: 'right'};
const MID = {align: 'center'};
const names = ['Погашен', 'Горит', 'Мигание 1', 'Мигание 2', 'Мигание 3'];
const perPage = 7;

function draw(cv, t, m, o) {
    const all = o.demo ? [] : m.history.rows;
    const rows = o.filter ? all.filter(r=>r.side === (o.filter === 1 ? 'left' : 'right')) : all;
    const pair = o.demo || o.busy ? null : m.pair;
    const side = (i, title) => {
        const x = 24 + i * 340, b = pair && pair[i];
        const text = b === 13 ? 'Ошибка' : names[b] || 'Нет данных';
        const colour = b === 13 ? t.crit : b >= 1 && b <= 4 ? t.warn : b === 0 ? t.text : t.dim;
        G.panel(cv,t,x,44,324,155,title);
        cv.text(text,x+18,137,35,colour,{font:'bold'});
        const count = all.filter(r=>!r.partial && r.side === (i ? 'right' : 'left')).length;
        cv.text('Включений в истории',x+18,179,19,t.dim);
        cv.text(String(count),x+302,179,24,t.text,RIGHT);
    };
    side(0,'Левый индикатор');
    side(1,'Правый индикатор');
    const status = o.demo ? 'Демо · опрос отключён' : o.busy ? 'Пауза на время диагностики' :
        m.note || (m.at === null ? 'Ожидание данных' : 'Ответ BDC · ' + o.when(m.at).slice(-8));
    cv.text(status,42,235,21,pair ? t.text : t.warn);
    const recording = m.backgroundOn ? (m.backgroundAt === null ? 'Фон включён' :
        'Ответ в фоне · ' + o.when(m.backgroundAt).slice(-8)) : 'Только на вкладке';
    cv.text(o.demo || o.busy ? 'Запись приостановлена' : recording,670,235,18,t.dim,RIGHT);

    G.panel(cv,t,24,254,664,258,'Последний скан');
    const scan = o.demo ? null : o.scan;
    cv.text(scan ? o.when(scan.at) : 'Нет скана',667,296,19,t.dim,RIGHT);
    const ecu = addr => scan && scan.ecus.find(e=>e.addr===addr);
    function summary(addr) {
        const e = ecu(addr);
        return !e || !coverage.read(e) ? 'Нет данных' : 'Кодов ' + coverage.state(e);
    }
    cv.text('Слева',421,339,19,t.dim,RIGHT);
    cv.text('Справа',665,339,19,t.dim,RIGHT);
    [['Передние радары',0x28,0x20],['Задние радары',0x2A,0x08]].forEach((a,i)=>{
        const y = 377 + i * 38;
        cv.text(a[0],42,y,21,t.text);
        cv.text(summary(a[1]),421,y,21,t.text,RIGHT);
        cv.text(summary(a[2]),665,y,21,t.text,RIGHT);
    });
    cv.fillRect(42,435,624,1,t.track);
    cv.text('Блок SAS',42,476,21,t.text);
    const sas = ecu(0x22);
    const active = sas && coverage.read(sas) ? '   ·   Активных ' +
        sas.dtcs.filter(d=>d.mem==='fault' && (d.status&1)).length : '';
    cv.text(summary(0x22)+active,665,476,21,t.text,RIGHT);

    const panel = G.panel(cv,t,704,44,872,468,'История срабатываний');
    const pages = Math.max(1, Math.ceil(rows.length/perPage)), idx = o.index % pages;
    const hint = !cv.own && pages>1 ? 'Подробнее  ' + (idx+1) + '/' + pages : 'До 100 на сторону';
    const error = !o.demo && m.history.error;
    if (cv.own && !o.demo && all.length) {
        ['Все','Слева','Справа'].forEach((label,i)=>{
            G.button(cv,t,1172+i*128,56,120,42,label,()=>o.select(i),{key:'blind-side-'+i,primary:o.filter===i});
        });
    } else cv.text(hint,1553,86,19,t.dim,RIGHT);
    if (error) cv.text('Архив не сохранён',1550,132,18,t.crit,RIGHT);
    if(!rows.length){
        cv.text(o.demo ? 'История скрыта в деморежиме' : 'Срабатываний пока нет',1140,254,29,t.text,MID);
        cv.text(o.demo ? 'Для записи выключите деморежим' : 'Здесь появятся время, сторона и режим индикации',1140,306,21,t.dim,MID);
        return;
    }
    cv.text('Время',726,135,18,t.dim);
    cv.text('Сторона',995,135,18,t.dim);
    cv.text('Пиковый режим',1150,135,18,t.dim);
    if (!error) cv.text('Начало',1361,135,18,t.dim);
    const list = cv.own ? rows : rows.slice(idx*perPage,(idx+1)*perPage);
    const height = panel.y + panel.h - 162;
    const step = cv.own ? height / Math.floor(height / 48) : 50;
    o.scrolled(cv,t,panel,o.scroll,'blind',150,150,list.length*step,(sy,from,to)=>{
        list.forEach((r,i)=>{
            const y = Math.round(182 + i*step - sy);
            if(y+10<from || y-25>to)return;
            cv.fillRect(726,y-32,815,1,t.track);
            cv.text(o.when(r.at),726,y,20,t.text);
            cv.text(r.side==='left'?'Слева':'Справа',995,y,21,t.text,{font:'bold'});
            cv.text(names[r.level],1150,y,21,r.level>1?t.warn:t.text);
            cv.text(r.partial?'Уже горел':'Включился',1361,y,19,r.partial?t.dim:t.text);
        });
    });
}
module.exports = {draw, perPage};
