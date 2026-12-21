'use strict';
const queue = require('./g32-queue');
function checkGrant(link, opts) {
    if (!opts.grant.valid()) throw queue.error('revoked');
    if (opts.current && !opts.current()) throw queue.error('cancelled');
    if (!link.available || (link.parked && link.parked())) throw queue.error('offline');
}

async function transaction(link, target, sid, data, opts, accept, run) {
    const background = link.signals.g32Background === true;
    if (!background && !queue.required()) return run(opts);
    const interactive = link.interactive || target === 0xDF || (sid !== 1 && sid !== 0x22);
    const ticket = queue.take({
        priority: background ? 'lab' : interactive ? 'interactive' : 'normal',
        wait: background ? 0 : interactive ? 5000 : 1500,
        ttl: background ? 5500 : 30000,
        key: queue.key(target, sid, data), age: background ? 750 : 0
    });
    // ReadOnlyDiag serializes its own requests. Drop a queued one on hide.
    let grant;
    link.pendingTicket = ticket;
    try { grant = await ticket; }
    finally { if (link.pendingTicket === ticket) link.pendingTicket = null; }
    let result;
    try {
        const guarded = Object.assign({}, opts, {grant});
        checkGrant(link, guarded);
        if (grant.data) {
            if (accept && !accept(grant.data)) throw queue.error('protocol');
            Object.defineProperty(grant.data, 'g32Age', {value: grant.age});
            return grant.data;
        }
        const reply = await run(guarded);
        checkGrant(link, guarded);
        result = reply;
        return reply;
    } finally { grant.release(result); }
}

function endpoint(link,opts) {
    // The native API may dispatch on a later tick. Check both boundaries.
    const proxy = link.p;
    let endpoint = proxy;
    if (opts && opts.grant) {
        checkGrant(link, opts);
        endpoint = {callMethod: (...args) => {
            checkGrant(link, opts);
            if (link.p !== proxy) throw queue.error('offline');
            return proxy.callMethod(...args);
        }};
    }
    return endpoint;
}
module.exports = {transaction, endpoint};
