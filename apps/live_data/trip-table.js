'use strict';

const TRIPS = require('./trips');
const {saneTime} = require('./trip-history');
const PAGE = 5;
const pad = n => (n < 10 ? '0' : '') + n;
const num = (n, digits) => Number.isFinite(n) ? n.toFixed(digits).replace('.', ',') : '—';

// Only the old recorder used epoch timestamps. BMW supplies local calendar time.
function archived(x) {
    const d = saneTime(x.start) && (!Number.isFinite(x.end) || x.start<=x.end) ? new Date(x.start) : null;
    const s = Math.floor((x.driveMs + x.idleMs) / 1000);
    const fuel = TRIPS.hasFuel(x);
    return {
        start: d ? pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '.' + d.getFullYear() +
            '  ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) : 'Дата неизвестна',
        duration: Number.isFinite(s) ? pad(Math.floor(s / 3600)) + ':' + pad(Math.floor(s / 60) % 60) + ':' + pad(s % 60) : null,
        km: x.km, precise: true, speed: null, vmax: x.vmax, tank0: x.tank0, tank1: x.tank1,
        litres: fuel ? x.l : null, avg: fuel ? TRIPS.per100(x.km, x.l) : null,
        cost: fuel && !x.unknownCost && x.price > 0 ? x.l * x.price : null
    };
}

let page = 0, archive = false;
module.exports = function draw(cv, t, G, titleButtons, history, cu, redraw) {
    const legacy = history.legacy || [];
    if (!legacy.length) archive = false;
    const list = archive ? legacy : history.trips;
    const pages = Math.max(1, Math.ceil(list.length / PAGE));
    page = Math.max(0, Math.min(page, pages - 1));
    const title = (archive ? 'Архив приложения' : 'История BMW') +
        (pages > 1 ? '   ·   ' + (page + 1) + ' / ' + pages : '');
    G.panel(cv, t, 24, 260, 1552, 252, title);
    const buttons = [];
    if (legacy.length) buttons.push({
        label: archive ? 'Поездки BMW' : 'Архив', key: archive ? 'trip-bmw' : 'trip-archive',
        run: () => { archive = !archive; page = 0; redraw(); }
    });
    if (pages > 1) buttons.push(
        { label: 'Новее', key: 'trip-newer', busy: page === 0, run: () => { page--; redraw(); } },
        { label: 'Раньше', key: 'trip-older', busy: page === pages - 1, run: () => { page++; redraw(); } }
    );
    titleButtons(cv, t, title, buttons, 260);
    if (list.length) cv.text(archive ? 'Старые записи могут быть неполными' : 'Топливо и стоимость рассчитаны по данным БК',
        1552, 297, 20, t.dim, { align: 'right' });

    const money = cu === 'RUB' ? 'руб.' : cu;
    const labels = ['Начало', 'Длительность', 'Путь, км', 'Средняя, км/ч', 'Расход, л/100 км',
        'Топливо, л', 'Стоимость, ' + money, 'Макс., км/ч', 'Бак до / после, л'];
    const widths = [226, 133, 116, 174, 185, 140, 170, 177, 183];
    const cols = labels.map((label, i) => ({ label, w: widths[i], align: i ? 'right' : 'left' }));
    const end = list.length - page * PAGE;
    const rows = list.slice(Math.max(0, end - PAGE), end).reverse().map(item => {
        const x = archive ? archived(item) : item;
        const tank = x.tank0 == null && x.tank1 == null ? '—' : num(x.tank0, 0) + ' / ' + num(x.tank1, 0);
        const cost = x.currency && x.currency!==cu ? null : x.cost;
        return [x.start, x.duration || '—', num(x.km, x.precise ? 1 : 0), num(x.speed, 1),
            num(x.avg, 1), num(x.litres, 2), num(cost, cu === 'RUB' ? 0 : 2), num(x.vmax, 0), tank];
    });
    G.table(cv, t, 48, 316, 1504, cols, rows, { rowH: 32, size: 22,
        empty: 'Текущая поездка появится здесь, когда бортовой компьютер BMW начнёт следующую.' });
};
