'use strict';

// Physical scales and field names follow live_data/signals.js. Only the
// requested scalar leaves the decoder, never the incoming signal structure.
const CDS='de.bmw.infotainment.vehicle.CDS';
const VI='de.bmw.infrastructure.VehicleInformation';
const climate='de.bmw.infotainment.climate.Climate';
const comfort='de.bmw.infotainment.misc.ComfortFunction2';
function member(value,key){
    return value!==null&&typeof value==='object'&&!Array.isArray(value)&&
        Object.prototype.hasOwnProperty.call(value,key)?value[key]:undefined;
}
function raw(key,invalid,scale,offset){
    return value=>{
        const n=member(value,key);
        return Number.isInteger(n)&&n>=0&&n<invalid?n*scale+offset:null;
    };
}

// Climate and Comfort payloads can wrap a value in a structure. Treat a
// repeated field or truncated payload as unknown, even if one match is valid.
function one(value,keys){
    let budget=32,count=0,answer;
    function visit(v,k,depth){
        if(--budget<0||depth>5){budget=-1;return;}
        if(v!==null&&typeof v==='object'){
            const names=Object.keys(v);
            if(names.length>16){budget=-1;return;}
            for(const name of names){
                if(budget<0)return;
                visit(v[name],name,depth+1);
            }
        }else if(keys.includes(k)){
            count++;
            answer=v;
        }
    }
    visit(value,'',0);
    return budget>=0&&count===1?answer:null;
}
const stages=[null,'P','R','N','D'];
function selector(v){
    const stage=member(v,'statusActualStageDrive');
    const index=typeof stage==='string'?stages.indexOf(stage):stage;
    return Number.isInteger(index)&&index>0&&index<=4?index:null;
}
function gearNo(v){
    if(selector(v)!==4)return null;
    const g=member(v,'statusActualGearDrive');
    if(Number.isInteger(g)&&g>=3&&g<=10)return g-2;
    return typeof g==='string'&&/^G[1-8]$/.test(g)?Number(g.slice(1)):null;
}

// warmup/gearbox.js: a fixed BasicDataSet value is not proof of an ATF
// reading. Make a new decoder per subscription, never persist the baseline.
function transmission(){
    let first=null,moved=false;
    const decode=raw('valueTemperatureTransmissionOil',255,1,-48);
    return v=>{
        const n=decode(v);
        if(n===null||n< -40||n>160){first=null;moved=false;return null;}
        if(first===null)first=n;
        if(n!==first)moved=true;
        return moved?n:null;
    };
}

// g32_comfort/monitor.js. A reported strength and a stored program are not
// evidence of activity. G32 may report a level with an unfilled status flag.
function massage(v,pos){
    return one(v,['','statusSeatMassage'+pos,'statusMassage'+pos+'H','statusMassage'+pos]);
}
function active(v,pos){
    const flag=massage(v,pos);
    if(flag===true||flag==='MASSAGE_ACTIVE')return 1;
    if(flag===false||flag==='MASSAGE_INACTIVE')return 0;
    return null;
}
function strength(v,pos){
    const x=one(v,['statusIntensityPneumaticSeat'+pos+'H','statusPneumaticSeat'+pos+'HIntensity']);
    if(massage(v,pos)==='SIGNAL_UNBEFUELLT'){
        return typeof x==='string'&&/^STUFE_[1-3]$/.test(x)?Number(x.slice(-1)):null;
    }
    if(active(v,pos)!==1)return null;
    if(Number.isInteger(x)&&x>=0&&x<=3)return x;
    return typeof x==='string'&&/^(STUFE_)?[0-3]$/.test(x)?Number(x.slice(-1)):null;
}

function batteryFields(value){
    // Diagnostic hints only. No raw payloads, identifiers, strings or guessed units.
    const items=[];
    let remaining=48;
    function visit(v,depth){
        if(!v||typeof v!=='object'||Array.isArray(v)||depth>3)return;
        for(const k of Object.keys(v)){
            if(--remaining<0||items.length===4)return;
            if(!/^[A-Za-z][A-Za-z0-9_]{1,63}$/.test(k))continue;
            const n=v[k];
            if(n&&typeof n==='object'){visit(n,depth+1);continue;}
            if(Number.isFinite(n)&&Math.abs(n)<10000000&&
                /voltage|amperage|current|temperatur|stateofhealth|soh|chargingcondition/i.test(k)&&
                !/serial|phone|identifier|vin|token|key|password/i.test(k))items.push([k,n]);
        }
    }
    visit(value,0);
    return items;
}
function createFields(observe){
    const fields=[];
    function add(group,key,label,unit,iface,field,decode,min,max,step,labels){
        const row={group,key,label,unit,iface,field,decode,min,max,step:step||1};
        if(labels)row.labels=Object.freeze(labels);
        fields.push(Object.freeze(row));
    }
    add('engine','rpm','Обороты','об/мин',CDS,'statusEngineSpeed2',
        raw('actualValueRPMEngineCrankshaft',65535,0.25,0),0,16383.5,0.25);
    add('engine','oil','Масло двигателя','°C',CDS,'statusEngineTemperature',
        raw('temperatureEngineOilDrive',255,1,-48),-48,206);
    add('engine','coolant','Охлаждающая жидкость','°C',CDS,'statusEngineTemperature',
        raw('temperatureEngineDrive',255,1,-48),-48,206);
    add('engine','odo','Пробег','км','de.bmw.infotainment.KombiIF','statusRangeTankStatus',
        raw('mileageKilometre',16777215,1,0),0,16777214);
    add('gear','selector','Селектор','',VI,'statusGearboxDrive',selector,1,4,1,stages);
    add('gear','gearNo','Передача в D','',VI,'statusGearboxDrive',gearNo,1,8);
    add('gear','atf','Масло АКПП','°C','de.bmw.infrastructure.analytics.BasicDataSet','basicDataSet',
        transmission(),-40,160);
    // Warm-up rejects out-of-range SOC. No hybrid charge or voltage estimate.
    const charge=raw('conditionBatteryChargingCondition',101,1,0);
    add('battery','soc12','Заряд АКБ 12 В','%',CDS,'statusBattery2',v=>{
        if(observe)observe(batteryFields(v));
        return charge(v);
    },0,100);
    add('climate','outside','За бортом','°C','de.bmw.infrastructure.EnvironmentalInformation','ExteriorTemperature',
        raw('temperatureExterior',255,0.5,-40),-40,87,0.5);
    for(const side of ['DR','PS']){
        const driver=side==='DR',name=driver?'водителя':'пассажира',pos=driver?'FL':'FR';
        add('climate','mode'+side,'Режим '+name,'',climate,'statusACFunctionsAvailibility',v=>{
            const n=one(v,['statusModeAirConditioning'+side]);
            return n===0||n===1?n:null;
        },0,1,1,['Ручной','AUTO']);
        add('seats','massage'+side,'Массаж '+name,'',comfort,'statusSeatMassage'+pos,
            v=>active(v,pos),0,1,1,['Выкл.','Вкл.']);
        add('seats','strength'+side,'Сила массажа '+name,'',comfort,'statusSeatMassage'+pos,
            v=>strength(v,pos),0,3);
    }
    return Object.freeze(fields);
}
module.exports={fields:createFields(),createFields};
