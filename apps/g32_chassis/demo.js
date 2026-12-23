'use strict';
function demo(at) {
    const t=at/1000, turn=Math.sin(t*0.68), road=Math.sin(t*1.6);
    return {demo:true,at,ids:{VDP:'0F1F50',HSR:'0F2010',EPS:'0F2020',DSC:'0F2100'},
        height:[12+road,10+turn,8-turn,9-road],sensor:['Исправен','Исправен','Исправен','Исправен'],
        pressure:12.4+0.2*turn,temperature:43+road,speed:22+3*turn,
        current:[425,385,335,360].map((n,i)=>n+Math.round(Math.sin(t+i)*30)),set:[420,400,350,375],
        pinion:86*turn,raw:Math.round(32000+turn*750),quality:3,actual:-1.64*Math.sin((t-0.09)*0.68),target:-1.65*turn,
        errors:{},scans:{VDP:{at,value:[]},HSR:{at,value:[]},EPS:{at,value:[{code:'DEMO01',status:40}]},DSC:{at,value:[]}}};
}
module.exports=demo;
