'use strict';

// waze-on-cluster 0.17.1 and 0.18.5. Both endpoints send their initial status on
// connection. Applying a change and saving the confirmed geometry are separate.
const net = require('net');
const fs = require('fs');
// Package selected by Deploy. It can differ from the still-running process.
function installed(io) {
    try {
        const c = JSON.parse((io||fs).readFileSync('/var/opt/waze-on-cluster/current/component.json','utf8'));
        return c.id==='waze-on-cluster' && typeof c.version==='string' &&
            /^\d{1,4}\.\d{1,4}\.\d{1,6}$/.test(c.version) ? c.version : null;
    } catch (_) { return null; }
}
const profile = require('./hud-profile');
const PATH = '/dev/shm/waze-on-cluster/';
const TIMEOUT = 3000;
const MAX_LINE = 65536;
const CARDS = ['off', 'bottom', 'top'];
const THEMES = ['auto', 'day', 'night'];
const STATES = ['off', 'idle', 'starting', 'showing', 'frozen', 'error'];
const flag = n => n === 0 || n === 1;
const width = n => n === 0 || (Number.isInteger(n) && n >= 20 && n <= 85);
const offset = n => Number.isInteger(n) && Math.abs(n) <= 800;
const unavailable = 'Служба карт недоступна';
const protectedCard = 'Карточкой маневра управляет CarPlay';

// Strict allowlist. Construct a fresh wire object; never forward caller data.
function command(change) {
    if (!change || typeof change !== 'object' || Array.isArray(change)) return null;
    const keys = Object.keys(change).sort().join(',');
    const v = change[keys];
    if (keys === 'width,x,y' && Object.keys(change).length === 3 &&
        width(change.width) && offset(change.x) && offset(change.y)) {
        return { cmd:'hud', hud_width_pct:String(change.width), hud_x:String(change.x), hud_y:String(change.y) };
    }
    if ((keys === 'cluster' || keys === 'hud') && flag(v)) return { cmd:keys, on:String(v) };
    if (keys === 'card' && CARDS.includes(v)) return { cmd:'turn_card', mode:v };
    if (keys === 'theme' && THEMES.includes(v)) return { cmd:'carplay-view', colours:v };
    if (keys === 'g32_hud' && profile.valid(v)) return { cmd:'g32_hud', value:v };
    if (keys === 'g32_crop_x,g32_hud' && Object.keys(change).length===2 &&
            profile.crop(change.g32_hud,change.g32_crop_x)) {
        return {cmd:'g32_hud',value:change.g32_hud,crop_x:String(change.g32_crop_x)};
    }
    return null;
}

