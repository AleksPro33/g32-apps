'use strict';

// Only lighting descriptions from this app's own interfaces and values it
// already receives. Observed changes are evidence for inspection, not commands.
const ROOTS=['Light.StatusFunctionsIndicators','Light.StatusFunctionsIndicators2',
    'Light.Indicators','CDS2.statusIndicate','Vehicle2.statusLightStatus',
    'ComfortFunctionIuK.statusAmbientLightInteriorColour','Vehicle.statusDayNightChangeOver'];
const MAX=1024, DEPTH=16, VISITS=4096;
const named=path=>/indicat|blinker|blinken|turnSignal|richtung|flasherSide/i.test(path);
function rank(r){
    const leaf=r.path.split('.').pop();
    if(/crc|checksum|counter|timestamp|sequence|aliveCount/i.test(leaf))return -1;
    return (named(leaf)?2:0)+(r.returns?1:0);
}
function valueText(v){
    if(typeof v==='string')return JSON.stringify(v.slice(0,240))+(v.length>240?'…':'');
    return String(v);
}
class TurnFields {
    constructor(){
        this.items=new Map();
        this.sources=new Set();
        this.sequence=0;
        this.limited=false;
    }
    entry(path){
        if(path.length>512){this.limited=true;return null;}
        if(!this.items.has(path)){
            if(this.items.size>=MAX){this.limited=true;return null;}
            this.items.set(path,{path,seen:false,count:0,returns:0,time:0});
        }
        return this.items.get(path);
    }
    // Installed schema.e is a list of members named n. An enum's e is
    // a name -> number dictionary, not a second list of signal fields.
    describe(iface,fields){
        if(!fields || this.sources.has(iface))return;
        this.sources.add(iface);
        let visits=0;
        const walk=(path,schema,depth)=>{
            if(depth>DEPTH || ++visits>VISITS){this.limited=true;return;}
            const item=this.entry(path);
            if(!item || !schema)return;
            const members=Array.isArray(schema.e)?schema.e:schema.members;
            if(Array.isArray(members)){
                for(const member of members){
                    if(visits>=VISITS){this.limited=true;break;}
                    const name=member && (member.n || member.name);
                    if(name)walk(path+'.'+name,member.schema||member,depth+1);
                }
            }
        };
        for(const name of Object.keys(fields)){
            const path=iface+'.'+name, def=fields[name];
            if(!def || (iface!=='Light' && ROOTS.indexOf(path)<0 &&
                !/light|lamp|blink|indicat(eDirection|ors?$)|turnSignal/i.test(name)))continue;
            walk(path,def.schema||def,0);
            const r=this.items.get(path);
            if(r)r.access=[def.getter?'чтение':'',def.notifier||def.event?'подписка':'',def.setter?'запись':''].filter(Boolean).join(' · ')||'по схеме';
        }
    }
    reset(){
        for(const r of this.items.values()){
            r.seen=false;r.count=r.returns=r.time=0;
            delete r.first;delete r.last;delete r.previous;
        }
    }
    // Compare every leaf, including numeric zero and false. Repeated replies
    // do not increment the change count. Keep the last transition after a tap.
    observe(i,value,now){
        const matches=[];
        let visits=0;
        const walk=(path,v,depth)=>{
            if(depth>DEPTH || ++visits>VISITS){this.limited=true;return;}
            if(v!==null && typeof v==='object'){
                const keys=Object.keys(v);
                if(keys.length){
                    for(const k of keys){
                        if(visits>=VISITS){this.limited=true;break;}
                        walk(path+(Array.isArray(v)?'['+k+']':'.'+k),v[k],depth+1);
                    }
                    return;
                }
                v=Array.isArray(v)?'[]':'{}';
            }
            const r=this.entry(path);
            if(!r)return;
            if(typeof v==='string' && v.length>240)this.limited=true;
            const text=valueText(v);
            if(i===4 && matches.length<3 && named(path))matches.push(path.slice(ROOTS[i].length+1)+' = '+text);
            if(!r.seen){r.seen=true;r.first=r.last=text;return;}
            if(text===r.last)return;
            r.previous=r.last;
            r.last=text;
            r.count++;
            r.time=now;r.order=++this.sequence;
            if(text===r.first)r.returns++;
        };
        try{walk(ROOTS[i],value,0);}catch(e){this.limited=true;}
        return matches.join('  /  ').slice(0,180);
    }
    snapshot(){
        const all=Array.from(this.items.values(),r=>Object.assign({},r));
        const changed=all.filter(r=>r.count);
        changed.sort((a,b)=>rank(b)-rank(a) || b.order-a.order || b.count-a.count);
        return {all,changed,limited:this.limited,seen:all.filter(r=>r.seen).length};
    }
}
module.exports={TurnFields};
