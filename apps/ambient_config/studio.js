'use strict';
// BMW Munich Cockpit Concept v2.0 — display-only layout & theme helpers for G32 Light.
// Nothing in this module commands a lamp directly; all actions go through caller callbacks.
const { withAlpha: alpha } = require('./kit/canvas');
const fonts = require('./kit/fonts');
const Assets = require('./cockpit-assets');
const Scenes = require('./scenes');
// Both Canvas and Recorder resolve the same app-local fonts module (kept intact for test_ambient_art).
require('./cabin-art')(fonts);

const art = { font: 'g32cabin', literal: true };
const middle = { align: 'center', literal: true };
const right = { align: 'right', literal: true };
const regular = { literal: true };
const bold = { font: 'bold', literal: true };

const ink = '#02040a';
const ice = '#4ea8ff';
const champagne = '#dec08a';
const emerald = '#00d494';
const white = '#f5f9ff';
const dim = '#8ea3bd';
const seam = alpha('#8bd4ff', 0.14);

function hexOf(rgb) {
    if (typeof rgb === 'string') return rgb;
    return '#' + rgb.map(n => ('0' + Math.max(0, Math.min(255, n | 0)).toString(16)).slice(-2)).join('');
}

function theme(base, cabinNight) {
    return Object.assign({}, base, {
        cabinNight: !!cabinNight,
        bg: '#02040a',
        text: white,
        dim: dim,
        warn: '#ffad5c',
        crit: '#ff4558',
        sel: ice,
    });
}

// Angled -12 deg BMW crystal blade (left or right accent).
function blade(cv, x, y, h, color, w) {
    const c = color || ice, bw = w || 4, dx = Math.round(h * 0.20);
    cv.quad([[x + dx - 3, y], [x + dx + bw + 3, y], [x + bw + 3, y + h], [x - 3, y + h]], alpha(c, 0.22));
    cv.quad([[x + dx, y], [x + dx + bw, y], [x + bw, y + h], [x, y + h]], c);
    cv.line(x + dx, y, x, y + h, 1, alpha('#ffffff', 0.50));
}

// Luminous 3D glowing color orb (refined glass sphere for Cockpit v2.0).
function orb(cv, cx, cy, r, color, active) {
    const c = hexOf(color || ice);
    if (active) {
        cv.circle(cx, cy, r * 1.85, alpha(c, 0.12));
        cv.circle(cx, cy, r * 1.40, alpha(c, 0.24));
    } else {
        cv.circle(cx, cy, r * 1.38, alpha(c, 0.10));
    }
    cv.circle(cx, cy, r, c);
    cv.circle(cx - r * 0.24, cy - r * 0.24, r * 0.50, alpha('#ffffff', 0.20));
    cv.circle(cx - r * 0.30, cy - r * 0.30, r * 0.20, alpha('#ffffff', 0.45));
    cv.arc(cx, cy, r - 1, r + 0.5, 0, 360, alpha('#ffffff', active ? 0.65 : 0.24));
}

function profileTitle(look, on) {
    if (!on) return 'Штатный BMW';
    const fx = { breathing: 'Дыхание', rainbow: 'Радуга', fade: 'Переливание', wave: 'Цветная волна' };
    if (look && look.kind && fx[look.kind]) return fx[look.kind];
    const rgb = look && look.upper && look.upper.rgb ? look.upper.rgb : [32, 120, 255];
    const presets = [
        ['ALPINA Синий', [32, 120, 255]],
        ['Изумруд', [0, 212, 148]],
        ['Шампань', [222, 192, 138]],
        ['Янтарь', [255, 157, 46]],
        ['Рубин', [255, 48, 68]],
        ['Лунный лёд', [232, 244, 255]],
        ['Белый', [255, 255, 255]],
        ['Сапфир', [0, 122, 255]],
        ['Фиолет', [145, 70, 255]],
        ['Бирюза', [0, 210, 230]]
    ];
    let best = 'Свой свет', bestDist = 110;
    for (let i = 0; i < presets.length; i++) {
        const p = presets[i][1];
        const d = Math.abs(rgb[0] - p[0]) + Math.abs(rgb[1] - p[1]) + Math.abs(rgb[2] - p[2]);
        if (d < bestDist) { bestDist = d; best = presets[i][0]; }
    }
    return best;
}

// Weightless BMW Munich Cockpit v2.0 top navigation bar (4 driving-first tabs + Service button).
function nav(cv, t, tabs, sel, onService, version) {
    if (cv.chrome) {
        cv.chrome.tabs = { tabs: tabs || [], sel, badges: [] };
        if (onService && sel > 0) {
            const targets = cv.targets || [];
            const inSection = targets.some(q => q.key.indexOf('sub-') === 0 || q.key === 'front-enable');
            const x = sel === 3 ? 1164 : 516;
            if (inSection) rotary(cv, 'nav-service', x, 50, 124, 40, 'Сервис', onService, false, ice);
        }
        return;
    }
    const S = t.sel || ice;
    cv.fillRect(0, 0, 1600, 48, '#02040a');
    cv.line(0, 47, 1600, 47, 1, alpha('#8bd4ff', 0.09));
    cv.tabRects = [];
    let x = 36;
    const labels = (tabs || []).map(s => String(s).toUpperCase());
    labels.forEach((lbl, i) => {
        const tw = Math.max(114, Math.round(cv.textWidth(lbl, 18, regular)) + 44);
        const on = i === sel;
        cv.tabRects.push({ i, x, y: 0, w: tw, h: 48 });
        if (on) {
            cv.gradientRect(x + 4, 8, tw - 8, 36, [[0, alpha(S, 0)], [1, alpha(S, 0.18)]]);
            cv.roundRect(x + 12, 41, tw - 24, 5, 2, alpha(S, 0.35));
            cv.rampRect(x + 14, 42, tw - 28, 2.5, 1, [S, emerald]);
        }
        cv.text(lbl, x + tw / 2, 30, 18, on ? white : '#6c8099', middle);
        x += tw + 8;
    });
    if (onService) {
        const sx = 1282, sw = 112;
        cv.card(sx, 8, sw, 32, 4, [[0, '#0c1626'], [1, '#060c16']]);
        cv.line(sx, 39, sx + sw, 39, 1, alpha('#8bd4ff', 0.22));
        cv.text('СЕРВИС', sx + sw / 2, 29, 14, '#c4d4e8', middle);
        if (cv.own) cv.target(sx, 4, sw, 40, onService, 'nav-service', 4);
    }
    cv.text('G32 LIGHT', 1492, 30, 16, champagne, right);
    cv.text(String(version || ''), 1558, 30, 16, '#6c8099', right);
}