function create(notify) {
    const state = {
        ready:false, busy:false, patchReady:false, checking:false, canSave:false, error:'', hud:0, cluster:0, width:0, x:0, y:0,
        card:'off', carplayCard:false, theme:null, state:'', hudState:'', hosted:false, hudHosted:false,
        hasExtension:false, clusterLocked:false, waitingPhone:false, bmwRoute:false, cardBlocked:'',
        g32_hud:null, g32_ready:0, packageVersion:null
    };
    const channels = { ctl:null, patch:null };
    let pending = null;
    function read() { return Object.assign({}, state); }
    function publish() { if (notify) notify(read()); }
    function settle(error, reading) {
        const p = pending;
        pending = null;
        state.busy = false;
        state.checking = false;
        state.error = reading ? '' : error || '';
        if (p) {
            clearTimeout(p.timer);
            p.callback(error || null);
        }
        publish();
    }
    function drop(name) {
        const c = channels[name];
        channels[name] = null;
        if (c) {
            clearTimeout(c.timer);
            c.socket.destroy();
        }
    }
    function shutdown(reason) {
        drop('ctl');
        drop('patch');
        state.ready = false;
        state.patchReady = false;
        state.g32_hud = null;
        state.g32_crop_x = undefined;
        state.g32_ready = 0;
        state.canSave = false;
        state.theme = null;
        settle(reason);
    }
    function close() {
        if (channels.ctl || channels.patch || pending) {
            shutdown(pending ? 'Связь закрыта до подтверждения' : '');
        }
    }
    function fail(name, reason) {
        if (name === 'ctl') return shutdown(reason);
        // A missing colour control endpoint must not disable live map controls.
        drop('patch');
        state.patchReady = false;
        state.canSave = false;
        state.theme = null;
        if (pending && pending.name === 'patch') settle(reason);
        else publish();
    }
    function status(m) {
        if (m.ev !== 'status') return;
        if (m.reason === 'busy') return shutdown('Служба занята другим клиентом карт');
        if (m.state === 'unsupported') return shutdown('Служба не поддерживает эту машину');
        if (!STATES.includes(m.state) || !(STATES.includes(m.hud_state) || m.hud_state === 'disabled') ||
            !flag(m.hud) || !flag(m.cluster) || !width(m.hud_width_pct) ||
            !offset(m.hud_x) || !offset(m.hud_y) || !CARDS.includes(m.turn_card)) {
            return shutdown('Неверный ответ службы карт');
        }
        clearTimeout(channels.ctl.timer);
        Object.assign(state, {
            ready:true, state:m.state, hudState:m.hud_state, hud:m.hud, cluster:m.cluster,
            width:m.hud_width_pct, x:m.hud_x, y:m.hud_y, card:m.turn_card,
            // 0.18.5 reports turn_card=off when the phone owns the card. Any
            // turn_card write would clear that choice. Legacy reports omit the flag.
            carplayCard:m.carplay_card!==undefined && m.carplay_card!==0,
            g32_hud:profile.valid(m.g32_hud)?m.g32_hud:null,
            // A malformed extension cannot silently downgrade the live protocol.
            g32_crop_x:m.g32_crop_x===undefined?undefined:
                profile.crop(m.g32_hud,m.g32_crop_x)?m.g32_crop_x:null,
            g32_ready:m.g32_ready===1?1:0,
            hasExtension:m.g32_hud!==undefined||m.g32_ready!==undefined||m.g32_crop_x!==undefined,
            hudHosted:m.hud_hosted!==undefined&&m.hud_hosted!==0,
            clusterLocked:m.state==='starting'&&typeof m.reason==='string'&&/\bslot locked\b/.test(m.reason),
            waitingPhone:typeof m.page==='string'&&/^waiting for CarPlay\b/.test(m.page),
            hosted:m.hosted === 1, bmwRoute:m.bmw_route === 1,
            cardBlocked:typeof m.turn_card_blocked === 'string' ? m.turn_card_blocked : ''
        });
        if (pending && pending.name==='ctl' && pending.want.card && state.carplayCard)
            return settle(protectedCard);
        if (pending && pending.name==='ctl' && pending.want.g32_hud &&
            (!profile.allowed(state,pending.want.g32_hud)||!profile.sameProtocol(state,pending.want)))
            return settle('Окно G32 недоступно');
        if (pending && pending.want.width!==undefined && !profile.area(state)) {
            // A geometry reply after the HUD was taken away is not proof of placement.
            if(pending.name==='patch')return fail('patch','Показ HUD прерван. Проверьте сохранение');
            return settle('Настройка HUD сейчас недоступна');
        }
        if (pending && state.checking) {
            // First status on a new socket, never a delayed reply on the old one.
            const w = pending.want;
            if (matches(w)) return settle(null);
            const geometry = v => (v.width ? v.width + '%' : 'Авто') + '  X ' + v.x + '  Y ' + v.y;
            const message = 'Проверьте границы HUD. Запрошено ' + geometry(w) + ' · Получено ' + geometry(state);
            // The editor displays this discrepancy only while that reading is current.
            return settle(message, true);
        }
        if (pending && pending.name === 'ctl' && matches(pending.want)) settle(null);
        else publish();
    }
    function colours(m) {
        const reply = m.ev === 'carplay-view-reply';
        const waiting = pending && pending.name === 'patch';
        if (m.ev==='status') {
            state.patchReady = true;
            state.canSave=m.own_settings===false && !m.busy;
        }
        if (waiting && pending.replies && pending.replies[m.ev]) {
            if(m.refused==='profile')state.canSave=false;
            const expected=pending.replies[m.ev];
            if(m.ok!==true || !m.settings ||
               !Object.keys(expected).every(k=>m[k]===expected[k] && m.settings[k]===expected[k])){
                return fail('patch',m.refused==='profile'?'Отдельные профили водителей':'Сохранение не подтверждено');
            }
            delete pending.replies[m.ev];
            if(!Object.keys(pending.replies).length)settle(matches(pending.want)?null:'Карта изменилась во время записи');
            return;
        }
        if (m.ev === 'refused' && m.cmd === 'carplay-view' && waiting) {
            return settle('Служба отклонила смену темы');
        }
        if (m.ev !== 'status' && !(reply && waiting && !pending.replies)) return;
        if (reply && m.ok !== true) return settle('Смена темы отклонена');
        clearTimeout(channels.patch.timer);
        const v = m.carplay_view;
        state.theme = v && v.supported === true && THEMES.includes(v.colours) ? v.colours : null;
        // Broadcast status alone does not confirm that our choice was saved.
        if (reply) settle(matches(pending.want) ? null : 'Тема не подтверждена');
        else publish();
    }
    function connect(name) {
        const reason = name === 'ctl' ? unavailable : 'Нет связи с настройками карт';
        let socket;
        try { socket = net.createConnection(PATH + name + '.sock'); }
        catch (_) { fail(name, reason); return; }
        const channel = { socket:socket, timer:null };
        channels[name] = channel;
        const lost = () => {
            if (channels[name] === channel) fail(name, reason);
        };
        channel.timer = setTimeout(lost, TIMEOUT);
        socket.on('error', lost);
        socket.on('end', lost);
        socket.on('close', lost);
        socket.setEncoding('utf8');
        let buf = '';
        socket.on('data', chunk => {
            if (channels[name] !== channel) return;
            buf += chunk;
            while (channels[name] === channel) {
                const end = buf.indexOf('\n');
                if (end > MAX_LINE || (end < 0 && buf.length > MAX_LINE)) return lost();
                if (end < 0) return;
                const line = buf.slice(0, end);
                buf = buf.slice(end + 1);
                if (!line.trim()) continue;
                let m;
                try { m = JSON.parse(line); } catch (_) { return lost(); }
                if (!m || typeof m.ev !== 'string') return lost();
                if (name === 'ctl') status(m);
                else colours(m);
            }
        });
    }
    function open() {
        if (channels.ctl || pending) return;
        state.packageVersion = installed();
        state.error = '';
        connect('ctl');
        if (channels.ctl) connect('patch');
    }
    function matches(want) { return Object.keys(want).every(k => state[k] === want[k]); }
    function apply(change, callback) {
        const done = typeof callback === 'function' ? callback : function () {};
        if (pending) return done('Дождитесь ответа службы');
        if (!state.ready) return done(state.error || unavailable);
        const wire = command(change);
        if (!wire) return done('Недопустимая настройка');
        if(wire.cmd==='turn_card'&&state.carplayCard)return done(protectedCard);
        if(wire.cmd==='g32_hud'&&(!profile.allowed(state,wire.value)||!profile.sameProtocol(state,change)))
            return done('Окно G32 недоступно');
        if(wire.cmd==='hud'&&wire.hud_width_pct!==undefined&&!profile.area(state))
            return done('Настройка размера HUD недоступна');
        const name = wire.cmd === 'carplay-view' ? 'patch' : 'ctl';
        if (name === 'patch' && !state.theme) return done('Тема CarPlay недоступна');
        if (wire.cmd === 'hud' && wire.on !== '0' && state.hudState === 'disabled') {
            return done('Проекция заблокирована службой');
        }
        // Unchanged settings generate no render status, and writing the same
        // card mode would unnecessarily replace the service's default.
        if (matches(change)) { state.error = ''; return done(null); }
        const request = { name:name, want:Object.assign({}, change), callback:done };
        pending = request;
        state.busy = true;
        state.error = '';
        request.timer = setTimeout(() => {
            // Never reuse a channel with an unacknowledged request. Its late
            // response cannot be correlated with a subsequent request.
            if (pending !== request) return;
            if (name==='ctl' && request.want.width!==undefined) {
                // Engine may clamp position to the edge of the live map. It suppresses
                // duplicate status frames. Reconnect once for a fresh read, never resend.
                drop('ctl');
                state.ready=false;
                state.checking=true;
                request.timer=setTimeout(()=>{
                    if (pending===request) connect('ctl');
                },150);
                publish();
            } else fail(name, 'Нет подтверждения от службы');
        }, TIMEOUT);
        try { channels[name].socket.write(JSON.stringify(wire) + '\n'); }
        catch (_) { return fail(name, 'Команда не отправлена'); }
        if (pending === request) publish();
    }
    // The documented shared-settings protocol refuses writes if any driver
    // has personal map settings. Never send profile ids or change ownership.
    function save(group,done){
        if(pending||!state.ready||!state.canSave||!channels.patch)return done('Сохранение недоступно');
        const replies=Object.create(null), want={};
        const commands=[];
        function add(cmd,args,expected){
            commands.push(Object.assign({cmd:cmd},args));
            replies[cmd+'-reply']=expected;
        }
        if(group==='area'&&profile.area(state)){
            Object.assign(want,{width:state.width,x:state.x,y:state.y});
            add('hud-size',{hud_width_pct:state.width},{hud_width_pct:state.width});
            add('hud-pos',{hud_x:state.x,hud_y:state.y},{hud_offset_x:state.x,hud_offset_y:state.y});
        }else if(group==='cluster'||group==='hud'){
            want[group]=state[group];
            add(group,{on:state[group]},want);
        }else return done('Недоступная настройка');
        const req={name:'patch',want:want,replies:replies,callback:done};
        pending=req;
        state.busy=true;
        state.error='';
        req.timer=setTimeout(()=>{
            if(pending===req)fail('patch','Сохранение не подтверждено');
        },TIMEOUT);
        try{channels.patch.socket.write(commands.map(c=>JSON.stringify(c)).join('\n')+'\n');}
        catch(_){return fail('patch','Ошибка сохранения');}
        if(pending===req)publish();
    }
    return { open:open, close:close, read:read, apply:apply, save:save };
}

module.exports = { create:create, installed:installed };
