'use strict';
// Offline inspector for the single local G32 Light diagnostic QR.
const {decode}=require('../../apps/ambient_config/turn-report');
try{
    const text=process.argv[2]||require('fs').readFileSync(0,'utf8').trim();
    console.log(JSON.stringify(decode(text),null,2));
}catch(e){console.error('Ожидался отчёт G32L/295, G32L/296, G32L/297, G32L/298 или G32L/299');process.exitCode=1;}
