'use strict';
// Offline decoder for a QR string copied from the car.
const {decode}=require('../apps/g32_comfort/capability-report');
const {zones}=require('../apps/g32_comfort/capability-map');
try {
    const data=decode((process.argv[2]||'').trim());
    data.zoneHints=zones.filter((_,i)=>data.hints&(1<<i));
    console.log(JSON.stringify(data,null,2));
} catch (_) {
    console.error('Ожидается полный текст QR-отчёта Комфорт G32 0.6.0–0.11.2.');
    process.exitCode=1;
}