// Clean segmented sub-section pill bar inside the canvas (visible in both full-screen GPU & standard modes).
function subPills(cv, x, y, w, items, activeId, accent) {
    const c = accent || ice;
    const n = items.length;
    const gap = 8;
    const pw = Math.floor((w - gap * (n - 1)) / n);
    for (let i = 0; i < n; i++) {
        const it = items[i];
        const px = x + i * (pw + gap);
        const on = it.id === activeId;
        if (on) {
            cv.card(px, y, pw, 34, 4, [[0, alpha(c, 0.26)], [1, alpha(c, 0.08)]]);
            cv.line(px, y + 32, px + pw, y + 32, 2.5, c);
        } else {
            cv.card(px, y, pw, 34, 4, [[0, '#0a1322'], [1, '#050a12']]);
            cv.line(px, y + 33, px + pw, y + 33, 1, alpha('#8bd4ff', 0.16));
        }
        cv.text(String(it.label).toUpperCase(), px + pw / 2, y + 22, 15, on ? white : '#8ea3bd', on ? { font: 'bold', align: 'center', literal: true } : middle);
        if (cv.own && it.fn) cv.target(px, y, pw, 34, it.fn, 'sub-' + it.id, 4);
    }
}

// Obsidian cockpit stage + optional ambient bottom fiber strip.
function backdrop(cv, opts) {
    const o = opts || {};
    const accent = o.accent || ice;
    const fiber = o.fiber || ['#0c40a8', accent, emerald];
    cv.fillRect(0, 46, 1600, 474, '#02040a');
    if (fonts.has('g32cabin') && o.heroGlow) {
        const gx = o.glowX == null ? 800 : o.glowX;
        const gy = o.glowY == null ? 255 : o.glowY;
        cv.text('G', gx, gy, o.glowSize || 760, alpha(o.heroGlow, o.glowAlpha || 0.12), art);
    }
    if (o.split && o.split > 0) {
        cv.gradientRect(o.split, 64, 1, 410, [
            [0, alpha('#8bd4ff', 0)],
            [0.18, alpha('#8bd4ff', 0.24)],
            [0.82, alpha('#8bd4ff', 0.18)],
            [1, alpha('#8bd4ff', 0)],
        ]);
    }
    cv.gradientRect(0, 504, 1600, 13, [[0, alpha(accent, 0)], [1, alpha(accent, 0.18)]]);
    cv.rampRect(0, 517, 1600, 3, 0, fiber);
}

function hairline(cv, x, y, w, toRight) {
    cv.gradientRect(x, y, w, 1, toRight
        ? [[0, alpha('#8bd4ff', 0)], [1, alpha('#8bd4ff', 0.26)]]
        : [[0, alpha('#8bd4ff', 0.26)], [1, alpha('#8bd4ff', 0)]]);
}

function brand(cv, rightLabel, rightColor, split, bladeColor) {
    blade(cv, 26, 62, 24, bladeColor || ice, 4);
    cv.text('G32', 42, 84, 27, white, bold);
    cv.text('LIGHT', 108, 84, 24, '#7d96b6', regular);
    if (rightLabel) {
        cv.text(rightLabel, (split || 788), 83, 21, rightColor || dim, right);
    }
}

function togglePill(cv, x, y, on, accent) {
    const c = accent || emerald;
    cv.roundRect(x, y - 16, 72, 32, 16, on ? alpha(c, 0.26) : '#0b1220');
    cv.strokeRoundRect(x, y - 16, 72, 32, 16, 1.5, on ? c : '#273a54');
    if (on) cv.circle(x + 54, y, 16, alpha(c, 0.26));
    cv.circle(x + (on ? 54 : 18), y, 11.5, on ? white : '#7d93ad');
}

function noticeRibbon(cv, x, y, w, h, textStr, color) {
    const c = color || dim;
    cv.card(x, y, w, h, 4, [[0, alpha('#070d18', 0.92)], [1, alpha('#030710', 0.88)]]);
    cv.line(x + 4, y, x + w - 4, y, 1, alpha(c, 0.34));
    blade(cv, x + 8, y + 8, h - 16, c, 3);
    cv.text(textStr, x + w / 2 + 4, y + Math.round(h * 0.66), 19, c, middle);
}

// Borderless BMW Munich Cockpit v2.0 rotary action button (flat obsidian + glowing bottom blade).
function rotary(cv, id, x, y, w, h, label, fn, active, accent) {
    const c = accent || ice;
    if (active) {
        cv.card(x, y, w, h, 2, [[0, alpha(c, 0.22)], [1, alpha(c, 0.06)]]);
        cv.roundRect(x + 6, y + h - 4, w - 12, 6, 2, alpha(c, 0.28));
        cv.line(x, y + h - 2, x + w, y + h - 2, 2.5, c);
    } else {
        cv.card(x, y, w, h, 2, [[0, '#0b1322'], [1, '#060b14']]);
        cv.line(x, y + h - 1, x + w, y + h - 1, 1, alpha('#8bd4ff', 0.20));
    }
    const sz = Math.max(15, Math.min(20, Math.round(h * 0.36)));
    const title = String(label).toUpperCase();
    const size = Math.min(sz, Math.floor(sz * (w - 12) / Math.max(1, cv.textWidth(title, sz, middle))));
    cv.text(title, x + w / 2, y + h / 2 + size * 0.35, size, fn ? (active ? white : '#c4d4e8') : '#596a80', middle);
    if (cv.own && fn) cv.target(x, y, w, h, fn, id, 4);
}

