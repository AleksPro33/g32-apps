'use strict';
// Measured detents, not controlIndicateDirection enum numbers. Reference:
// jaimeen77-cmyk/apps @34abc66, tests/cluster_redline/fixtures/cars/
// id65-g30-2026-12-02/probe-turns.txt (lines 254-278). The Complete
// variant is also used by alexp50/bmw-apps @c5dc8d5, Drive HUD Full.
const fields=['IndicatorSteeringColumn','IndicatorSteeringColumnComplete'];
const cycle=638;
function decode(v){
    const raw=v && typeof v==='object'?v.operationColumnStalks:v;
    if(!Number.isInteger(raw)||raw<0||raw>=255)return null;
    // Only the four independently observed turn bits. Other controls,
    // simultaneous sides and unavailable codes never imply hazards.
    if(raw>15)return null;
    const n=raw;
    if(n===0)return {side:null,latched:false};
    if(n!==1 && n!==2 && n!==4 && n!==8)return null;
    return {side:n>=4?'left':'right',latched:n===2||n===8};
}
module.exports={fields,cycle,decode};
