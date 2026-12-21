'use strict';
// A single grant covers one diagnostic transaction, including its response.
// The coordinator never receives a command or chooses an ECU for us.
const net = require('net');
const fs = require('fs');
const socketPath = process.env.G32_DIAG_SOCKET || '/run/iteriodev-comfort/g32-diag.sock';
const marker = '/var/opt/iteriodev-comfort/current/arbiter.js';
let seen = false;
function exists(path) {
    try { fs.statSync(path); return true; } catch (e) { return e.code !== 'ENOENT'; }
}
function required() {
    if (!seen && (process.env.G32_DIAG_SOCKET || exists(socketPath) || exists(marker))) seen = true;
    return seen;
}
function clock() { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; }
const sizes = {'12:22:44be':5,'12:22:44bd':5,'12:22:44bf':7,'12:22:4b2f':7,
    '12:22:467e':7,'12:22:44bb':4,'18:22:6000':4,'12:01:42':4};
function key(ecu, sid, bytes) {
    if (!bytes || bytes.length > 2) return;
    const k = [ecu, sid].map(n => n.toString(16).padStart(2,'0')).join(':') + ':' + Buffer.from(bytes).toString('hex');
    return sizes[k] ? k : undefined;
}
function validData(k, data) {
    return !!sizes[k] && Array.isArray(data) && data.length === sizes[k] &&
        data.every(b => Number.isInteger(b) && b >= 0 && b <= 255) &&
        (k === '12:01:42' ? data[0] === 0x41 && data[1] === 0x42 :
            data[0] === 0x62 && data[1] * 256 + data[2] === parseInt(k.slice(6),16));
}
function error(reason) { return new Error('G32_QUEUE_' + String(reason || 'BUSY').toUpperCase().replace(/[^A-Z0-9_]/g,'_').slice(0,40)); }
function take(opts) {
    const priority = opts.priority || 'normal';
    if (!required() && priority !== 'lab') {
        return Promise.resolve({valid: () => true, release() {}, onRevoke() {}});
    }
    const wait = Math.max(0,Math.min(5000,opts.wait | 0));
    const ttl = Math.max(1,Math.min(30000,opts.ttl || 15000));
    const request = {v:1, op:'take', priority, wait, ttl};
    if (sizes[opts.key]) {
        request.key = opts.key;
        if (opts.age) request.age = Math.min(10000,opts.age);
    }
    let cancel;
    const pending = new Promise((resolve,reject) => {
        const sock = net.createConnection(socketPath);
        let timer, buffer = '', granted = false, revoked = false, closed = false, deadline = 0;
        const callbacks = [];
        function valid() { return granted && !revoked && !closed && clock() < deadline; }
        function revoke() {
            if (revoked) return;
            revoked = true;
            callbacks.splice(0).forEach(fn => { try { fn(); } catch (_) {} });
        }
        function abort(reason) {
            if (closed) return;
            closed = true;
            clearTimeout(timer);
            sock.destroy();
            if (granted) revoke();
            else reject(error(reason));
        }
        function release(data) {
            if (closed) return;
            const msg = {v:1,op:'done'};
            if (valid() && validData(request.key,data)) msg.data = data;
            closed = true;
            callbacks.length = 0;
            clearTimeout(timer);
            sock.end(JSON.stringify(msg) + '\n');
            sock.setTimeout(500, () => sock.destroy());
            sock.unref();
        }
        cancel = () => { if (!granted) abort('CANCELLED'); };
        timer = setTimeout(() => abort('TIMEOUT'), wait + 500);
        sock.on('error', e => abort(e.code || 'IO'));
        sock.on('close', () => abort('CLOSED'));
        sock.on('connect', () => { seen = true; sock.write(JSON.stringify(request) + '\n'); });
        sock.on('data', chunk => {
            if (closed) return;
            buffer += chunk.toString('utf8');
            if (buffer.length > 2048) return abort('PROTOCOL');
            let i;
            while (!closed && (i = buffer.indexOf('\n')) >= 0) {
                let r;
                try { r = JSON.parse(buffer.slice(0,i)); } catch (_) { return abort('PROTOCOL'); }
                buffer = buffer.slice(i+1);
                if (!r || r.v !== 1) return abort('PROTOCOL');
                if (granted && r.revoke === true) { revoke(); continue; }
                if (granted || r.ok !== true) return abort(r.reason || 'BUSY');
                if (r.data !== undefined && (!request.age || !validData(request.key,r.data) ||
                    !Number.isInteger(r.age) || r.age < 0 || r.age > request.age)) return abort('PROTOCOL');
                if (r.data !== undefined) {
                    // A cache hit owns no slot. The server closes immediately.
                    closed = true;
                    clearTimeout(timer);
                    sock.end();
                    resolve({data:r.data, age:r.age, valid:() => true, release() {}, onRevoke() {}});
                    return;
                }
                clearTimeout(timer);
                granted = true;
                deadline = clock() + ttl - Math.min(100, ttl / 10);
                timer = setTimeout(() => abort('EXPIRED'), ttl);
                resolve({valid,release,data:r.data,age:r.age,
                    onRevoke(fn) { if (!valid()) fn(); else callbacks.push(fn); }});
            }
        });
    });
    pending.cancel = () => { if (cancel) cancel(); };
    return pending;
}
module.exports = {take,required,key,error};
