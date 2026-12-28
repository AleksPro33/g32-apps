'use strict';
const M = require('./profile-model');
const BMW = require('./bmw');
const fs = require('fs'), path = require('path');

// Relative UI steps, not decibels. Bass, seven EQ bands, treble.
// The three banks are disjoint: choosing a seat never rewrites the EQ.
const genres = [
    ['Ровно',   [ 0, 0, 0, 0, 0, 0, 0, 0, 0]],
    ['Хип-хоп', [ 1, 3, 1,-1, 0, 1, 0, 1, 0]],
    ['Рок',     [ 0, 2, 0,-1, 0, 2, 1, 1, 0]],
    ['Поп',     [ 0, 1, 0,-1, 1, 2, 1, 1, 0]],
    ['Данс',    [ 0, 3, 1,-1,-1, 0, 1, 2, 0]],
    ['Клуб',    [ 1, 2, 2, 0,-1, 0, 1, 1, 0]],
    ['Софт',    [ 0, 1, 1, 0, 0, 0,-1,-2, 0]],
    ['Джаз',    [ 0, 1, 0, 1, 0, 1, 0, 1, 0]],
    ['Вокал',   [ 0,-2,-1, 0, 1, 2, 1, 0, 0]],
    ['Классика',[ 0, 0, 0, 0, 1, 0, 0, 1, 0]],
    ['Техно',   [ 0, 2, 1,-2, 0, 1, 2, 0, 0]],
    ['Ночь',    [-1,-2,-1, 0, 1, 1,-1,-2, 0]]
].map(([name, steps]) => {
    const values = {};
    M.controls.forEach((key,i) => { values[key] = steps[i]; });
    return {name, values};
});
const scenes = [
    ['Студия', null, 'Стерео без Surround', '#6ee5da'],
    ['Лаунж', -2, 'Минимум объёма', '#bd9bff'],
    ['Пляж', -1, 'Лёгкое окружение', '#ffbc73'],
    ['Концерт', 0, 'Средний уровень', '#ff8b89'],
    ['Кино', 1, 'Широкая сцена', '#80bfff'],
    ['Стадион', 2, 'Максимум объёма', '#9cde94']
].map(([name,level,hint,color]) => ({name,hint,color,values:level===null ?
    {surround:false} : {surround:true,surroundLevel:level}}));
// Optional venue voicings are absolute EQ targets. No accumulation on repeat taps.
const tones = [
    [ 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [ 0, 1, 2, 1, 0,-1,-1,-1, 0],
    [ 0, 1, 0,-1, 0, 1, 1, 2, 0],
    [ 0, 2, 0,-1, 1, 2, 1, 0, 0],
    [ 1, 2, 0,-1, 1, 2, 0, 0, 0],
    [ 0, 2, 1,-2, 0, 1, 1, 2, 0]
].map((steps,i)=>{
    const values={};
    M.controls.forEach((key,j)=>{values[key]=steps[j];});
    return {name:scenes[i].name,values};
});
const colors=genres.concat(tones.slice(1));
const seats = [
    ['Весь салон',0,0],['Водитель',-2,2],['Пассажир',2,2],['Спереди',0,4],['Сзади',0,-4]
].map(([name,balance,fader])=>({name,values:{balance,fader}}));
const keys = M.controls.concat(['balance','fader','surround','surroundLevel']);
// Dedicated quick switches, independent of user slots. UI steps, front-positive fader.
// Stereo leaves the inactive surround level untouched.
const hk = [
    ['Premium Sound', [2,3,1,-2,0,1,2,2,1], 1,2,0],
    ['Club Bass',     [3,4,2,-2,-1,1,2,3,1],0,0,1],
    ['Studio Hi-Fi',  [1,2,0,-1,0,1,1,2,0], 1,2,null]
].map(([name,steps,balance,fader,level])=>{
    const values={};
    M.controls.forEach((key,i)=>{values[key]=steps[i];});
    values.balance=balance;
    values.fader=fader;
    values.surround=level!==null;
    if(level!==null)values.surroundLevel=level;
    return {name,values};
});
const matches = (bank, values) => bank.find(p=>Object.keys(p.values).every(k=>p.values[k]===values[k]));
const available = (p, ticks) => !!p && Object.keys(p.values).every(k=>k in ticks);
const full = (v) => !!v && Object.keys(v).length===keys.length && keys.every(k=>k==='surround'?
    typeof v[k]==='boolean': Number.isInteger(v[k]) && Math.abs(v[k])<=(k==='surroundLevel'?2:10));
function toneValues(values) {
    const tone = {};
    M.controls.forEach(key => { tone[key] = values[key]; });
    return tone;
}
function quickMode(ticks) {
    if (full(ticks)) return 'full';
    return Object.keys(ticks).length === 12 && !('surround' in ticks) &&
        full(Object.assign({surround:false}, ticks)) ? 'tone' : null;
}
function validTone(values) {
    return values && Object.keys(values).length === M.controls.length &&
        M.controls.every(key => Number.isInteger(values[key]) && Math.abs(values[key]) <= 10);
}
class Memory {
    constructor(dir, kind) {
        const toneOnly = kind === true, partial = kind === 'partial';
        this.file=path.join(dir,toneOnly ? 'tone-before-v1.json' : partial ? 'studio-12-v1.json' : 'studio-v1.json');
        this.valid = toneOnly ? validTone : partial ? v => !!v && quickMode(v)==='tone' : full;
        this.keys = toneOnly ? /^before$/ : /^([123]|before)$/;
        this.partial=partial;
        this.slots={};
        this.slotProfiles={};
        try {
            const data=JSON.parse(fs.readFileSync(this.file,'utf8'));
            if(!data || data.schema!==1 || !data.slots || Array.isArray(data.slots) ||
                typeof data.slots!=='object' || Object.keys(data.slots).some(k=>!this.keys.test(k)||!this.valid(data.slots[k])))
                throw Error('Invalid Studio memory');
            // Version 1 slots remain pure sets of controls. Only a separate, valid
            // entry in the same atomic record authorizes a write to property 37.
            if (data.slotProfiles!==undefined) {
                const profiles=data.slotProfiles;
                if (!partial || !profiles || typeof profiles!=='object' || Array.isArray(profiles) ||
                    Object.keys(profiles).some(k=>!this.keys.test(k)||!data.slots[k]||!BMW.valid(profiles[k])))
                    throw Error('Invalid BMW profile in Studio memory');
                this.slotProfiles=profiles;
            }
            this.slots=data.slots;
        } catch(e) { if(e.code!=='ENOENT')throw e; }
    }
    save(key,values,profile) {
        if(!this.keys.test(key)||!this.valid(values))throw Error('Incomplete Studio memory');
        if(profile!==undefined && (!this.partial || !BMW.valid(profile)))throw Error('Invalid memory profile');
        const slots=Object.assign({},this.slots,{[key]:Object.assign({},values)});
        const slotProfiles=Object.assign({},this.slotProfiles);
        if(profile===undefined)delete slotProfiles[key];
        else slotProfiles[key]=profile;
        const record={schema:1,slots};
        if(Object.keys(slotProfiles).length)record.slotProfiles=slotProfiles;
        const temp=this.file+'.tmp', fd=fs.openSync(temp,'w',0o600);
        try {fs.writeFileSync(fd,JSON.stringify(record));fs.fsyncSync(fd);}
        finally {fs.closeSync(fd);}
        fs.renameSync(temp,this.file);
        this.slots=slots;
        this.slotProfiles=slotProfiles;
    }
}
module.exports={genres,tones,colors,scenes,seats,hk,keys,matches,available,full,quickMode,toneValues,Memory};
