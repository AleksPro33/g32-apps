'use strict';
const assert = require('assert');
const { create, decode, FIELDS } = require('../apps/g32_comfort/monitor');
const spec = require('../apps/g32_comfort/app.json');
const catalog = require('../mgu-repo.json');
const built = require('../dist/g32_comfort/source/manifest.json');
let count = 0;
const eq = (a, b) => { assert.deepStrictEqual(a, b); count++; };

function fake() {
    const subs = [];
    return {
        subs,
        watch(iface, id, handlers, log, opts) {
            eq(id, '1');
            eq(opts.pollMs, 3000);
            const sub = { available: true, handlers, closed: 0, shutdown() { this.closed++; } };
            subs.push(sub);
            return Promise.resolve(sub);
        }
    };
}

async function run() {
    const entry = catalog.components.find(c=>c.id===spec.id);
    for (const k of ['id', 'version', 'mguHmi', 'title', 'requires']) eq(entry[k], spec[k]);
    eq(spec.autostart, undefined);
    eq(Object.keys(spec.signals).length, 6);
    for (const iface of Object.keys(spec.signals)) {
        const attrs = {};
        FIELDS.filter(f => f.iface === iface).forEach(f => { attrs[f.name] = 'rs'; });
        if(iface==='de.bmw.infotainment.misc.SeatFunction')
            Object.assign(attrs,{statusSeatAdjustmentDR:'rs',statusSeatAdjustmentPS:'rs',statusSeatAdjustment:'rs',statusConfigSMFAMode:'rs'});
        if(iface==='de.bmw.infotainment.misc.ComfortFunctionIuK')
            Object.assign(attrs,{statusMemoryModeDR:'rs',statusMemoryModePS:'rs',statusSeatAdditionalFunctionSeatDR:'rs',statusSeatAdditionalFunctionSeatPS:'rs'});
        if(/\.(ComfortFunctionIuK|SeatFunction)$/.test(iface))
            Object.assign(attrs,{statusSeatAdjustmentDRR:'rs',statusSeatAdjustmentPSR:'rs'});
        if(iface===FIELDS[0].iface)Object.assign(attrs,{statusACFunctionsAvailibility:'rs',operationStratificationSeatHeating:'w',statusSeatHeatingDRR:'rs',statusSeatHeatingPSR:'rs'});
        if(iface===FIELDS[2].iface)Object.assign(attrs,{seatMassageFL:'w',seatMassageFR:'w'});
        if(iface==='de.bmw.infrastructure.VehicleInformation')Object.assign(attrs,{statusGearboxDrive:'rs',DataPowerTrain2:'rs'});
        if(iface==='de.bmw.infotainment.vehicle.Vehicle2')attrs.statusCarSpeed2='rs';
        eq(built.proxies[iface], { instances: '1', attributes: attrs });
        eq(!!spec.signals[iface]._optional, true);
    }
    const [driver, vent, massage, passenger, ventP, massageP] = FIELDS;
    for (const f of [driver, vent, passenger, ventP]) {
        for (let n = 0; n <= 3; n++) {
            eq(decode(f, n).level, n);
            eq(decode(f, { outer: [{ [f.key]: 'STUFE_' + n }] }).level, n);
        }
        for (const v of [15, 4, false, -1, null, {}, 'STUFE_15', 'OFF', 1.5, '3x', { other: 0 }]) eq(decode(f, v).known, false);
    }
    eq(decode(driver, {statusSeatHeaterPS: 1}).known, false);
    eq(decode(driver, [{level: 0}, {level: 3}]).known, false);
    eq(decode(massage, {statusMassageFLH: 'MASSAGE_INACTIVE', statusIntensityPneumaticSeatFLH: 2}).label, 'Выкл.');
    eq(decode(massage, {statusIntensityPneumaticSeatFLH: 0}).known, false);
    eq(decode(massageP, {statusMassageFRH: 'MASSAGE_ACTIVE', statusIntensityPneumaticSeatFRH: 1}).label, 'Вкл. · 1');
    eq(decode(massageP, {statusMassageFLH: 'MASSAGE_ACTIVE'}).known, false);
    eq(decode(massageP, 0).known, false);
    eq(decode(massageP, {x: 15}).raw, 'x=15');

    for (const f of [massage, massageP]) {
        const sample = (strength, flag='SIGNAL_UNBEFUELLT') => ({
            ['statusMassage'+f.pos]:flag,
            ['statusIntensityPneumaticSeat'+f.pos]:strength,
            ['statusProgramPneumaticSeat'+f.pos]:'PROGRAM_TEST'
        });
        for (const n of [1,2,3]) {
            const result=decode(f,sample('STUFE_'+n));
            eq([result.label,result.reportedStrength,result.active,result.known],['Сила '+n,n,undefined,false]);
            eq(result.codeLines,['SIGNAL_UNBEFUELLT  /  Сила STUFE_'+n,'Прогр. PROGRAM_TEST']);
            eq(result.raw,result.codeLines.join('  /  '));
        }
        const reserved=decode(f,sample('RESERVIERT'));
        eq([reserved.label,reserved.active,reserved.known],['Нет ступени',undefined,false]);
        for (const bad of [0,2,15,'STUFE_0','STUFE_4',null,'OTHER'])
            eq(decode(f,sample(bad)).label,'Не распознано');
        eq(decode(f,sample('STUFE_2','MASSAGE_INACTIVE')).label,'Выкл.');
        eq(decode(f,sample('STUFE_2','OTHER')).label,'Не распознано');
        eq(decode(f,[sample('STUFE_2'),sample('STUFE_3')]).label,'Не распознано');
        eq(decode(f===massage?massageP:massage,sample('STUFE_2')).label,'Не распознано');
    }
    let t = 0;
    const mock = fake(), mon = create(mock, () => t, false);
    const row = i => mon.snapshot().rows[i];
    eq(mock.subs.length, 0);
    mon.show(true); mon.show(true);
    await Promise.resolve();
    eq(mock.subs.length, 2);
    const [cl, mass] = mock.subs;
    eq(Object.keys(cl.handlers).length, 6);
    eq(Object.keys(mass.handlers).length, 2);
    eq(row(0).label, 'Ожидание');
    t = 8100;
    eq(row(0).label, 'Нет данных');
    const back=()=>mon.snapshot().rear;
    cl.handlers.statusSeatHeatingDRR({statusSeatHeaterDRR:'STUFE_3'});
    eq(back()[0].data.level,3);
    eq(back()[1].data,null);
    cl.handlers.statusSeatHeatingPSR({statusSeatHeaterDRR:2});
    eq(back()[1].data.known,false);
    cl.handlers.statusSeatHeatingPSR(0);
    eq(back()[1].label,'Выкл.');
    cl.handlers.statusSeatHeatingDRR(2);
    eq(back()[0].previous,3);
    t+=5999;
    eq(back()[0].stale,false);
    t+=1;
    eq(back()[0].stale,true);
    eq(back()[0].previous,null);
    eq(mon.snapshot().rows.length,6);
    cl.handlers.statusSeatHeatingDR(0);
    eq(row(0).label, 'Выкл.');
    cl.handlers.statusSeatHeatingDR(0);
    eq(mon.snapshot().history.length, 1);
    eq(mon.snapshot().history[0].field.name, 'statusSeatHeatingDRR');
    cl.handlers.statusSeatHeatingDR(3);
    eq(row(0).label, 'Ступень 3');
    eq(row(0).data.level, 3);
    eq(row(3).data, null);
    eq(mon.snapshot().history.length, 2);
    mass.handlers.statusSeatMassageFR('MASSAGE_ACTIVE');
    eq(row(5).label, 'Вкл.');
    cl.available = false;
    eq(back()[0].data,null);
    eq(row(0).label, 'Нет связи');
    cl.handlers.statusSeatHeatingDR(1);
    eq(row(0).data, null);
    eq(row(5).label, 'Вкл.');
    cl.available = true;
    eq(row(0).data, null);
    for (let n = 0; n < 12; n++) cl.handlers.statusSeatHeatingDR(n % 4);
    eq(mon.snapshot().history.length, 6);
    t += 6000;
    eq(row(0).label, 'Нет обновлений');
    eq(row(0).data.raw, '3');
    mon.restart();
    cl.handlers.statusSeatHeatingDR(0);
    eq(row(0).data, null);
    eq(mon.snapshot().history.length, 0);
    await Promise.resolve();
    eq([cl.closed, mass.closed], [1,1]);
    mon.show(false);
    await Promise.resolve();
    eq(mock.subs.map(s => s.closed), [1,1,1,1]);

    const partial = fake();
    partial.loadConfig = iface => {
        if (iface === massage.iface) throw new Error('test missing interface');
        return { fields: {statusSeatHeatingPS:{getter:{}}} };
    };
    const limited = create(partial);
    await Promise.resolve();
    eq(Object.keys(partial.subs[0].handlers), ['statusSeatHeatingPS']);
    partial.subs[0].handlers.statusSeatHeatingPS(2);
    eq(limited.snapshot().rows.map(r=>r.label), ['Нет поля','Нет поля','Недоступно','Ступень 2','Нет поля','Недоступно']);
    const err = create({ watch() { return Promise.resolve({error: 'no native'}); } });
    await Promise.resolve();
    eq(err.snapshot().rows.every(r => r.label === 'Недоступно'), true);
    const late = fake(), quick = create(late);
    quick.show(false);
    await Promise.resolve(); await Promise.resolve();
    eq(late.subs.map(s => s.closed), [1,1]);
    console.log('g32_comfort: ' + count + ' checks passed');
}
run().catch(e => { console.error(e); process.exitCode = 1; });
