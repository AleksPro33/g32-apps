'use strict';
// BMW Munich Cockpit Concept v2.0 — shared 1600x520 primitives for «Параметры» (live_data).
// Strictly ES2017 (Node 8.7.0 compatible). All enhanced GPU ops safely degrade for unit-test mocks.
const { withAlpha } = require('./kit/canvas');
const { t: translate } = require('./kit/i18n');

const C = {
    bg: '#02040a',
    cardTop: '#0b1322',
    cardBot: '#050912',
    ice: '#4ea8ff',
    royal: '#16588e',
    deepBlue: '#0c40a8',
    champagne: '#dec08a',
    emerald: '#00d494',
    amber: '#ff8b4d',
    gold: '#ffd17c',
    ruby: '#ff4a50',
    white: '#f5f9ff',
    dim: '#8ea3bd',
    muted: '#5e738c',
    track: '#152033'
};

function blade(cv, x, y, h, color, w) {
    const c = color || C.ice, bw = w || 4, dx = Math.round(h * 0.20);
    cv.quad([[x + dx - 3, y], [x + dx + bw + 3, y], [x + bw + 3, y + h], [x - 3, y + h]], withAlpha(c, 0.22));
    cv.quad([[x + dx, y], [x + dx + bw, y], [x + bw, y + h], [x, y + h]], c);
    if (cv.line) cv.line(x + dx, y, x, y + h, 1, withAlpha('#ffffff', 0.42));
}

function hairline(cv, x, y, w, toRight) {
    if (cv.gradientRect) {
        cv.gradientRect(x, y, w, 1, toRight
            ? [[0, withAlpha('#8bd4ff', 0)], [1, withAlpha('#8bd4ff', 0.24)]]
            : [[0, withAlpha('#8bd4ff', 0.24)], [1, withAlpha('#8bd4ff', 0)]]);
    } else {
        cv.fillRect(x, y, w, 1, withAlpha('#8bd4ff', 0.16));
    }
}

function vline(cv, x, y, h) {
    if (cv.gradientRect) {
        cv.gradientRect(x, y, 1, h, [
            [0, withAlpha('#8bd4ff', 0)],
            [0.18, withAlpha('#8bd4ff', 0.22)],
            [0.82, withAlpha('#8bd4ff', 0.16)],
            [1, withAlpha('#8bd4ff', 0)]
        ]);
    } else {
        cv.fillRect(x, y, 1, h, withAlpha('#8bd4ff', 0.15));
    }
}

function surface(cv, x, y, w, h, r, tint) {
    const rr = r == null ? 6 : r;
    if (cv.card) {
        cv.card(x, y, w, h, rr, tint
            ? [[0, withAlpha(tint, 0.14)], [1, '#040811']]
            : [[0, '#0a111f'], [1, '#04070f']]);
    } else {
        cv.roundRect(x, y, w, h, rr, '#070d18');
    }
}

function header(cv, x, y, w, title, opts) {
    const o = opts || {};
    const c = o.color || C.ice;
    const h = o.h || 24;
    const sz = o.size || 22;
    blade(cv, x, y, h, c, 4);
    const label = o.literal ? String(title) : translate(String(title));
    const tx = x + 15;
    cv.text(label, tx, y + h - 3, sz, o.textColor || C.white, { font: 'bold', spacing: 0.3, literal: true });
    if (o.right) {
        const rightText = o.literalRight ? String(o.right) : translate(String(o.right));
        cv.text(rightText, x + w, y + h - 4, o.rightSize || 18, o.rightColor || C.champagne, { align: 'right', literal: true });
    }
    hairline(cv, x, y + h + 9, w, false);
    return tx + cv.textWidth(label, sz, { font: 'bold', literal: true }) + 24;
}

function btn(cv, t, x, y, w, h, label, run, opts) {
    const o = opts || {};
    const text = translate(String(label));
    const sz = o.size || 18;
    const bw = w || Math.max(96, Math.round(cv.textWidth(text, sz, { font: 'bold', literal: true }) + 38));
    const active = !!o.primary || !!o.active;
    const disabled = !!o.busy && !o.active;
    const accent = o.color || (active ? C.ice : '#8bd4ff');
    if (active) {
        if (cv.card) cv.card(x, y, bw, h, 4, [[0, withAlpha(accent, 0.28)], [1, withAlpha(accent, 0.08)]]);
        else cv.roundRect(x, y, bw, h, 4, withAlpha(accent, 0.22));
        cv.roundRect(x + 6, y + h - 4, bw - 12, 4, 2, withAlpha(accent, 0.35));
        if (cv.line) cv.line(x, y + h - 2, x + bw, y + h - 2, 2.5, accent);
        else cv.fillRect(x, y + h - 2, bw, 2, accent);
    } else {
        if (cv.card) cv.card(x, y, bw, h, 4, [[0, '#0b1322'], [1, '#060b14']]);
        else cv.roundRect(x, y, bw, h, 4, '#09101d');
        if (cv.line) cv.line(x, y + h - 1, x + bw, y + h - 1, 1, withAlpha('#8bd4ff', disabled ? 0.08 : 0.22));
        else cv.fillRect(x, y + h - 1, bw, 1, withAlpha('#8bd4ff', disabled ? 0.08 : 0.22));
    }
    const fg = disabled ? C.muted : (active ? C.white : '#c8d8ec');
    cv.text(text, x + bw / 2, y + h / 2 + sz * 0.34, sz, fg, { align: 'center', font: active ? 'bold' : 'label', literal: true });
    if (cv.own && run && !disabled) cv.target(x, y, bw, h, run, o.key || label);
    return bw;
}