function panel(cv, t, x, y, w, h, title) {
    cv.card(x, y, w, h, 4, [[0, '#091222'], [1, '#040811']]);
    cv.line(x, y, x + w, y, 1, alpha('#8bd4ff', 0.22));
    blade(cv, x + 14, y + 14, 24, t.sel, 4);
    if (title) cv.text(String(title), x + 32, y + 34, 24, t.text, { font: 'bold' });
    return { x, y, w, h };
}

function keys(cv, accent) {
    const c = accent || ice;
    const target = (key, x, y, w, h, fn) => { if (cv.own && fn) cv.target(x, y, w, h, fn, key, 4); };
    const keycap = (id, x, y, w, h, fn, active) => {
        if (active) {
            cv.card(x, y, w, h, 3, [[0, alpha(c, 0.24)], [1, alpha(c, 0.06)]]);
            cv.line(x, y + h - 2, x + w, y + h - 2, 2.5, c);
            cv.line(x + 2, y, x + w - 2, y, 1, alpha(c, 0.32));
        } else {
            cv.card(x, y, w, h, 3, [[0, '#0b1322'], [1, '#060b14']]);
            cv.line(x, y + h - 1, x + w, y + h - 1, 1, alpha('#8bd4ff', 0.18));
        }
        target(id, x, y, w, h, fn);
    };
    return { target, keycap };
}

// Keep legacy cabin() & touring() intact for fallback and test_ambient_art compatibility.
function glow(cv, line, rgb, w) {
    [[19, .06], [11, .13], [6, .26], [w, 1]].forEach(([size, opacity]) =>
        cv.polyline(line, size, alpha(rgb, opacity)));
    cv.polyline(line, 1, alpha('#ffffff', .46));
}

function cabin(cv, v) {
    const cx = 350;
    const colour = c => c.rgb.map(n => Math.round(n * (.22 + .78 * c.bright / 100)));
    const upper = colour(v.look.upper), lower = colour(v.look.lower);
    const decor = v.decorLower ? lower : upper;
    const half = [[0,62],[44,65],[76,75],[90,93],[97,128],[99,173],[103,209],
        [103,392],[96,446],[84,473],[65,486],[36,492],[0,494]];
    const map = (side, pts) => pts.map(([x, y]) => [cx + side*x, y]);
    const shell = map(1,half).concat(map(-1,half.slice(1,-1).reverse()));
    cv.fill(shell, '#152639');
    cv.polyline(shell.concat([shell[0]]), 2, '#617990');
    cv.roundRect(cx-88,153,176,278,43,ink);
    for (const sign of [-1,1]) {
        const points = a => map(sign,a);
        const line = (a,w,c) => cv.polyline(points(a),w,c);
        const fill = (a,c) => cv.fill(points(a),c);
        const flash = v.flash === sign;
        fill([[0,72],[62,84],[86,122],[85,149],[0,131]], '#1a3046');
        line([[47,89],[59,106],[72,135]], 2, '#354b60');
        line([[8,80],[28,80],[29,72]], 3, '#07101a');
        line([[39,81],[63,85],[77,97]], 4, '#a7c7df');
        fill([[0,137],[57,142],[86,154],[76,188],[0,182]], '#060d17');
        line([[0,136],[56,141],[85,153],[92,174]], 2, '#48677e');
        fill([[54,145],[70,149],[41,179],[18,177]], '#142232');
        fill([[97,185],[118,193],[123,202],[98,200]], '#2e465d');
        line([[98,185],[117,192],[121,197]], 2, '#67849c');
        line([[93,190],[96,273],[96,376],[89,418]], 3, '#395169');
        line([[0,459],[62,450],[78,426]], 2, '#506a83');
        fill([[0,416],[75,417],[59,445],[0,452]], '#070f19');
        line([[34,476],[67,470],[80,458]], 3, '#bc4e63');
        const x = cx + sign*42;
        for (const y of [232,340]) {
            cv.roundRect(x-30,y-22,60,37,11,alpha(lower,.14));
            glow(cv,[[x-20,y-16],[x+20,y-16]],lower,2);
            cv.card(x-28,y,56,66,13,[[0,'#2d4258'],[1,'#111f31']]);
            cv.strokeRoundRect(x-28,y,56,66,13,1,'#536880');
            cv.roundRect(x-18,y+4,36,37,7,'#162638');
            for (let i=0;i<4;i++) cv.line(x-13,y+11+i*7,x+13,y+11+i*7,1,'#33485c');
            cv.roundRect(x-21,y+44,42,19,6,'#354b62');
            cv.roundRect(x-16,y+46,32,14,5,'#1b2b40');
            line([[74,y+8],[74,y+38]], 3, lower);
        }
        glow(cv,points([[0,191],[54,191],[78,198]]),decor,3);
        for (const rear of [false,true]) {
            const active = flash && (!rear || !v.front);
            const strip = rear ? [[85,314],[85,377],[80,395]] : [[81,203],[85,227],[85,294]];
            if(!(v.dark===sign && (!rear || !v.front))) glow(cv,points(strip),active ? v.rgb : upper,active ? 6 : 3);
        }
    }
    const wheel = cx + (v.rhd ? 42 : -42);
    cv.circle(wheel,206,17,'#0a1422');
    cv.arc(wheel,206,14,17,0,360,'#a2b7c9');
    cv.polyline([[wheel-14,203],[wheel,207],[wheel+14,203]],3,'#7790a9');
    cv.line(wheel,205,wheel,220,3,'#7790a9');
    cv.circle(wheel,206,6,'#394e65');
    cv.roundRect(cx-11,207,22,101,6,'#293e54');
    cv.roundRect(cx-8,211,16,50,5,ink);
    cv.circle(cx,246,6,'#7f98ae');
    cv.roundRect(cx-8,267,16,36,5,'#142234');
}

