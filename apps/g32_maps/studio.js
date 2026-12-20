'use strict';
const defaults={
    hud:{mode:1,map:[50,0,0],cue:[100,0,0],theme:'day',day:[70,90,90,40],night:[35,95,95,85]},
    cluster:{mode:1,map:[60,0,0],cue:[100,0,0],theme:'night',day:[70,90,90,40],night:[35,95,95,85]}
};
const modes=['Минимальный','Стандартный','Расширенный'];
const bounds={map:[[30,85],[-100,100],[-100,100]],cue:[[70,120],[-100,100],[-100,100]],
    day:[[0,100],[0,100],[0,100],[0,100]]};
bounds.night=bounds.day;
function clamp(value,b){return Math.max(b[0],Math.min(b[1],Math.round(value)));}
function create(settings){
    const data=JSON.parse(JSON.stringify(defaults));
    const opacity={day:70,night:35};
    let tool='map',big=false;
    for(const device of Object.keys(data)){
        const d=data[device];
        try{
            const row=JSON.parse(settings.get('layout_'+device));
            if([0,1,2].includes(row.mode))d.mode=row.mode;
            if(['day','night'].includes(row.theme))d.theme=row.theme;
            for(const k of Object.keys(bounds)){
                if(Array.isArray(row[k]) && row[k].length===bounds[k].length &&
                    row[k].every((v,i)=>Number.isInteger(v)&&clamp(v,bounds[k][i])===v))d[k]=row[k];
            }
        }catch(_){}
    }
    function save(device){settings.set('layout_'+device,JSON.stringify(data[device]));}
    function set(device,index,n){
        const arr=data[device][tool];
        arr[index]=clamp(n,bounds[tool][index]);
    }
    function choose(device,id){
        const d=data[device];
        if(id==='big'){big=!big;return;}
        if(/^mode-[012]$/.test(id))d.mode=Number(id.slice(-1));
        if(id==='map'||id==='cue'||(device==='hud'&&(id==='day'||id==='night'))){
            tool=id;
            if(id==='day'||id==='night')d.theme=id;
        }
        const arr=d[tool];
        if(id==='reset')d[tool]=defaults[device][tool].slice();
        if(id==='center')arr[1]=arr[2]=0;
        if(id==='clear'){
            if(arr[0]===100)arr[0]=opacity[tool];
            else {opacity[tool]=arr[0];arr[0]=100;}
        }
        const match=/^([0-3])([+-])$/.exec(id);
        if(match)set(device,+match[1],arr[+match[1]]+(match[2]==='+'?5:-5));
        save(device);
    }
    return {data,save,set,choose,reset(){tool='map';big=false;},
        get tool(){return tool;}, get big(){return big;}};
}
module.exports={create,modes,bounds};
