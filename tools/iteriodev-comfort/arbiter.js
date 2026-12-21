'use strict';
// Local leases only. A peer can never ask Comfort to execute or relay a command.
const fs = require('fs'), net = require('net');
const priorities = ['interactive', 'normal', 'recorder', 'lab'];
const lengths = new Map([
    ['12:22:44be', 5], ['12:22:44bd', 5], ['12:22:44bf', 7], ['12:22:4b2f', 7],
    ['12:22:467e', 7], ['12:22:44bb', 4], ['18:22:6000', 4], ['12:01:42', 4]
]);
function now() {
    const t = process.hrtime();
    return t[0] * 1000 + Math.floor(t[1] / 1e6);
}
const uint = (x, max) => Number.isInteger(x) && x >= 0 && x <= max;
function valid(key, data) {
    if (!Array.isArray(data) || data.length !== lengths.get(key) || !data.every(x => uint(x, 255))) return false;
    if (key === '12:01:42') {
        const mv = data[2] * 256 + data[3];
        return data[0] === 0x41 && data[1] === 0x42 && mv >= 5000 && mv <= 20000;
    }
    if (data[0] !== 0x62 || data[1] * 256 + data[2] !== parseInt(key.slice(6), 16)) return false;
    if (key === '18:22:6000') return data[3] <= 200;
    if (key === '12:22:44bb') return data[3] <= 6;
    return data.slice(3).some(x => x !== 255);
}

