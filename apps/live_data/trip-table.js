'use strict';

// BMW Munich Cockpit Concept v2.0 — Frameless Trip History / Archive table (matches 02-params-04-trips.png).
const TRIPS = require('./trips');
const { saneTime } = require('./trip-history');
const { withAlpha } = require('./kit/canvas');
const K = require('./cockpit');
const C = K.C;

const PAGE = 5;
const pad = n => (n < 10 ? '0' : '') + n;
const num = (n, digits) => Number.isFinite(n) ? n.toFixed(digits).replace('.', ',') : '—';
const fmtSpace = n => Number.isFinite(n) ? String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') : null;

// Only the old recorder used epoch timestamps. BMW supplies local calendar time.
function archived(x) {
    const d = saneTime(x.start) && (!Number.isFinite(x.end) || x.start <= x.end) ? new Date(x.start) : null;
    const s = Math.floor((x.driveMs + x.idleMs) / 1000);
    const fuel = TRIPS.hasFuel(x);
    return {
        start: d ? pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '.' + d.getFullYear() +
            ' · ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) : 'Дата неизвестна',
        duration: Number.isFinite(s) ? pad(Math.floor(s / 3600)) + ':' + pad(Math.floor(s / 60) % 60) + ':' + pad(s % 60) : null,
        km: x.km, precise: true, speed: null, vmax: x.vmax, tank0: x.tank0, tank1: x.tank1,
        litres: fuel ? x.l : null, avg: fuel ? TRIPS.per100(x.km, x.l) : null,
        cost: fuel && !x.unknownCost && x.price > 0 ? x.l * x.price : null
    };
}

let page = 0, archive = false;
module.exports = function draw(cv, t, G, titleButtons, history, cu, redraw, odo) {
    const legacy = history.legacy || [];
    if (!legacy.length) archive = false;
    const list = archive ? legacy : history.trips;
    const pages = Math.max(1, Math.ceil(list.length / PAGE));
    page = Math.max(0, Math.min(page, pages - 1));

    const headerY = 224;
    const title = (archive ? 'АРХИВ ПРИЛОЖЕНИЯ' : 'АРХИВ ПОЕЗДОК') +
        (pages > 1 ? ' · ' + (page + 1) + '/' + pages : '');
    cv.text(title, 44, headerY + 14, 14, C.champagne, { font: 'bold', spacing: 0.9, literal: true });
    let bx = 44 + cv.textWidth(title, 14, { font: 'bold', literal: true }) + 20;
    if (legacy.length) {
        bx += K.btn(cv, t, bx, headerY - 8, 0, 30, archive ? 'Поездки BMW' : 'Архив',
            () => { archive = !archive; page = 0; redraw(); },
            { key: archive ? 'trip-bmw' : 'trip-archive', size: 15 }) + 10;
    }
    if (pages > 1) {
        bx += K.btn(cv, t, bx, headerY - 8, 0, 30, 'Новее', () => { page--; redraw(); }, { key: 'trip-newer', busy: page === 0, size: 15 }) + 10;
        bx += K.btn(cv, t, bx, headerY - 8, 0, 30, 'Раньше', () => { page++; redraw(); }, { key: 'trip-older', busy: page === pages - 1, size: 15 }) + 10;
    }

    // Dynamic real odometer oil-service hint (only shown when fresh odo is valid and below 297 000 km)
    const oilLeft = Number.isFinite(odo) && odo > 0 && odo < 297000 ? 297000 - Math.round(odo) : null;
    const rightNote = oilLeft !== null
        ? 'ДО ЗАМЕНЫ МАСЛА (297 000 КМ): ОСТАЛОСЬ ' + fmtSpace(oilLeft) + ' КМ'
        : archive ? 'СТАРЫЕ ЗАПИСИ МОГУТ БЫТЬ НЕПОЛНЫМИ' : (list.length ? 'ТОПЛИВО И СТОИМОСТЬ РАССЧИТАНЫ ПО ДАННЫМ БК' : '');
    if (rightNote) {
        cv.text(rightNote, 1554, headerY + 14, 13, C.muted, { align: 'right', font: 'bold', spacing: 0.5, literal: true });
    }

    const money = cu === 'RUB' ? 'руб.' : cu;
    const labels = ['Начало', 'Длительность', 'Путь, км', 'Средняя, км/ч', 'Расход, л/100',
        'Топливо, л', 'Стоимость, ' + money, 'Макс., км/ч', 'Бак до / после, л'];
    const widths = [232, 138, 120, 174, 176, 138, 166, 170, 196];
    const cols = labels.map((label, i) => ({ label, w: widths[i], align: i ? 'right' : 'left' }));
    const end = list.length - page * PAGE;
    const rows = list.slice(Math.max(0, end - PAGE), end).reverse().map(item => {
        const x = archive ? archived(item) : item;
        const tank = x.tank0 == null && x.tank1 == null ? '—' : num(x.tank0, 0) + ' / ' + num(x.tank1, 0);
        const cost = x.currency && x.currency !== cu ? null : x.cost;
        return [x.start, x.duration || '—', num(x.km, x.precise ? 1 : 0), num(x.speed, 1),
            num(x.avg, 1), num(x.litres, 2), num(cost, cu === 'RUB' ? 0 : 2), num(x.vmax, 0), tank];
    });

    // Subtle open highlight behind the first row (matches 02-params-04-trips.png)
    const tableY = 258;
    const headerH = 30;
    const rowH = 42;
    if (rows.length) {
        const ry = tableY + headerH;
        if (cv.gradientRect) {
            cv.gradientRect(44, ry, 1512, rowH, [[0, withAlpha(C.deepBlue, 0.36)], [1, withAlpha(C.royal, 0.14)]]);
        } else {
            cv.fillRect(44, ry, 1512, rowH, withAlpha(C.deepBlue, 0.24));
        }
        cv.fillRect(44, ry + 2, 3.5, rowH - 4, C.ice);
    }
    const tTheme = Object.assign({}, t, { dim: C.muted, text: C.white });
    G.table(cv, tTheme, 48, tableY, 1510, cols, rows, {
        rowH, size: 22, headerSize: 13,
        empty: 'Текущая поездка появится здесь, когда бортовой компьютер BMW начнёт следующую.'
    });
    // Crisp hairline separators between rows for frameless editorial rhythm
    for (let i = 0; i < rows.length; i++) {
        cv.fillRect(44, tableY + headerH + (i + 1) * rowH, 1512, 1, withAlpha('#8bd4ff', 0.10));
    }
};