function touring(cv, v) {
    const x=5, y=54;
    cv.text('C',x,y,380,'#e1e9fa',art);
    cv.text('R',x,y,380,'#ff0a14',art);
    if(!v.look)return;
    const {upper,lower}=v.look;
    const zone=(id,a,b,w,h,part)=>{
        if(cv.own && v.pick && !v.fallback) cv.target(x+a,y+b,w,h,()=>v.pick(part),'map-'+id,4);
    };
    const pool=(a,b,d,c,k)=>cv.text('G',x+a,y+b,d*380/128,alpha(c.rgb,k*c.bright/100),art);
    const strip=(points,c,active)=>{
        const pts=points.map(([a,b])=>[a+x,b+y]);
        const level=c.bright/100;
        for(const [w,k] of [[34,.08],[18,.19],[9,.4],[active?6:3.5,1]]) {
            cv.polyline(pts,w,alpha(c.rgb,Math.pow(level,.65)*k));
        }
        cv.polyline(pts,1.3,alpha('#ffffff',.72*level));
    };
    const doors=[
        [1,'fr',false,[[286,71],[334,67],[404,57]],[284,34,139,56]],
        [1,'rr',true, [[484,67],[530,65],[589,58]],[463,34,146,56]],
        [-1,'fl',false,[[272,263],[328,266],[403,265]],[264,252,146,53]],
        [-1,'rl',true, [[423,264],[514,262],[586,258]],[412,249,186,56]]
    ];
    for(const [side,id,rear,points,box] of doors){
        if(v.dark===side && (!rear || !v.front)) continue;
        const lit=v.flash===side && (!rear || !v.front);
        const c=lit?{rgb:v.rgb,bright:100}:v.lamp?v.lamp(id):upper;
        const [a,b]=points[1];
        pool(a,b,105,c,lit ? .65 : .26);
        for(const shift of [-34,34]) pool(a+shift,b+side*7,92,c,lit ? .54 : .26);
        strip(points,c,lit);
        zone(id,...box,'upper');
    }
    const decor=v.decorLower?'lower':'upper';
    strip([[275,75],[279,120],[287,131],[291,157]],v.lamp?v.lamp('dash'):v.look[decor]);
    zone('dash',223,72,61,107,decor);
    for(const [id,a,b,l,top,w,h] of [
        ['fr',305,143,291,90,75,90],['rr',483,144,447,90,84,90],
        ['fl',306,238,262,189,78,63],['rl',489,224,447,186,84,63]
    ]){
        const floor=v.lamp?v.lamp('floor-'+id):lower;
        pool(a,b,128,floor,.48);
        for(const off of [-14,12]) pool(a,b+off,88,floor,.54);
        zone('floor-'+id,l,top,w,h,'lower');
    }
}

// Home brightness slider coordinates (upper zone on right deck, used by main.js drag handler).
const start = 980, end = 1412;
function sliderAt(x, y) {
    if (x < start - 16 || x > end + 16) return null;
    if (Math.abs(y - 146) <= 22) return 'upper';
    if (Math.abs(y - 196) <= 22) return 'lower';
    return null;
}
function sliderValue(x) {
    return Math.max(5, Math.min(100, Math.round(5 + 95 * (x - start) / (end - start))));
}

// Place preview colours using the same front/rear positions as the LIN map.
const locations = {
    fl: ['Driver front door', .24], rl: ['Driver rear door', .54],
    fr: ['Passenger front door', .24], rr: ['Passenger rear door', .54],
    'floor-fl': ['Footwell driver front', .215], 'floor-rl': ['Footwell driver rear', .54],
    'floor-fr': ['Footwell passenger front', .215], 'floor-rr': ['Footwell passenger rear', .54],
    dash: ['Dash', .15]
};

function lamps(scene, lights, ms, decorLower) {
    return id => {
        const [prefix, y] = locations[id];
        const part = ((id === 'dash' && decorLower) || id.indexOf('floor-') === 0) ? 'lower' : 'upper';
        const found = (lights || []).find(l => l.name && l.name.indexOf(prefix) === 0 &&
            (id === 'dash' || id.indexOf('floor-') === 0 || / (line|top)$/.test(l.name)));
        return Scenes.lightAt(scene, { part, y, bus: found && found.bus }, ms);
    };
}

// The photo set is listed in the local release notes. The coordinates refer
// to the 1680 x 936 unlit G32 plate, so other screen sizes keep the same seams.
// A third value is the visible depth of the reflected light in source pixels.
const trim = {
    driver: [[405,484],[416,472],[431,455],[445,439]],
    centre: [[586,336],[608,325],[638,309],[660,297],[678,287]],
    dash: [[678,287],[700,273],[722,257],[744,240],[768,222],[791,204]],
    glove: [[719,318,6],[725,313,13],[738,301,21],[754,286,23],[773,268,18],
        [790,251,13],[803,238,9],[810,230,2]],
    front: [[802,194],[823,198],[851,204],[879,210],[909,218],[937,225],[962,233],[982,239],[995,244]],
    // The light exits below the silver lip. Avoid the diagonal by the handle.
    frontBase: [[814,228,2],[821,231,9],[844,236,10],[880,242,14],[911,247,16],
        [951,253,16],[983,258,12],[1001,261,8],[1009,262,1]],
    rear: [[1128,284],[1146,287.5],[1179,294],[1213,301.5],[1247,310],
        [1280,319],[1313,329],[1339,339],[1355,345]],
    rearBase: [[1143,319,2],[1154,323,14],[1180,329,21],[1225,338,22],
        [1260,345,20],[1310,355,15],[1350,363,10],[1372,367,1]],
    frontBin: [[778,293,2],[797,292,15],[826,299,23],[860,309,20],[899,322,11],[917,328,1]],
    rearBin: [[1094,390,1],[1106,388,19],[1134,396,24],[1170,406,23],[1207,417,15],[1227,424,1]]
};

