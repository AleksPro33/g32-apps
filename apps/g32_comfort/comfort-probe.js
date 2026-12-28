'use strict';
// Legacy service sends cached status on accept. Only an explicit user check
// on a supporting service asks for a fresh read via the shared queue.
const net = require('net');
const SOCKET = '/run/iteriodev-comfort/ctl.sock';
const AXES = ['SLV','SHV','LNV','SNV','KHV','STV','LBV','LKV'];
const LIMIT = 65536, TIMEOUT = 1500, RETRY = 5000, CACHE_RETRY = 1000, TTL = 300000;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (obj,key) => Object.prototype.hasOwnProperty.call(obj,key);

function side(seats, key) {
    const found = seats.found[key];
    const axes = seats.axes[key];
    const pos = seats.pos[key];
    const hall = seats.hall[key];
    if (!Array.isArray(axes) || !object(pos) || typeof hall !== 'boolean' || found === undefined)
        return {state:'invalid'};
    if (found !== 'ok') {
        if (found === null) return {state:'waiting'};
        if (found === 'no answer') return {state:'silent'};
        if (found === 'no motors') return {state:'empty'};
        return {state:'error'};
    }
    if (!axes.length || axes.length > AXES.length || new Set(axes).size !== axes.length ||
        axes.some(a => AXES.indexOf(a) < 0)) return {state:'invalid'};
    // The service lists either the axes reporting positions or (only if none
    // have positions) its motor inventory. A counter is not a travel percentage.
    const drives = {};
    for (const code of axes) {
        if (hall) {
            const n = pos[code];
            if (!Number.isInteger(n) || n < 8192 || n > 57344) return {state:'invalid'};
            drives[code] = n;
        } else {
            if (own(pos,code)) return {state:'invalid'};
            drives[code] = null;
        }
    }
    if (Object.keys(pos).some(a => !own(drives,a))) return {state:'invalid'};
    const samples={};
    if(seats.g32Guard===1){
        const times=(seats.sampleAt||{})[key]||{},errors=(seats.sampleError||{})[key]||{};
        for(const code of axes){
            const at=times[code];
            samples[code]={at:Number.isSafeInteger(at)&&at>0&&at<=Date.now()?at:null,error:!!errors[code]};
        }
    }
    return {state:'ok',drives,samples};
}
function isolated(s) {
    const f=s.failed;
    return s.g32Guard===1&&s.g32JogAck===1&&s.g32Refusal===1&&s.stopUnconfirmed===false&&
        !!f&&f.isolated===true&&f.moveNrc===0x22&&['driver','passenger'].includes(f.seat)&&
        AXES.includes(f.axis)&&[1,-1].includes(f.dir);
}
function decode(line) {
    const msg = JSON.parse(line);
    if (!object(msg) || !object(msg.state) || !object(msg.state.seats)) return {state:'invalid'};
    const s = msg.state.seats;
    if (s.moving || s.job) return {state:'busy'};
    if (typeof msg.state.parked !== 'boolean') return {state:'invalid'};
    if (s.moving !== null || s.job !== null || ![s.axes,s.pos,s.hall,s.found].every(object))
        return {state:'invalid'};
    const sides = ['driver','passenger'].map(key => side(s,key));
    if (sides.every(d => d.state === 'invalid')) return {state:'invalid'};
    const inhibit=s.failed||s.stopUnconfirmed?'fault':s.roomOut||(s.pre&&(s.pre.driver||s.pre.passenger))?'returning':null;
    const memory=s.g32Guard===1&&s.seatMemory===true&&typeof s.stationary==='boolean'&&typeof s.stopUnconfirmed==='boolean';
    const support=!memory?'basic':s.g32Exit!==1||s.g32Room!==1?'memory':
        s.occupancySchema===false?'schema':typeof s.passengerEmpty!=='boolean'?'unknown':s.passengerEmpty?'empty':'occupied';
    const quiet=s.g32Guard===1&&s.g32JogAck===1&&s.stopUnconfirmed===false&&
        s.jobSeat===null&&s.roomOut===false&&!!s.pre&&s.pre.driver===false&&s.pre.passenger===false;
    return {state:'snapshot',sides,inhibit,support,wheel:s.wheel === true,
        scopedIdle:quiet&&s.failed===null,manualRefusal:quiet&&isolated(s)?s.failed:null,
        exitInfo:!!s.exit && (typeof s.exit.driver === 'boolean' || typeof s.exit.passenger === 'boolean')};
}
function failure(e) {
    const code = e && e.code;
    if (code === 'EACCES' || code === 'EPERM') return {state:'denied'};
    if (code === 'ENOENT' || code === 'ECONNREFUSED') return {state:'offline'};
    return {state:'lost'};
}
function create(changed, connect, clock) {
    const open = connect || (path => net.createConnection(path));
    const now = clock || Date.now;
    let active = null, result = {state:'idle'}, stamp = null, last = null, lastRefresh = null;
    function close() {
        const job = active;
        active = null;
        if (job) {
            clearTimeout(job.timer);
            if (job.sock) job.sock.destroy();
        }
    }
    function clear() { close(); result = {state:'idle'}; stamp = null; }
    function snapshot() {
        const t = now();
        if (stamp !== null && (t < stamp || t-stamp >= TTL)) {
            // Drop old positions. Only a normal expiry may trigger a passive
            // reconnect. Clock rollback, faults and pending returns may not.
            const renewable=t>=stamp&&result.state==='snapshot'&&(!result.inhibit||!!result.manualRefusal)&&
                result.sides.every(s=>s.state==='ok'&&!Object.keys(s.samples).some(k=>s.samples[k].error));
            stamp = null;
            result = {state:'expired',renewable};
        }
        const wait = lastRefresh === null ? 0 : Math.max(0, Math.ceil((RETRY-(t-lastRefresh))/1000));
        return Object.assign({age:stamp === null ? null : Math.floor((t-stamp)/1000),wait},result);
    }
    function start(refresh) {
        const t = now();
        if (active) return false;
        if (refresh === true && snapshot().wait) return false;
        if (refresh !== true && last !== null && t - last < CACHE_RETRY) return false;
        last = t;
        if (refresh === true) lastRefresh = t;
        stamp = null;
        result = {state:'reading'};
        const job = active = {sock:null,timer:null};
        function finish(value) {
            if (active !== job) return;
            close();
            result = value;
            if (value.state === 'snapshot') stamp = now();
            changed();
        }
        try {
            const socket = job.sock = open(SOCKET);
            let line = '';
            job.timer = setTimeout(() => finish({state:'timeout'}), TIMEOUT);
            socket.on('error', e => finish(failure(e)));
            socket.on('end', () => finish({state:'lost'}));
            socket.on('close', () => finish({state:'lost'}));
            socket.setEncoding('utf8');
            socket.on('data', chunk => {
                if (active !== job) return;
                line+=chunk;
                while(active===job){
                    const end=line.indexOf('\n');
                    if((end<0?line.length:end)>LIMIT)return finish({state:'invalid'});
                    if(end<0)return;
                    const frame=line.slice(0,end);
                    line=line.slice(end+1);
                    try{
                        const msg=JSON.parse(frame);
                        if(job.requested){
                            if(!msg.axesRead)continue; // unrelated status broadcast
                            if(msg.axesRead!=='ok')return finish({state:['busy','stationary'].includes(msg.axesRead)?msg.axesRead:'unavailable'});
                        }else if(refresh===true&&msg.state&&msg.state.seats&&msg.state.seats.g32ReadAxes===1){
                            const s=msg.state.seats;
                            if(s.moving||s.job||s.stopUnconfirmed)return finish({state:'busy'});
                            if(s.stationary!==true)return finish({state:'stationary'});
                            job.requested=true;
                            clearTimeout(job.timer);
                            job.timer=setTimeout(()=>finish({state:'timeout'}),7000);
                            socket.write('{"op":"readAxesG32"}\n');
                            continue;
                        }
                        return finish(decode(frame));
                    }catch(_){return finish({state:'invalid'});}
                }
            });
        } catch (e) { finish(failure(e)); }
        return true;
    }
    return {start,clear,snapshot};
}
module.exports = {create,AXES,SOCKET,side,isolated};