function segRail(cv, x, y, w, h, frac, color, segments, redline) {
    const n = segments || 16, gap = 3, step = w / n;
    const f = Number.isFinite(frac) ? Math.max(0, Math.min(1, frac)) : 0;
    const sl = Math.round(h * 0.28);
    for (let i = 0; i < n; i++) {
        const sx = x + i * step, sw = Math.max(2, step - gap);
        cv.quad([[sx + sl, y], [sx + sw + sl, y], [sx + sw, y + h], [sx, y + h]], C.track);
        const fill = Math.max(0, Math.min(1, f * n - i)) * sw;
        if (fill > 0.3) {
            const c = redline && i >= n - 2 && f > 0.85 ? C.ruby : color;
            cv.quad([[sx + sl, y], [sx + fill + sl, y], [sx + fill, y + h], [sx, y + h]], c);
        }
    }
}

function arcGauge(cv, cx, cy, r, frac, color, thick) {
    const th = thick || 11;
    // canvas.js arc: degrees clockwise from 12 o'clock.
    // 230 deg (~7:40) clockwise by 260 deg -> 490 deg (130 deg, ~4:20): symmetric BMW dial arc.
    const start = 230, sweep = 260;
    if (!cv.arc) {
        segRail(cv, cx - r, cy + r * 0.4, r * 2, 8, frac, color, 14);
        return;
    }
    cv.arc(cx, cy, r - th, r, start, start + sweep, C.track, { round: true });
    if (Number.isFinite(frac) && frac > 0) {
        const f = Math.max(0, Math.min(1, frac));
        const end = start + sweep * f;
        cv.arc(cx, cy, r - th - 2, r + 2, start, end, withAlpha(color, 0.20), { round: true });
        cv.arc(cx, cy, r - th, r, start, end, color, { round: true });
        const rad = end * Math.PI / 180;
        const tx = cx + Math.sin(rad) * (r - th / 2);
        const ty = cy - Math.cos(rad) * (r - th / 2);
        if (cv.circle) {
            cv.circle(tx, ty, th * 0.62, withAlpha(color, 0.42));
            cv.circle(tx, ty, th * 0.32, C.white);
        }
    }
}

function fiberStrip(cv, extra) {
    const y = 517 + (extra || 0);
    if (cv.gradientRect) cv.gradientRect(0, y - 13, 1600, 13, [[0, withAlpha(C.ice, 0)], [1, withAlpha(C.ice, 0.16)]]);
    if (cv.rampRect) cv.rampRect(0, y, 1600, 3, 0, [C.deepBlue, C.ice, C.emerald]);
    else cv.fillRect(0, y, 1600, 3, C.ice);
}

