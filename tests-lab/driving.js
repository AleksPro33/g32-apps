'use strict';
const assert = require('assert');
const {create, merge} = require('../apps/g32_lab/driving');
const eq = assert.deepStrictEqual;
const close = (x, y) => assert(Math.abs(x - y) < 1e-8, x + ' vs ' + y);
function run(values, step = 1000) {
    const d = create();
    values.forEach((v, i) => v === 'gap' ? d.gap() : d.sample(i * step, v));
    return d.summary();
}

const empty = merge([]);
eq(create().summary(), empty);
eq(run([180]), empty);
eq(run([10, 250, 10], 100), empty);
eq(run(Array.from({length: 201}, (_, i) => i), 10).assessedMs, 0);
eq(run([20, 'gap', 10]), empty);
for (const v of [null, undefined, '5', NaN, Infinity, -1, 301]) eq(run([15, v, 15]), empty);
eq(run([10, 20], 3001), empty);
eq(run([10, 10], 3000).movingMs, 3000);
const clock = create();
clock.sample(1000, 20);
clock.sample(1000, 200);
clock.sample(900, 20);
clock.sample(NaN, 20);
clock.sample(1500, 20);
eq(clock.summary(), empty);

const idle = run([0, .8, 1, 0, .4]);
eq([idle.stops, idle.movingMs, idle.assessedMs, idle.stoppedMs, idle.distanceKm], [0, 0, 0, 4000, 0]);
const stops = run([10, 0, 0, .8, 0, 2, 0, 0, 0, 6, 0, 0, 0]);
eq(stops.stops, 2);
eq(stops.stoppedMs + stops.movingMs, 12000);
eq(run([15, 0, 'gap', 0, 0, 0]).stops, 0);
eq(run([15, 0, 0]).stops, 0);
const series = run([0, 10, 21, 33, 33, 45, 33, 20, 20, 8]);
eq([series.hardAccel, series.hardBrake, series.assessedMs], [2, 2, 9000]);
eq(series.maxKmh, 45);
const noisy = run(Array.from({length: 1001}, (_, i) => 50 + (i % 2)), 10);
eq([noisy.hardAccel, noisy.hardBrake, noisy.assessedMs], [0, 0, 10000]);
close(noisy.meanKmh, 50.5);
const ramp = run(Array.from({length: 401}, (_, i) => i / 10), 10);
eq(ramp.hardAccel, 1);
eq(ramp.stoppedMs, 100); // First 100 ms are entirely within the noise band.
close(ramp.meanKmh, 20.5);
close(ramp.distanceKm, 20.5 * 3900 / 3600000);
const mixed = run([0, 0, 0, 0, 2, 5, 6, 10], 250);
assert(mixed.assessedMs <= mixed.movingMs);

const session = create();
session.sample(0, 36);
session.sample(1000, 36);
const first = session.summary();
session.gap();
session.sample(2000, 72);
session.sample(5000, 72);
const result = merge([first, run([72, 72], 3000)]);
eq(session.summary(), result);
eq(first.distanceKm, .01);
close(result.meanKmh, 63);
eq(result.maxKmh, 72);
const merged = merge([result, idle, series, stops]);
eq(merged.stops, 2);
eq(merged.hardBrake, series.hardBrake + stops.hardBrake);
eq(merged.stoppedMs, idle.stoppedMs + stops.stoppedMs);
eq(merge([null, {}, JSON.parse(JSON.stringify(merged))]), merged);
eq(Object.keys(noisy), Object.keys(empty));
