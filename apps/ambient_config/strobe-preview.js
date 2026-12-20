'use strict';
// Model only. No controller, settings, timers or diagnostic session in this module.
const {FN_PATTERNS, POLICE_ORDERS, HALF_MS} = require('./strobe');
const REQUEST = 200; // Nominal transport time used by the timing hint in main.js.
const SLOW = 3;      // Software fallback targets 8 Hz. Stretch even a 50 ms flash past one frame.

function program(o, kind, mask, head) {
    const steps = [];
    let length = 0;
    const add = (ms, lamp, side) => {
        if (ms > 0) steps.push({until: length += ms, lamp: lamp || '', side: side || 'both'});
    };
    if (kind === 'fn') {
        const period = Math.max(REQUEST, o.every);
        const flash = (lamp, side) => {
            add(+o.flashMs, lamp, side);
            add(period - o.flashMs);
        };
        if (o.pattern === 'police') {
            const order = mask ? POLICE_ORDERS[o.order] : ['both'];
            order.forEach((side, i) => {
                for (let j = 0; j < +o.burst; j++) flash('high', side);
                // Changing directly between two held sides needs two requests.
                const next = order[(i + 1) % order.length];
                add(!mask ? period : side === 'both' || next === 'both' ? REQUEST : 2 * REQUEST);
            });
        } else {
            for (const fn of FN_PATTERNS[o.pattern][o.lights]) {
                if (fn === 'cornL' || fn === 'cornR') flash('corner', fn === 'cornL' ? 'left' : 'right');
                else flash(fn, 'both');
            }
        }
    } else {
        const half = HALF_MS[o.rate] || REQUEST;
        const lamp = head && o.lights === 'all' ? 'unit' : 'high';
        if (o.pattern === 'both') {
            add(half, lamp); add(half);
        } else {
            for (const side of ['left', 'right']) {
                add(half, lamp, side);
                if (head && o.pattern === 'police') add(half);
            }
        }
    }
    return {steps, length};
}

class Preview {
    constructor() { this.speed = SLOW; this.reset(); }
    reset() { this.key = null; this.sample = ''; this.stopped = false; }
    inspect(lamp) {
        if (this.sample === lamp) this.reset();
        else this.sample = lamp;
    }
    toggle() {
        if (this.stopped || this.sample) this.reset();
        else this.stopped = true;
    }
    frame(now, o, kind, mask, head) {
        const key = [kind, !!mask, !!head, o.pattern, o.lights, o.rate, o.every, o.flashMs,
            o.burst, o.order, o.seconds].join('/');
        if (key !== this.key || now < this.start) {
            this.reset();
            this.key = key;
            this.plan = program(o, kind, mask, head);
            this.start = now;
            this.last = 0;
        }
        if (this.sample) return {lamp:this.sample, side:'both'};
        const elapsed = (now - this.start) / this.speed;
        if (elapsed >= o.seconds * 1000) this.stopped = true;
        if (this.stopped) return {lamp:''};
        const {steps,length} = this.plan;
        const pos = elapsed % length;
        const i = steps.findIndex(step => pos < step.until);
        const prev = this.last;
        this.last = elapsed;
        // A whole short pulse can fall between two software frames at 1x.
        // Show it once, without replaying old flashes after a stall.
        if (!steps[i].lamp && i && steps[i-1].lamp && elapsed-prev <= 160 &&
            prev < elapsed-pos+(i>1 ? steps[i-2].until : 0)) return steps[i-1];
        return steps[i];
    }
}
module.exports = {Preview, program, SLOW};
