'use strict';
/**
 * pages.js — Live Data telemetry lists (Signals, Engine, Energy, Unit values)
 * styled in BMW Munich Cockpit Concept v2.0: pure obsidian stage, diagonal light blade,
 * champagne group headers, fading row dividers, bottom-lit action buttons.
 */
const { withAlpha } = require('./kit/canvas');
const K = require('./cockpit');
const C = K.C;

const ROWS = 12, ROW_H = 33, TOP = 108;

function listPanel(cv, t, G, fit, o) {
    const extra = cv.extra || 0;
    const px = 24, py = 48, pw = 1552, ph = 456 + extra;
    K.surface(cv, px, py, pw, ph, 6);
    K.blade(cv, 42, 62, 26, C.ice, 4);
    const title = String(o.title);
    cv.text(title, 58, 86, 24, C.white, { font: 'bold', spacing: 0.3 });
    let bx = 58 + cv.textWidth(title, 24, { font: 'bold' }) + 26;
    (o.buttons || []).forEach((b) => {
        if (b) bx += K.btn(cv, t, bx, 58, 0, 36, b.label, b.run, b) + 10;
    });
    if (o.progress !== null && o.progress !== undefined) {
        const w = 280, x = 1554 - w;
        cv.roundRect(x, 72, w, 7, 3, C.track);
        if (o.progress < 0) {
            const f = (Date.now() / 1200) % 1;
            cv.roundRect(x + f * (w - 80), 72, 80, 7, 3, C.ice);
        } else {
            cv.roundRect(x, 72, Math.max(8, w * o.progress), 7, 3, C.ice);
        }
        if (o.note) cv.text(fit(cv, o.note, 20, Math.max(200, x - 18 - bx)), x - 18, 86, 20, C.white, { align: 'right' });
    } else if (o.note) {
        cv.text(fit(cv, o.note, 20, Math.max(200, 1554 - bx - 24)), 1554, 86, 20, o.noteColor || C.champagne, { align: 'right' });
    }
    K.hairline(cv, 42, 99, 1516, false);

    const rows = o.rows || [];
    if (!rows.length) {
        cv.text(o.empty || 'Nothing to show', 800, Math.round((TOP + py + ph) / 2) + 8, 26, C.muted, { align: 'center' });
        K.fiberStrip(cv, extra);
        return false;
    }

    const bottom = py + ph - 12, clipTop = TOP - 4;
    let sy = 0, gliding = false;
    if (o.scroll) {
        const s = o.scroll;
        s.max = Math.max(0, rows.length * ROW_H - 3 - (bottom - TOP));
        s.y = G.clamp(s.y, 0, s.max);
        sy = G.scrollPosition('liveData:' + o.key, s);
        gliding = sy !== s.y;
        cv.clip(px, clipTop, pw, py + ph - 6 - clipTop);
    }

    rows.forEach((row, i) => {
        const y = TOP + i * ROW_H - sy;
        if (y + ROW_H < clipTop || y > py + ph) return;
        if (row.header) {
            K.blade(cv, 48, y + 8, 17, C.champagne, 3);
            cv.text(String(row.header).toUpperCase(), 64, y + 23, 17, C.champagne, { font: 'bold', spacing: 0.4 });
            K.hairline(cv, 64, y + ROW_H - 3, 1484, false);
            return;
        }
        if (i === o.cursor) {
            cv.roundRect(40, y, 1520, ROW_H - 3, 5, withAlpha(C.ice, 0.16));
            cv.fillRect(40, y + 4, 3, ROW_H - 11, C.ice);
        }
        if (cv.own && row.run) cv.target(40, Math.max(y, clipTop), 1520, ROW_H - 3, row.run, row.key);
        const nameW = row.source ? 740 : 1060;
        cv.text(fit(cv, row.name, 21, nameW), 62, y + 22, 21, row.dimName ? C.muted : C.white);
        if (row.source) cv.text(fit(cv, row.source, 17, 300), 824, y + 21, 17, row.sourceWarn ? C.amber : C.muted);
        cv.text(fit(cv, row.text, 22, 400, { font: 'bold' }), 1542, y + 22, 22, row.warn ? C.amber : row.dim ? C.muted : C.white, { align: 'right', font: 'bold' });
        if (i < rows.length - 1 && !rows[i + 1].header) cv.fillRect(48, y + ROW_H - 2, 1500, 1, withAlpha('#8bd4ff', 0.08));
    });

    if (o.scroll) {
        cv.noclip();
        const s = o.scroll;
        if (s.max) {
            const vis = bottom - clipTop, bh = Math.max(40, vis * vis / (vis + s.max));
            const bar = { x: px + pw - 10, y: clipTop + (vis - bh) * sy / s.max, w: 5, h: bh };
            cv.roundRect(bar.x, bar.y, bar.w, bar.h, 2, withAlpha(C.ice, 0.45));
            cv.scroll = { y: clipTop, bar };
        }
    }
    K.fiberStrip(cv, extra);
    return gliding;
}

module.exports = { listPanel, ROWS, ROW_H };