function cabinHero(cv, x, y, w, h, opts) {
    Assets.draw(cv, 'cabin', x, y, w, h);
    const o = opts || {}, sx = w / 1680, sy = h / 936, scale = w / 700;
    // Shade the upholstery before drawing the guides, bins and footwells.
    if (o.night) cv.fillRect(x, y, w, h, [2, 4, 12, 176]);
    // Fade the plate into the cockpit background outside the bodywork.
    const soft = alpha(ink,0);
    cv.gradientRect(x,y,w,16*scale,[[0,ink],[1,soft]]);
    cv.gradientRect(x,y+h-10*scale,w,10*scale,[[0,soft],[1,ink]]);
    for (let i=0;i<6;i++) {
        const c = alpha(ink,(6-i)/6);
        cv.fillRect(x+3*i*scale,y,3*scale,h,c);
        cv.fillRect(x+w-3*(i+1)*scale,y,3*scale,h,c);
    }
    const up = o.upper || {rgb:[32,120,255],bright:85}, lo = o.lower || up;
    const lights = o.lights || [], ms = o.ms || 0;
    const at = o.scene && lamps(o.scene, lights, ms, o.decorLower);
    // The local G32 has BDC_G11. Its bottom strips are lower-zone lights.
    // Other cars may instead report "decor" and use the decorWith preference.
    const byHeight = !lights.some(l => / (line|decor)( |$)/i.test(l.name || '')) ||
        lights.some(l => / door (top|bottom)$/.test(l.name || ''));
    const sample = (name, part, depth) => {
        if (!o.scene) return part === 'upper' ? up : lo;
        const actual = lights.find(l => l.name === name);
        return Scenes.lightAt(o.scene, actual || {part, y:depth}, ms);
    };
    const lowerTrim = byHeight || o.decorLower ? 'lower' : 'upper';
    const level = c => Math.min(1,Math.max(0,(c.bright == null ? 85 : c.bright) / 100));
    // The light guide is a fine arc above the wood. The wider lower light
    // falls on the leather only. Filled ribbons avoid dotted joins from
    // overlapping translucent line caps at the bends.
    function edge(pts,c) {
        const gain=level(c);
        if (!gain) return;
        const path=pts.map(q=>[x+sx*q[0],y+sy*q[1]]);
        for (const [width,opacity] of [[5,.055],[2.5,.15],[1.35,.72],[.85,.99]]) {
            cv.polyline(path,scale*width,alpha(c.rgb,gain*opacity));
        }
        cv.polyline(path,.42*scale,alpha(white,gain*.32));
    }
    function spill(pts,c,dx,bin) {
        const gain=level(c);
        if (!gain) return;
        const seam=pts.map(q=>[x+sx*q[0],y+sy*q[1]]);
        // The source is hidden for a pocket, so both edges fade. The lower
        // trim is brightest right under the chrome and fades downwards.
        const count=bin ? 6 : 10;
        for (let j=count;j>0;j--) {
            const f=j/count;
            const k=bin ? .08 : .022+.32*Math.pow(1-f,2.4);
            const shape=bin ? seam.map((p,i)=>{
                const d=pts[i][2]*(1-f)*.51;
                return [p[0]+sx*dx*d,p[1]+sy*d];
            }) : seam.slice();
            for(let i=pts.length-1;i>=0;i--){
                const depth=(bin ? .51+.49*f : f)*pts[i][2];
                shape.push([seam[i][0]+sx*dx*depth,seam[i][1]+sy*depth]);
            }
            cv.fill(shape,alpha(c.rgb,k*gain),true);
        }
        if(!bin) {
            cv.polyline(seam,2*scale,alpha(c.rgb,.23*gain));
            cv.polyline(seam,.95*scale,alpha(c.rgb,.82*gain));
        }
    }
    const pool = (ax,ay,r,c,k) => {
        if (!level(c) || !fonts.has('g32cabin')) return;
        cv.text('G',x+ax*sx,y+ay*sy,r*scale,alpha(c.rgb,k*level(c)),art);
    };
    const dashLamp = (zone,bottom) => sample('Dash '+(byHeight ? (bottom?'bottom':'top') :
        (bottom?'decor':'line'))+' '+zone,bottom ? lowerTrim : 'upper',.15);
    edge(trim.driver,dashLamp('driver',false));
    edge(trim.centre,dashLamp('centre',false));
    edge(trim.dash,dashLamp('passenger',false));
    spill(trim.glove,dashLamp('passenger',true),.26,false);
    const floor = id => at ? at(id) : lo;
    const hazards = o.flashSide==='both' || o.darkSide==='both';
    const door = (sign,rear) => {
        const id = (rear?'r':'f')+(sign===1?'r':'l');
        const eligible = !rear || !o.frontOnly;
        const lit = eligible && o.flashRgb && (o.flashSide===sign || o.flashSide==='both');
        const dark = eligible && (o.darkSide===sign || o.darkSide==='both');
        const normal = at ? at(id) : up;
        const line = lit ? {rgb:o.flashRgb,bright:100} : dark ? {rgb:normal.rgb,bright:0} : normal;
        if (sign===-1) {
            // No near-side door panel in this cutaway. Reflect only the signal.
            if (lit && !hazards) pool(rear?836:467,rear?779:601,134,line,.67);
            return;
        }
        const prefix = locations[id][0], depth = locations[id][1];
        const under = o.warningBoth && byHeight && (lit || dark) ? line :
            sample(prefix+(byHeight?' bottom':' decor'),lowerTrim,depth);
        const pocket = sample(prefix+' pocket','lower',depth+.08);
        edge(rear?trim.rear:trim.front,line);
        spill(rear?trim.rearBase:trim.frontBase,under,-.12,false);
        spill(rear?trim.rearBin:trim.frontBin,pocket,.12,true);
        if (lit && o.warningBoth) pool(rear?1258:908,rear?321:222,99,line,.28);
    };
    door(1,false); door(1,true); door(-1,false); door(-1,true);
    // Broad, overlapping falloff follows the floor from the foot of the
    // console to the sill. The seat cushions should stay neutral.
    const carpet = (id, patches) => {
        const c = floor('floor-'+id);
        for (const [ax,ay,r,k] of patches) pool(ax,ay,r,c,k);
    };
    carpet('fl',[[485,568,247,.22],[541,538,216,.20],[515,609,187,.16]]);
    carpet('fr',[[735,344,158,.18],[778,375,182,.24]]);
    carpet('rl',[[843,750,223,.22],[909,669,205,.20],[823,800,171,.13]]);
    carpet('rr',[[1027,532,195,.24],[1069,473,171,.20]]);
    // The cutaway hides the near-side door cards. Show the four commanded
    // positions separately instead of colouring the driver's footwells.
    if(hazards){
        const colour=o.flashSide==='both' && o.flashRgb ? alpha(o.flashRgb,1) : '#344251';
        for(let i=0;i<2;i++){
            const cx=x+(66+114*i)*scale, cy=y+h-37*scale;
            cv.text(i?'ЗАДНИЕ':'ПЕРЕДНИЕ',cx,cy,14*scale,dim,middle);
            for(const dx of [-45,4]){
                cv.roundRect(cx+dx*scale,cy+9*scale,41*scale,4*scale,2*scale,colour);
            }
        }
    }
}