// ALPINA Royal Blue radial instrument dial with crisp ticks, scale labels, active rim arc,
// glowing red needle and metallic hub cap. Uses canvas.js clockwise-from-12 angles.
function radialDial(cv, cx, cy, r, opts) {
    const o = opts || {};
    const start = o.start == null ? 225 : o.start;
    const sweep = o.sweep == null ? 270 : o.sweep;
    const min = o.min == null ? 0 : o.min;
    const max = o.max == null ? 100 : o.max;
    const frac = Number.isFinite(o.value) ? Math.max(0, Math.min(1, (o.value - min) / (max - min))) : null;
    const rimColor = o.rimColor || C.ice;
    const needleColor = o.needleColor || '#ff333b';
    const redFrom = o.redFrom == null ? null : o.redFrom;
    const hasCircle = !!cv.circle;
    const hasArc = !!cv.arc;
    const hasLine = !!cv.line;

    // Soft outer ambient halo + silky-smooth 14-step ALPINA Royal Blue radial face
    if (hasCircle) {
        cv.circle(cx, cy, r + 10, withAlpha(rimColor, 0.05));
        cv.circle(cx, cy, r + 2, '#344b69');
        cv.circle(cx, cy, r, '#040a16');
        const steps = 14;
        const hex2 = (v) => (v < 16 ? '0' : '') + v.toString(16);
        for (let s = 0; s < steps; s++) {
            const k = s / (steps - 1);
            const rr = r * (0.96 - k * 0.72);
            const cr = Math.round(4 + k * 14);
            const cg = Math.round(11 + k * 44);
            const cb = Math.round(28 + k * 104);
            cv.circle(cx, cy, rr, '#' + hex2(cr) + hex2(cg) + hex2(cb));
        }
    } else {
        cv.roundRect(cx - r, cy - r, r * 2, r * 2, r, '#071734');
        cv.strokeRoundRect(cx - r, cy - r, r * 2, r * 2, r, 2, '#2d415c');
    }

    // Active outer rim arc (blue for RPM, emerald for Oil)
    if (hasArc) {
        cv.arc(cx, cy, r - 6, r - 1, start, start + sweep, withAlpha('#6c88ab', 0.22), { round: true });
        if (frac !== null && frac > 0) {
            const end = start + sweep * frac;
            cv.arc(cx, cy, r - 9, r + 1, start, end, withAlpha(rimColor, 0.26), { round: true });
            cv.arc(cx, cy, r - 6, r - 1, start, end, rimColor, { round: true });
        }
    }

    // Major & minor ticks + numeric labels
    const majors = o.majors || 6;
    const minors = o.minors == null ? 1 : o.minors;
    const total = majors * (minors + 1);
    for (let i = 0; i <= total; i++) {
        const tf = i / total;
        const ang = (start + sweep * tf) * Math.PI / 180;
        const sa = Math.sin(ang), ca = -Math.cos(ang);
        const isMajor = i % (minors + 1) === 0;
        const isRed = redFrom !== null && (min + (max - min) * tf) >= redFrom;
        const rIn = r - (isMajor ? 22 : 14);
        const rOut = r - 6;
        const col = isRed ? '#ff4a55' : (isMajor ? '#dce9f8' : withAlpha('#9bb4d1', 0.50));
        if (hasLine) {
            cv.line(cx + sa * rIn, cy + ca * rIn, cx + sa * rOut, cy + ca * rOut, isMajor ? 2.4 : 1.2, col);
        }
        if (isMajor && o.labels) {
            const label = o.labels[Math.round(i / (minors + 1))];
            if (label !== undefined && label !== '') {
                const lr = r - 40;
                cv.text(String(label), cx + sa * lr, cy + ca * lr + 7, 19, isRed ? '#ff646e' : '#c6d6ea', {
                    align: 'center', font: 'label', literal: true
                });
            }
        }
    }

    // Needle (glowing red spear) when live value is available
    if (frac !== null && hasLine) {
        const nAng = (start + sweep * frac) * Math.PI / 180;
        const sa = Math.sin(nAng), ca = -Math.cos(nAng);
        const nx1 = cx + sa * (r - 12), ny1 = cy + ca * (r - 12);
        const nx0 = cx - sa * 14, ny0 = cy - ca * 14;
        cv.line(nx0, ny0, nx1, ny1, 8, withAlpha(needleColor, 0.24));
        cv.line(nx0, ny0, nx1, ny1, 4.2, needleColor);
        cv.line(cx, cy, nx1, ny1, 1.5, '#ffc2c5');
    }

    // Inner dial eyebrow drawn cleanly AFTER the needle so text is always sharp
    if (o.subtitle) {
        cv.text(o.subtitle, cx, cy - 42, 13, '#b8cee8', {
            align: 'center', font: 'bold', spacing: 0.8, literal: true
        });
    }

    // Metallic hub cap
    if (hasCircle) {
        cv.circle(cx, cy, 13, '#0e1726');
        cv.circle(cx, cy, 11, '#b8cae0');
        cv.circle(cx, cy, 8, '#0b121f');
        cv.circle(cx, cy, 5, needleColor);
    }

    // Big tabular readout & unit & status caption
    if (o.valueText) {
        cv.text(o.valueText, cx, cy + 72, o.valueSize || 46, o.valueColor || C.white, {
            align: 'center', font: 'num', literal: true
        });
    }
    if (o.unit) {
        cv.text(o.unit, cx, cy + 96, 13, C.dim, { align: 'center', font: 'bold', spacing: 0.8, literal: true });
    }
    if (o.status) {
        cv.text(o.status, cx, cy + 128, 13, o.statusColor || C.emerald, {
            align: 'center', font: 'bold', spacing: 0.6, literal: true
        });
    }
}

// Soft obsidian ambient glow (layered translucent circles — zero shader needed on mgu-renderd).
function glow(cv, cx, cy, r, color, peakAlpha) {
    if (!cv.circle) return;
    const a = peakAlpha == null ? 0.14 : peakAlpha;
    cv.circle(cx, cy, r, withAlpha(color, a * 0.25));
    cv.circle(cx, cy, r * 0.72, withAlpha(color, a * 0.45));
    cv.circle(cx, cy, r * 0.46, withAlpha(color, a * 0.72));
}

module.exports = { C, blade, hairline, vline, surface, header, btn, segRail, arcGauge, fiberStrip, radialDial, glow };
