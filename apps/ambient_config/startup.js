'use strict';

// Keep the legacy launch transition for other display geometries.
const WAIT_MS = 750;

function drawSplash(cv) {
    const x = cv.w / 2, y = cv.h / 2;
    cv.clear('#080c12');
    cv.text('G32 LIGHT', x, y + 13, 70, '#f4f8ff', { align: 'center', literal: true, spacing: 8 });
    const colours = ['#080c12', '#6248ff', '#00dffa', '#35f2da', '#080c12'];
    cv.rampRect(x - 299, y + 46, 598, 19, 9, ['#080c12','#141339','#083344','#0d2b37','#080c12']);
    cv.rampRect(x - 300, y + 51, 600, 9, 4, ['#080c12','#272263','#046b88','#196664','#080c12']);
    cv.rampRect(x - 300, y + 54, 600, 3, 1, colours);
    return cv;
}

// Startup owns no timers. The app keeps its normal dirty flag until it
// submits the first real page, so ctx.loop checks readiness while visible.
function createStartup(ctx, width, height, invalidate, options) {
    const d = ctx.display, ui = ctx.ui;
    const now = options && options.now || Date.now;
    let began = null, painted = false, done = false;
    let opening = null, opacity = 0, panicked = false;
    let visibleBefore = ui.isVisible('MAIN'), eligible = visibleBefore;
    if (ctx.onPanic) ctx.onPanic(on => {
        panicked = on;
        if (on && opening) opening.reset(false);
        opacity = 0;
        invalidate();
    });
    if (ctx.onLayout) ctx.onLayout(invalidate);
    if (ui.onVisible) ui.onVisible((name, visible) => {
        if (name !== 'MAIN') return;
        if (visibleBefore !== !!visible) {
            eligible = visibleBefore = !!visible;
            if (opening) opening.reset(visibleBefore && !panicked);
            opacity = 0;
        }
        if (!visible) {
            began = null;
            if (isID7()) done = false;
        }
        else invalidate();
    });

    function isID7() {
        const screen = d && d.gpu && d.gpu.screen;
        return !!(screen && screen.w === 1920 && screen.h === 720);
    }

    function pending() {
        if (done) return false;
        if (!d || !d.gpu || d.blocked || ctx.settings.get('layout') === 'standard') {
            done = true;
            return false;
        }
        // Send the first visible ID7 frame immediately so it can trigger SHOW.
        if (isID7()) {
            done = !!ui.isVisible('MAIN');
            return !done;
        }
        // Autostart may run long before the first tile tap. Do not spend the
        // visible budget or draw a reduced cabin while MAIN is still hidden.
        if (!ui.isVisible('MAIN')) return true;
        const t = now();
        if (began === null) began = t;
        if (d.active('MAIN') && d.gpu.visible !== false) done = true;
        else if (t < began || t - began >= WAIT_MS) done = true;
        return !done;
    }

    function paint() {
        if (painted || done) return;
        if (isID7()) return;
        painted = true;
        const warn = err => ctx.log.warn('G32 Light startup: ' + err);
        try {
            // A plain Canvas goes straight to the HMI. Never save a splash as
            // the renderer's last frame or let a slow HMI push block the loop.
            const Canvas = options && options.Canvas || require('./kit/canvas').Canvas;
            const logo = drawSplash(new Canvas(width, height));
            Promise.resolve(ui.image('MAIN_GFX', logo)).catch(warn);
        } catch (e) { warn(e); }
    }

    function present(cv, allowed) {
        if (d && d.gpu) require('./cockpit-render').prepare(d);
        if (eligible && visibleBefore) {
            eligible = false;
            if (isID7() && !opening) opening = require('./opening').create(ctx, now);
        }
        if (opening) {
            const focused = !ui.hasFocus || ui.hasFocus('MAIN');
            opacity = opening.next(allowed !== false && !panicked && focused && visibleBefore);
            if (opacity > 0) return opening.present(cv, opacity);
        }
        return ui.image('MAIN_GFX', cv);
    }

    return {
        pending, paint, present,
        animating: () => !!(opening && opening.active()),
        blocked: () => !done || opacity > 0
    };
}

module.exports = { createStartup, drawSplash };