// Tab 1: САЛОН — Driving-first 1-tap Cockpit (3D Luxury Cabin + Upper/Lower Brightness + 6 1-Tap Favorites).
function fitLabel(cv, text, x, y, width, maxSize, colour, options) {
    const title = String(text || '');
    const size = Math.min(maxSize, Math.floor(maxSize * width / Math.max(1, cv.textWidth(title, maxSize, options))));
    cv.text(title, x, y, size, colour, options);
}

function dashboard(cv, t, v) {
    const model = v.modeStock ? null : v.modelLook || v.look;
    const up = v.look.upper, lo = v.look.lower;
    const upHex = hexOf(up.rgb), loHex = hexOf(lo.rgb);
    backdrop(cv, { accent: t.sel, heroGlow: upHex, glowX: 372, glowY: 255, glowSize: 760, glowAlpha: 0.14, fiber: ['#0c40a8', upHex, emerald] });

    // LEFT HERO: 3D Glacier Silver + Luxury Line Ivory White Cabin (tap to open Style)
    cabinHero(cv, 22, 56, 700, 384, {
        night: t.cabinNight,
        upper: model ? model.upper : { rgb: [0,0,0], bright: 0 },
        lower: model ? model.lower : { rgb: [0,0,0], bright: 0 },
        scene: model, lights: v.lights, ms: v.ms,
        decorLower: v.decorLower,
        flashSide: v.flash || 0, darkSide: v.flash ? 0 : v.side,
        flashRgb: v.rgb,
        frontOnly: v.front
    });
    if (cv.own) cv.target(40, 76, 660, 344, () => v.pick('all'), 'home-cabin', 6);

    // Bottom left quick controls under 3D cabin
    rotary(cv, 'home-original', 36, 446, 222, 48, v.on ? 'Штатный BMW' : 'Включить мой свет', v.toggleLook, v.on, v.on ? emerald : t.sel);
    rotary(cv, 'home-glow', 270, 446, 232, 48, v.enabled ? 'Поворотники · ВКЛ' : 'Поворотники · ВЫКЛ', v.toggle, v.enabled, '#ff9d2e');
    rotary(cv, 'home-service', 514, 446, 186, 48, 'Сервис', v.service, false, dim);

    // RIGHT CONTROL DECK (x: 756..1560)
    const rx = 756, rw = 804;
    blade(cv, rx, 62, 40, v.on ? upHex : ice, 4);
    cv.text(profileTitle(model, !v.modeStock && (v.modelLook || v.on)), rx + 20, 88, 28, white, bold);
    fitLabel(cv, v.status, rx + 20, 108, rw - 20, 15, v.warn ? t.warn : dim, regular);
    const source = v.modeStock ? 'ШТАТНЫЙ BMW' : v.modelLook ? 'ПРОФИЛЬ РЕЖИМА' : v.on ? 'СВОЙ СВЕТ' : 'ШТАТНЫЙ BMW';
    cv.text(source, rx + rw, 86, 16, v.on || v.modelLook ? emerald : ice, right);

    // Two wide interactive brightness rows (Upper & Lower)
    const rows = [
        { zone: 'upper', label: 'ВЕРХ', c: up, hex: upHex, y: 146 },
        { zone: 'lower', label: 'НИЗ',  c: lo, hex: loHex, y: 196 }
    ];
    for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        orb(cv, rx + 20, row.y, 13, row.c.rgb, true);
        if (cv.own) cv.target(rx, row.y - 20, 150, 40, () => v.pick(row.zone), 'home-' + row.zone, 4);
        cv.text(row.label, rx + 46, row.y + 6, 16, white, bold);
        rotary(cv, 'home-' + row.zone + '-minus', rx + 162, row.y - 19, 44, 38, '-', () => v.adjust(row.zone, -10), false, row.hex);
        const knob = start + (end - start) * (row.c.bright - 5) / 95;
        cv.roundRect(start, row.y - 3, end - start, 6, 3, '#162336');
        if (knob > start) {
            cv.roundRect(start, row.y - 5, knob - start, 10, 5, alpha(row.hex, 0.24));
            cv.roundRect(start, row.y - 3, knob - start, 6, 3, row.hex);
        }
        cv.circle(knob, row.y, 12, alpha(row.hex, 0.30));
        cv.circle(knob, row.y, 7, white);
        rotary(cv, 'home-' + row.zone + '-plus', end + 16, row.y - 19, 44, 38, '+', () => v.adjust(row.zone, 10), false, row.hex);
        cv.text(row.c.bright + '%', rx + rw, row.y + 7, 19, white, right);
    }

    hairline(cv, rx, 232, rw, false);

    // 2x3 1-TAP FAVORITES GRID (01-06)
    cv.text('ИЗБРАННОЕ  ·  1 КАСАНИЕ', rx, 260, 15, champagne, regular);
    rotary(cv, 'home-fav-manage', rx + rw - 408, 238, 178, 32, 'Управление', v.manage, false, champagne);
    rotary(cv, 'home-fav-save', rx + rw - 216, 238, 216, 32, '+ Сохранить текущий', v.saveCurrent ? () => v.saveCurrent() : null, false, champagne);

    const favs = v.favs || [];
    const sameRgb = (a, b) => a && b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
    const cw = 260, ch = 92, gx = 12, gy = 14;
    for (let i = 0; i < 6; i++) {
        const col = i % 3, row = Math.floor(i / 3);
        const fx = rx + col * (cw + gx), fy = 282 + row * (ch + gy);
        const item = favs[i];
        const active = !!(item && v.on && !v.modeStock && !v.modelLook && item.kind === v.look.kind &&
            item.upper && item.lower && item.upper.bright === up.bright && item.lower.bright === lo.bright &&
            (item.speed || 2) === (v.look.speed || 2) && sameRgb(item.upper.rgb, up.rgb) && sameRgb(item.lower.rgb, lo.rgb));
        if (item) {
            const ic = hexOf(item.upper.rgb);
            if (active) {
                cv.card(fx, fy, cw, ch, 5, [[0, alpha(ic, 0.26)], [1, alpha(ic, 0.08)]]);
                cv.line(fx, fy + ch - 2, fx + cw, fy + ch - 2, 2.5, ic);
            } else {
                cv.card(fx, fy, cw, ch, 5, [[0, '#0b1424'], [1, '#050a12']]);
                cv.line(fx, fy + ch - 1, fx + cw, fy + ch - 1, 1, alpha('#8bd4ff', 0.18));
            }
            orb(cv, fx + 28, fy + 34, 12, item.upper.rgb, active);
            orb(cv, fx + 54, fy + 34, 9, item.lower.rgb, false);
            cv.text('0' + (i + 1), fx + cw - 14, fy + 30, 14, active ? white : '#627894', right);
            cv.text(profileTitle(item, true), fx + 18, fy + 74, 17, active ? white : '#d0dff0', active ? bold : regular);
            if (cv.own && v.applyFav) cv.target(fx, fy, cw, ch, () => v.applyFav(i), 'home-fav-' + i, 5);
        } else {
            cv.card(fx, fy, cw, ch, 5, [[0, '#070d18'], [1, '#04070e']]);
            cv.line(fx, fy + ch - 1, fx + cw, fy + ch - 1, 1, alpha('#8bd4ff', 0.10));
            cv.text('0' + (i + 1), fx + cw - 14, fy + 30, 14, '#3d5068', right);
            cv.text('+ Сохранить сюда', fx + cw / 2, fy + 56, 15, '#607692', middle);
            if (cv.own && v.saveCurrent) cv.target(fx, fy, cw, ch, () => v.saveCurrent(i), 'home-fav-empty-' + i, 5);
        }
    }
}

