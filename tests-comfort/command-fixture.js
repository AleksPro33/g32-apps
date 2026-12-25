'use strict';
// Deliberately synthetic app kit master database, including inherited attributes.
module.exports=function(FIELDS,FIELD){
    const interfaces={},datatypes={};
    const values=names=>({type:'enum',items:names.reduce((out,n,i)=>{out[n]=i;return out;},{})});
    datatypes.step=values(['STUFE_0','STUFE_1','STUFE_2','STUFE_3','KEINE_AKTION']);
    datatypes.program=values([1,2,3,4,5,6,7,8].map(n=>'PROGRAMM_'+n));
    datatypes.flag=values(['MASSAGE_INACTIVE','MASSAGE_ACTIVE']);
    const climate=[];
    for(const seat of ['DR','PS','DRR','PSR']){
        climate.push({name:'operationStratificationSeatHeater'+seat,dataRef:'uint8'});
        for(const f of ['Heater','Climate'])climate.push({name:'operationFunctionStageSeat'+f+seat,dataRef:'step'});
    }
    climate.push({name:'operationSeatHeater3Tier',dataRef:'step'});
    interfaces[FIELDS[0].iface]={fields:{[FIELD]:{dataRef:'climate',setter:{}}}};
    datatypes.climate={type:'struct',members:climate};
    const fields={};
    for(const p of ['FLH','FRH']){
        fields['seatMassage'+p.slice(0,2)]={dataRef:p,setter:{}};
        datatypes[p]={type:'struct',extends:p+'Base',members:[
            {name:'operationPneumaticSeat'+p+'Intensity',dataRef:'step'},
            {name:'operationPneumaticSeat'+p+'Program',dataRef:'program'}
        ]};
        datatypes[p+'Base']={type:'struct',members:[{name:'operationMassage'+p,dataRef:'flag'}]};
    }
    interfaces[FIELDS[2].iface]={fields};
    return {interfaces,datatypes};
};
