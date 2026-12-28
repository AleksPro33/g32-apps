'use strict';
const off='off:50:70:90:90:40';

// Require the canonical six-field wire format, including on status updates.
function valid(value){
    if(typeof value!=='string'||value.length>25)return false;
    const parts=value.split(':');
    if(parts.length!==6||!['off','day','night'].includes(parts[0]))return false;
    if(parts[0]==='off')return value===off;
    for(let i=1;i<parts.length;i++){
        const n=Number(parts[i]);
        if(!Number.isInteger(n)||String(n)!==parts[i]||n<0||n>100)return false;
        if(i===1&&(n<30||n>85||n%5!==0))return false;
    }
    return true;
}
function active(state){return valid(state.g32_hud)&&!state.g32_hud.startsWith('off:');}
// The frame is 680 x 300. The window spans eight pixels per percent of the HUD.
function limit(value){return !valid(value)||value===off?0:(680-8*Number(value.split(':')[1]))/2;}
function crop(value,x){
    return valid(value)&&Number.isInteger(x)&&x%2===0&&Math.abs(x)<=limit(value);
}
function sameProtocol(state,want){
    if(state.g32_crop_x===undefined)return want.g32_crop_x===undefined;
    return crop(state.g32_hud,state.g32_crop_x)&&crop(want.g32_hud,want.g32_crop_x);
}
// In Engine 0.18.502 g32_ready requires an unhosted, direct HUD layer.
// The generic hosted flag describes the cluster only. Legacy services
// without the extension report the HUD state but no ownership bit.
function direct(s){
    return s.hud===1&&s.hudState==='showing'&&!s.hudHosted&&
        (!s.hasExtension||(valid(s.g32_hud)&&s.g32_ready===1));
}
function area(s){return direct(s)&&!active(s);}
function allowed(state,value){
    if(!valid(state.g32_hud)||!valid(value))return false;
    return value.startsWith('off:') ? value===off : direct(state)&&state.g32_ready===1;
}
function profile(hud){
    if(!hud||!['day','night'].includes(hud.theme)||!Array.isArray(hud.map)||
        !Array.isArray(hud[hud.theme])||!Number.isInteger(hud.map[0]))return null;
    const values=hud[hud.theme];
    if(values.length!==4||!values.every(Number.isInteger))return null;
    const value=[hud.theme,5*Math.round(hud.map[0]/5)].concat(values).join(':');
    return valid(value)?value:null;
}
function describe(value){
    if(!valid(value))return 'Нет данных';
    const a=value.split(':');
    if(a[0]==='off')return 'Выключено';
    return (a[0]==='day'?'День':'Ночь')+'   ·   Окно '+a[1]+'%   ·   Прозрачность '+a[2]+'%   ·   Маршрут '+a[3]+'%   ·   Машина '+a[4]+'%   ·   Улицы '+a[5]+'%';
}
module.exports={off,valid,active,direct,area,allowed,profile,describe,limit,crop,sameProtocol};