// Tab 3 -> Sub 'Ночь': Dedicated night & startup automation toggles.
function nightIcon(cv, id, x, y, colour) {
    if (id === 'night-dim') {
        cv.circle(x, y, 14, colour);
        cv.circle(x + 6, y - 5, 13, '#0a1322');
    } else if (id === 'day-off') {
        cv.arc(x, y, 6, 8, 0, 360, colour);
        for (let i = 0; i < 8; i++) {
            const dx = Math.cos(i * Math.PI / 4), dy = Math.sin(i * Math.PI / 4);
            cv.line(x + 12 * dx, y + 12 * dy, x + 17 * dx, y + 17 * dy, 2, colour);
        }
    } else if (id === 'keep-start') {
        cv.arc(x, y, 12, 15, 42, 318, colour);
        cv.line(x, y - 17, x, y, 3, colour);
    } else {
        cv.polyline([[x-12,y-13],[x-12,y+2],[x-4,y+7],[x+10,y+7],[x+14,y+13],[x-9,y+13],[x-16,y+7]], 2.5, colour);
        cv.line(x+3,y-14,x+7,y-7,2,colour);
        cv.line(x+11,y-15,x+15,y-8,2,colour);
    }
}

function nightView(cv, t, v) {
    const up = v.look.upper, lo = v.look.lower;
    backdrop(cv, { accent: ice, heroGlow: hexOf(up.rgb), glowX: 372, glowY: 255, glowSize: 760, glowAlpha: 0.12, fiber: ['#0c40a8', ice, emerald] });
    cabinHero(cv, 22, 56, 700, 390, { night: t.cabinNight, upper: up, lower: lo, decorLower: v.decorLower, lights: v.lights });

    const rx = 766, rw = 786;
    const cards = [
        { id: 'night-dim', title: 'Приглушать ночью (-50%)', sub: 'Снижать яркость ламп. Вид салона меняется автоматически', on: v.nightDim, fn: v.toggleNightDim },
        { id: 'day-off', title: 'Выключать подсветку днём', sub: 'Оставлять контуры салона только при сумерках и ночью', on: v.dayOff, fn: v.toggleDayOff },
        { id: 'keep-start', title: 'Восстановить свет при запуске', sub: 'Восстанавливать выбранный профиль автоматически после старта', on: v.keep, fn: v.toggleKeep },
        { id: 'foot-white', title: 'Белый свет в ногах при двери', sub: 'Передавать подсветку ног BMW при открытой двери', on: v.doorFoot, fn: v.toggleDoorFoot }
    ];
    for (let i = 0; i < cards.length; i++) {
        const c = cards[i], cy = 112 + i * 94;
        cv.card(rx, cy, rw, 80, 5, [[0, '#0a1322'], [1, '#050a12']]);
        cv.line(rx, cy + 79, rx + rw, cy + 79, 1, alpha('#8bd4ff', c.on ? 0.28 : 0.14));
        nightIcon(cv, c.id, rx + 40, cy + 40, c.on ? emerald : dim);
        fitLabel(cv, c.title, rx + 77, cy + 36, rw - 204, 21, white, bold);
        fitLabel(cv, c.sub, rx + 77, cy + 62, rw - 204, 16, dim, regular);
        togglePill(cv, rx + rw - 90, cy + 40, c.on, emerald);
        if (cv.own && c.fn) cv.target(rx, cy, rw, 80, c.fn, c.id, 5);
    }
}

