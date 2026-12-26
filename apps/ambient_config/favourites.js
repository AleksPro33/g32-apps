'use strict';
// Tab 6: ИЗБРАННОЕ — BMW Munich Cockpit v2.0 Full 3x2 Preset Gallery (all 6 slots always visible & consistent).
const { withAlpha: alpha } = require('./kit/canvas');
const Studio = require('./studio');
const Effects = require('./effects');
const { FAVS } = require('./control');

const gold = '#dec08a', white = Studio.white, dim = Studio.dim, red = '#ff4558';
const label = { literal: true }, mid = { align: 'center', literal: true }, right = { align: 'right', literal: true };
const number = i => '0' + (i + 1);
const title = l => (Effects.names[l.kind] || ['Мой свет'])[0];
const speed = l => l.kind === 'solid' ? '' : (['', 'Низкая', 'Обычная', 'Высокая'][l.speed] || 'Обычная');

function draw(cv, t, v) {
    const { list, mine, index, action } = v;
    const count = list.filter(Boolean).length, full = count === FAVS, empty = !count, replace = action === 'replace';

    Studio.backdrop(cv, { accent: gold, heroGlow: '#0c40a8', glowX: 800, glowY: 280, glowSize: 880, glowAlpha: 0.12, fiber: ['#0c40a8', gold, Studio.emerald] });

    if (action) {
        const c = replace ? gold : red;
        Studio.blade(cv, 48, 86, 66, c, 4);
        cv.text(replace ? 'ЗАМЕНА СЛОТА ' + number(index) : 'УДАЛЕНИЕ ПРЕСЕТА ' + number(index), 70, 102, 15, c, label);
        cv.text(replace ? 'Заменить вариант ' + number(index) + '?' : 'Удалить вариант ' + number(index) + '?', 70, 144, 34, white, label);
        cv.text(replace ? 'Вместо этого варианта сохранится текущая настройка салона.' : 'Текущая подсветка салона останется без изменений.', 70, 184, 19, dim, label);
        Studio.hairline(cv, 48, 214, 1504, false);
        const show = list[index];
        if (show) {
            Studio.orb(cv, 84, 274, 20, show.upper.rgb, true);
            Studio.orb(cv, 134, 274, 16, show.lower.rgb, false);
            cv.text(title(show) + '  ·  Верх ' + show.upper.bright + '%  ·  Низ ' + show.lower.bright + '%', 176, 282, 24, white, label);
        }
        Studio.rotary(cv, 'fav-cancel', 48, 444, 260, 48, 'Отмена', v.cancel, false, Studio.ice);
        Studio.rotary(cv, 'fav-confirm', 1272, 444, 280, 48, replace ? 'Заменить' : 'Удалить', v.confirm, true, c);
        return;
    }

    // Header row
    cv.text('ИЗБРАННОЕ  ·  ' + count + ' ИЗ ' + FAVS, 48, 84, 15, gold, label);
    cv.text(v.notice ? v.notice.toUpperCase() : 'ТЕКУЩИЙ СВЕТ: ' + title(mine).toUpperCase() + '  ·  ' + mine.upper.bright + '%', 1552, 84, 15, '#8bd4ff', right);
    Studio.hairline(cv, 48, 100, 1504, false);

    // Full 3x2 Gallery showing all 6 slots clearly
    const gapX = 24, gapY = 16;
    const colW = Math.floor((1504 - gapX * 2) / 3);
    const cardH = 152;
    for (let i = 0; i < FAVS; i++) {
        const col = i % 3, row = Math.floor(i / 3);
        const x = 48 + col * (colW + gapX), y = 112 + row * (cardH + gapY);
        const l = list[i];
        if (l) {
            const c = Studio.hexOf(l.upper.rgb);
            const active = i === index || i === v.active;
            const isCurrent = i === v.active;
            cv.gradientRect(x, y, colW, cardH, active
                ? [[0, alpha(c, 0.22)], [1, alpha(c, 0.03)]]
                : [[0, '#0a1220'], [1, '#050912']]);
            cv.line(x, y, x + colW, y, active ? 2.5 : 1.5, c);
            cv.line(x, y + cardH, x + colW, y + cardH, 1, alpha('#8bd4ff', 0.14));

            cv.text(isCurrent ? 'АКТИВНЫЙ · ' + number(i) : 'СЛОТ ' + number(i), x + 22, y + 30, 13, c, label);
            cv.text(title(l), x + 22, y + 60, 22, white, label);
            cv.text((speed(l) ? speed(l) + ' · ' : '') + 'Верх ' + l.upper.bright + '% · Низ ' + l.lower.bright + '%', x + 22, y + 86, 15, dim, label);

            Studio.orb(cv, x + colW - 88, y + 48, 14, l.upper.rgb, active);
            Studio.orb(cv, x + colW - 44, y + 48, 12, l.lower.rgb, false);

            const cta = isCurrent ? 'Активен' : (i === index ? 'Применить' : 'Выбрать');
            const fn = i === index && !isCurrent ? v.apply : () => v.select(i);
            const key = i === index && !isCurrent ? 'fav-apply' : 'fav-' + i;
            Studio.rotary(cv, key, x + 22, y + cardH - 48, colW - 44, 36, cta, fn, active, c);
            if (cv.own) cv.target(x, y, colW, cardH - 52, () => v.select(i), 'fav-card-' + i, 4);
        } else {
            const nextEmpty = !list.some((item, n) => n < i && !item) && i <= list.length;
            cv.card(x, y, colW, cardH, 3, [[0, '#070d18'], [1, '#04070e']]);
            cv.line(x, y, x + colW, y, 1, nextEmpty ? alpha(gold, 0.45) : alpha('#8bd4ff', 0.12));
            cv.line(x, y + cardH, x + colW, y + cardH, 1, alpha('#8bd4ff', 0.10));
            cv.text('СЛОТ ' + number(i), x + 22, y + 30, 13, nextEmpty ? gold : '#5c708a', label);
            cv.text(nextEmpty ? 'Сохранить текущий свет' : 'Свободный слот', x + 22, y + 64, 20, nextEmpty ? white : '#7d93ad', label);
            cv.text(nextEmpty ? title(mine) + ' · ' + mine.upper.bright + '% / ' + mine.lower.bright + '%' : 'Нажмите, чтобы сохранить профиль', x + 22, y + 90, 14, dim, label);
            if (nextEmpty) Studio.orb(cv, x + colW - 46, y + 48, 13, mine.upper.rgb, false);
            Studio.rotary(cv, 'fav-save-slot-' + i, x + 22, y + cardH - 48, colW - 44, 36, '+ Сохранить сюда', () => v.save(i), nextEmpty, gold);
            if (cv.own) cv.target(x, y, colW, cardH - 52, () => v.save(i), 'fav-empty-' + i, 4);
        }
    }

    // Bottom Action Bar (clean, zero duplication)
    if (!empty) {
        Studio.rotary(cv, 'fav-delete', 48, 444, 210, 48, 'Удалить ' + number(index), v.remove, false, red);
        if (!v.current) Studio.rotary(cv, 'fav-apply-bar', 272, 444, 230, 48, 'Применить ' + number(index), v.apply, true, gold);
    }
    Studio.rotary(cv, 'fav-back', 526, 444, 200, 48, 'В салон', v.back, false, Studio.ice);
    if (!empty) Studio.rotary(cv, 'fav-replace', 764, 444, 330, 48, 'Заменить слот ' + number(index), () => v.save(index), full, gold);
    if (!full) Studio.rotary(cv, 'fav-save', 1172, 444, 380, 48, '+ Сохранить мой свет', () => v.save(), false, gold);
}

module.exports = { draw, gold };
