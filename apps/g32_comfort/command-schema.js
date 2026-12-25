'use strict';
// A field being present in a QR report is insufficient to serialize a request.
// Resolve the unit's own type declarations, retaining only an allowlisted shape.
const {FIELDS}=require('./monitor');
function resolve(db,ref){
    for(let i=0;i<10&&typeof ref==='string';i++){
        const d=db.datatypes[ref];
        if(!d)return {type:ref};
        if(d.type!=='typedef')return d;
        ref=d.dataRef||d.baseType;
    }
    throw Error('type');
}
function shape(db,iface,name){
    const f=db.interfaces[iface].fields[name];
    if(!f.setter)throw Error('setter');
    const map=Object.create(null);
    let d=resolve(db,f.dataRef);
    for(let depth=0;depth<8;depth++){
        if(d.type!=='struct'||!Array.isArray(d.members))throw Error('structure');
        for(const m of d.members){
            if(!m.name||map[m.name])throw Error('member');
            map[m.name]=resolve(db,m.dataRef);
        }
        if(!d.extends)return map;
        d=resolve(db,d.extends);
    }
    throw Error('base');
}
function accepts(d,value){
    if(!d)return false;
    if(typeof value==='number')return value===31&&/^(u?int8(_t)?|byte)$/i.test(d.type);
    if(d.type!=='enum'||!d.items)return false;
    return Object.prototype.hasOwnProperty.call(d.items,value)||Object.keys(d.items).some(k=>d.items[k]===value);
}
// Two known formats only. On ID7 all additional channels must be present
// and explicitly support a neutral value; never guess a numeric default.
function neutralMassage(members,pos){
    if(Object.keys(members).length===3)return {};
    if(Object.keys(members).length!==17)return null;
    const idle={
        ['operationPopUp'+pos]:'KEINE_AKTION',
        ['operationVelocityPneumaticSeat'+pos]:'SIGNAL_UNBEFUELLT',
        ['operationAdjustmentLumbar'+pos]:'KEINE_AKTION',
        ['operationIndividualDuration'+pos]:'SIGNAL_UNBEFUELLT'
    };
    for(let n=1;n<=5;n++)for(const type of ['Activation','Adjustment'])
        idle['operation'+type+'IndividualStep'+n+pos]='NO_CHANGE';
    return Object.keys(idle).every(k=>accepts(members[k],idle[k]))?idle:null;
}
function inspect(db){
    const {FIELD,HEAT_AND_VENT,encode}=require('./climate-control');
    const out={};
    if(!db||!db.interfaces||!db.datatypes)throw Error('catalog');
    for(const i of HEAT_AND_VENT){
        try {
            const members=shape(db,FIELDS[0].iface,FIELD);
            if(Object.keys(members).length!==13)continue;
            out[i]=[0,1,2,3].every(n=>{
                const v=encode(i,n);
                return Object.keys(v).every(k=>accepts(members[k],v[k]));
            });
        }catch(_){out[i]=false;}
    }
    for(const i of [2,5]){
        try {
            const pos=FIELDS[i].pos, members=shape(db,FIELDS[i].iface,'seatMassage'+pos.slice(0,2));
            const idle=neutralMassage(members,pos);
            if(!idle)continue;
            const on='operationMassage'+pos;
            const strength=['operationPneumaticSeat'+pos+'Intensity','operationIntensityPneumaticSeat'+pos].find(k=>members[k]);
            const program=['operationPneumaticSeat'+pos+'Program','operationProgramPneumaticSeat'+pos].find(k=>members[k]);
            if(!strength||!program||!['MASSAGE_ACTIVE','MASSAGE_INACTIVE'].every(v=>accepts(members[on],v)))continue;
            if(![1,2,3].every(n=>accepts(members[strength],'STUFE_'+n)))continue;
            const programs=[1,2,3,4,5,6,7,8].filter(n=>accepts(members[program],'PROGRAMM_'+n));
            if(programs.length)out[i]={on,strength,program,programs,idle,offStrength:accepts(members[strength],'RESERVIERT')?'RESERVIERT':null};
        }catch(_){out[i]=false;}
    }
    return out;
}
module.exports={inspect};