// Tab 4 -> Locked placeholder when experimental exterior light shows are disabled in Service.
function frontLockedView(cv, t, v) {
    backdrop(cv, { accent: champagne, heroGlow: '#1c4e8a', glowX: 800, glowY: 255, glowSize: 780, glowAlpha: 0.14, fiber: ['#0c40a8', champagne, ice] });
    const mx = 360, my = 128, mw = 880, mh = 264;
    cv.card(mx, my, mw, mh, 8, [[0, '#0b1526'], [1, '#050a14']]);
    cv.strokeRoundRect(mx, my, mw, mh, 8, 1.5, alpha(champagne, 0.36));
    blade(cv, mx + 28, my + 28, 28, champagne, 4);
    cv.text('ШОУ ФАР И СТРОБОСКОП ОТКЛЮЧЕНЫ', mx + 48, my + 52, 24, white, bold);
    cv.text('Запуск с экрана доступен только на стоянке. Используйте на закрытой площадке.', mx + 48, my + 106, 17, dim, regular);
    cv.text('Разрешение открывает меню. Гашение фар включается отдельно.', mx + 48, my + 134, 17, dim, regular);
    rotary(cv, 'front-enable', mx + 48, my + 178, 340, 56, 'Разрешить шоу и стробоскоп', v.enable, true, champagne);
    rotary(cv, 'front-open-service', mx + 408, my + 178, 260, 56, 'Открыть Сервис', v.openService, false, ice);
}

// Service sub-screen (same 2x2 Cockpit v2.0 layout as Комфорт G32 1.0.2).
function serviceView(cv, t, v) {
    backdrop(cv, { accent: champagne, fiber: ['#0c40a8', champagne, ice] });
    blade(cv, 42, 74, 26, champagne, 4);
    cv.text('СЕРВИС И ДИАГНОСТИКА  ·  G32 LIGHT', 64, 97, 25, white, bold);
    rotary(cv, 'service-back', 1350, 68, 208, 46, 'Назад', v.back, false, ice);
    hairline(cv, 42, 124, 1516, false);

    const cards = [
        { id: 'srv-lin', t: 'ДИАГНОСТИКА LIN / BDC', d: v.linSummary, b: 'ОТКРЫТЬ СТАТУС', c: ice, fn: v.openLin },
        { id: 'srv-turns', t: 'ДИАГНОСТИКА ПОВОРОТНИКОВ', d: 'Живой мониторинг сигналов BMW Light / CDS2 и каталог шин', b: 'ОТКРЫТЬ СИГНАЛЫ', c: emerald, fn: v.openTurnsDiag },
        { id: 'srv-strobe', t: 'ДОПУСК ШОУ ФАР И СТРОБОСКОПА', d: v.strobeOn ? 'Меню «Фары» открыто · гашение фар разрешается отдельно' : 'Выключено · включите для доступа к внешним световым программам', b: v.strobeOn ? 'ОТКЛЮЧИТЬ ДОПУСК' : 'ВКЛЮЧИТЬ ДОПУСК', c: champagne, fn: v.toggleStrobe },
        { id: 'srv-stop', t: 'ОСТАНОВИТЬ ВСЁ · ШТАТНЫЙ СВЕТ', d: 'Отключить программы фар и вернуть BMW управление подсветкой. Профили сохранятся.', b: 'ОСТАНОВИТЬ ВСЁ', c: '#ff4558', fn: v.stopAll }
    ];
    for (let i = 0; i < cards.length; i++) {
        const k = cards[i], col = i % 2, row = Math.floor(i / 2);
        const x = 42 + col * 774, y = 148 + row * 168, w = 742, h = 148;
        cv.card(x, y, w, h, 4, [[0, '#091222'], [1, '#040811']]);
        cv.line(x, y, x + w, y, 1, alpha('#8bd4ff', 0.18));
        blade(cv, x + 16, y + 18, 22, k.c, 4);
        cv.text(k.t, x + 36, y + 38, 20, white, bold);
        cv.text(k.d, x + 36, y + 74, 15, dim, regular);
        rotary(cv, k.id, x + 36, y + 92, 290, 42, k.b, k.fn, false, k.c);
    }
}

module.exports = {
    theme, fitLabel, lamps, panel, dashboard, nightView, frontLockedView, serviceView, subPills,
    sliderAt, sliderValue, keys, touring, cabin, cabinHero,
    blade, backdrop, brand, togglePill, noticeRibbon, seam, nav, orb, rotary, hairline,
    champagne, emerald, ice, white, dim, hexOf, profileTitle
};
