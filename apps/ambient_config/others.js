'use strict';
/**
 * others.js - another ambient light app's service running beside this app. IterioDev's Comfort tool (the service
 * behind his Ambient Light and Seats apps, github.com/IterioDev/car-apps) writes the same light modules through the
 * body controller, with its own colours every 2 minutes - but only while its own ambient colour or its drive-mode
 * colours are on (its data.json "ambient": on / modes.on). Its control socket is there exactly while it runs (systemd
 * RuntimeDirectory), and apps can see it (his apps connect to it).
 *
 * Comfort running for the seats alone (its ambient off) leaves the lights to this app: o.comfort is true only while
 * Comfort runs AND its ambient is on, or its settings cannot be read (then, as before, this app stands aside). Its
 * data.json is read, not its socket: a connection makes it ask the seat modules again, and its last client leaving
 * stops a seat move.
 *
 *   const o = new Others({ log }); o.start();
 *   o.comfort -> true while Comfort runs with its ambient on        o.running -> Comfort runs at all
 *   o.on('change', fn)
 */
const EventEmitter = require('events');
const fs = require('fs');

const COMFORT_SOCK = process.env.MGU_AMBIENT_COMFORT || '/run/iteriodev-comfort/ctl.sock';
const COMFORT_DATA = process.env.MGU_AMBIENT_COMFORT_DATA || '/var/opt/iteriodev-comfort/data.json';
// Passive only. Never open ctl.sock: connects probe missing seat axes and
// disconnecting the last client can stop a seat move on Comfort 0.6.13.
// Comfort commits data.json after two quiet seconds, so this is not live BDC data.
const EVERY_MS = 1000;
const COMFORT_STATUS = require('path').join(require('path').dirname(COMFORT_SOCK),'ambient-status.json');
// A configured profile can be inactive in the current driving mode.
function ownership() {
    try {
        const s=JSON.parse(fs.readFileSync(COMFORT_STATUS,'utf8'));
        const age=Date.now()-s.at;
        if (s.v!==1 || !Number.isSafeInteger(s.at) || age<0 || age>=3000 ||
            typeof s.configured!=='boolean'||typeof s.owns!=='boolean') return 'uncertain';
        return s.owns?'owner':s.configured?'profile':'seats';
    } catch(e) { return e.code==='ENOENT'?null:'uncertain'; }
}

class Others extends EventEmitter {
    constructor(o) {
        super();
        this.log = o && o.log; this.comfort = false; this._timer = null;
        this.status = 'absent';
        this.checkedAt = null;
    }

    start() {
        this.check();
        if (!this._timer) this._timer = setInterval(() => this.check(), EVERY_MS);
        return this;
    }

    stop() { clearInterval(this._timer); this._timer=null; }

    /** Comfort's ambient: true (on: its colour or its drive-mode colours), false (off), null (cannot be read) */
    static lightsOn(previouslyBlocked) {
        try {
            const data = JSON.parse(fs.readFileSync(COMFORT_DATA, 'utf8'));
            if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
            const a = data.ambient;
            if (a === undefined) return previouslyBlocked ? null : false;
            if (!a || typeof a !== 'object' || Array.isArray(a) ||
                typeof a.on !== 'boolean' || (a.modes !== undefined &&
                (!a.modes || typeof a.modes.on !== 'boolean'))) return null;
            return a.on === true || !!(a.modes && a.modes.on === true);
        } catch (e) { return e.code === 'ENOENT' && !previouslyBlocked ? false : null; }
    }

    check() {
        let running = false, failed = false;
        try { running = fs.statSync(COMFORT_SOCK).isSocket(); } catch (e) { failed = e.code !== 'ENOENT'; }
        const live = running ? ownership() : null;
        if(live)this.sawOwner=true;
        const lost = running && !live && this.sawOwner;
        const lights = failed || lost || live==='uncertain' ? null :
            live ? live==='owner' : running ? Others.lightsOn(this.comfort) : false;
        const on = lights !== false;
        const status = failed ? 'socket' : !running ? 'absent' : lost?'uncertain':live?live:lights === null ? 'unreadable' :
            lights ? 'colours' : 'seats';
        const changed = status !== this.status;
        this.status = status;
        this.checkedAt = Date.now();
        if (failed && changed && this.log) this.log.warn('Comfort service status unavailable');
        if (!failed && running !== this.running && this.log) {
            if (running) this.log.info('IterioDev\'s Comfort tool is running');
            else if (this.running !== undefined) this.log.info('IterioDev\'s Comfort tool is no longer running');
        }
        this.running = running;
        if (on === this.comfort) {
            if (changed) this.emit('status');
            return;
        }
        this.comfort = on;
        if (this.log) {
            if (on) this.log.warn(lights === null
                ? 'Comfort ambient status cannot be read, suspending colour control'
                : 'IterioDev\'s Comfort tool writes the ambient lights (its own colour or its drive-mode colours are on), so the colours jump between the two apps');
            else this.log.info('IterioDev\'s Comfort tool no longer writes the ambient lights');
        }
        this.emit('change');
    }
}

function description(status) {
    switch(status){
    case 'socket': return 'Статус Comfort недоступен';
    case 'uncertain': return 'Нет свежего статуса Comfort';
    case 'owner': return 'Цветом управляет Comfort';
    case 'profile': return 'Профиль Comfort сейчас неактивен';
    case 'unreadable': return 'Не прочитаны цвета Comfort';
    case 'colours': return 'В Comfort включены цвета';
    case 'seats': return 'Comfort · цвета выключены';
    default: return 'Сокет Comfort не найден';
    }
}
module.exports = { Others, COMFORT_SOCK, COMFORT_DATA, COMFORT_STATUS, description };