function create(options) {
    const busy = options.busy, log = options.log || (() => {});
    const queue = [], peers = new Set(), cache = new Map();
    let owner = null, retry = null, closed = false, labAfter = 0;
    const frame = value => JSON.stringify(Object.assign({ v: 1 }, value)) + '\n';

    function finish(p, reply) {
        if (!peers.delete(p)) return;
        clearTimeout(p.timer);
        const i = queue.indexOf(p);
        if (i !== -1) queue.splice(i, 1);
        if (!p.socket.destroyed) {
            if (reply) p.socket.end(frame(reply));
            else p.socket.end();
            // The peer must not keep an idle half-open descriptor indefinitely.
            p.socket.setTimeout(1000, () => p.socket.destroy());
        }
        if (owner === p) {
            // A foreground transaction may span several single-request leases.
            if (p.rank === 0) {
                labAfter = now() + 2000;
                queue.slice().forEach(q => { if (q.rank === 3) refuse(q, 'busy'); });
            }
            owner = null;
            if (!closed && options.wake) options.wake();
            pump();
        }
    }
    const refuse = (p, reason) => finish(p, { ok: false, reason });
    function interrupt() {
        // Withhold all further leases until the old holder finishes or times out.
        if (owner && !owner.revoked) {
            owner.revoked = true;
            owner.socket.write(frame({ revoke: true }));
        }
    }
    function invalidate() {
        cache.clear();
        interrupt();
        queue.slice().forEach(p => refuse(p, 'offline'));
    }
    function pump() {
        clearTimeout(retry);
        retry = null;
        while (!closed && !owner && queue.length) {
            if (busy()) {
                // A seat movement may finish without another UDS event.
                retry = setTimeout(pump, 25);
                return;
            }
            const t = now();
            let p = queue[0];
            // FIFO per class. Once Lab has waited 250 ms, newer recorder samples
            // cannot overtake it. Interactive and normal work always go first.
            const rank = q => q.rank === 3 && t - q.start >= 250 ? 2 : q.rank;
            for (const q of queue) if (rank(q) < rank(p)) p = q;
            queue.splice(queue.indexOf(p), 1);
            if (p.socket.destroyed) { finish(p); continue; }
            if (p.wait && t - p.start >= p.wait) { refuse(p, 'timeout'); continue; }
            const hit = cache.get(p.key);
            if (p.age && hit && t - hit.at <= p.age) {
                finish(p, { ok: true, data: hit.data, age: t - hit.at });
                continue;
            }
            if (hit) cache.delete(p.key); // a failed new read cannot renew the previous sample
            clearTimeout(p.timer);
            owner = p;
            p.expires = t + p.ttl;
            p.timer = setTimeout(() => {
                if (owner === p) { interrupt(); finish(p); }
            }, p.ttl);
            p.socket.write(frame({ ok: true }));
        }
    }

    function receive(p, r) {
        if (!r || typeof r !== 'object') return refuse(p, 'invalid');
        if (owner === p) {
            if (r.op !== 'done' || (r.v !== undefined && r.v !== 1)) return refuse(p, 'invalid');
            const t = now();
            if (p.key && !p.revoked && t < p.expires && valid(p.key, r.data))
                cache.set(p.key, { data: r.data, at: t });
            finish(p);
            return;
        }
        const rank = priorities.indexOf(r.priority);
        const key = typeof r.key === 'string' ? r.key.toLowerCase() : undefined;
        if (p.start !== undefined || r.v !== 1 || r.op !== 'take' || rank < 0 ||
            !uint(r.wait, 5000) || !uint(r.ttl, 30000) || !r.ttl ||
            (r.key !== undefined && !lengths.has(key)) ||
            (r.age !== undefined && !uint(r.age, Number.MAX_SAFE_INTEGER))) return refuse(p, 'invalid');
        if (rank === 3 && now() < labAfter) return refuse(p, 'busy');
        if (queue.length >= 24) return refuse(p, 'full');
        clearTimeout(p.timer);
        Object.assign(p, { start: now(), rank, key, age: Math.min(r.age || 0, 10000), wait: r.wait, ttl: r.ttl });
        queue.push(p);
        pump();
        if (queue.indexOf(p) === -1) return;
        if (!p.wait) return refuse(p, 'busy');
        p.timer = setTimeout(() => refuse(p, 'timeout'), p.wait);
    }

    const server = net.createServer(socket => {
        let line = '';
        const p = { socket };
        const drop = () => finish(p);
        peers.add(p);
        socket.on('error', drop).on('close', drop).on('end', drop);
        if (closed || peers.size > 32) return refuse(p, 'full');
        p.timer = setTimeout(() => refuse(p, 'timeout'), 1000);
        socket.on('data', chunk => {
            if (!peers.has(p)) return;
            if (line.length + chunk.length > 512) return refuse(p, 'invalid');
            line += chunk.toString('latin1');
            const n = line.indexOf('\n');
            if (n < 0) return;
            if (n !== line.length - 1) return refuse(p, 'invalid');
            let request;
            try { request = JSON.parse(line); } catch (_) { return refuse(p, 'invalid'); }
            line = '';
            receive(p, request);
        });
    });
    const report = e => log('diagnostic socket: ' + e.message);
    server.on('error', report);
    function listen(path) {
        const bind = () => {
            if (closed) return;
            server.listen(path, () => {
                try { fs.chmodSync(path, 0o666); } catch (e) { report(e); }
            });
        };
        // A live instance owns its socket. Only replace a stale socket after
        // ECONNREFUSED, never a regular file, symlink or another listener.
        try {
            const old = fs.lstatSync(path);
            if (!old.isSocket()) return report(Error('path occupied'));
            const probe = net.connect(path);
            probe.on('connect', () => { probe.destroy(); report(Error('already running')); });
            probe.on('error', e => {
                if (closed || e.code !== 'ECONNREFUSED') return report(e);
                try {
                    const stat = fs.lstatSync(path);
                    if (!stat.isSocket() || stat.ino !== old.ino || stat.dev !== old.dev) return report(e);
                    fs.unlinkSync(path);
                    bind();
                } catch (err) { report(err); }
            });
        } catch (e) {
            if (e.code === 'ENOENT') bind();
            else report(e);
        }
        return server;
    }
    function close() {
        closed = true;
        clearTimeout(retry);
        invalidate();
        peers.forEach(p => finish(p));
        server.close();
    }
    return { listen, close, interrupt, invalidate, pump, active: () => !!owner };
}
module.exports = { create };
