'use strict';
// BMW GSZFB1 only. Catalog and validation procedure in apps/zf8hp/README.md.
// No transport, persistence, inference from neighbouring variants or endian guessing.
const index = '0F21D0';
const ids = Object.freeze(['6000', 'DA12', '413A', '4140']);
function decode(did, uds) {
    if (!ids.includes(did)) throw Error('GSZFB1: unexpected DID');
    const fail = error => ({ok:false, values:[], error});
    if (!uds || !uds.length) return fail('Нет ответа');
    if (!(Buffer.isBuffer(uds) || Array.isArray(uds)) ||
        !uds.every(v => Number.isInteger(v) && v >= 0 && v <= 255)) return fail('Формат ответа');
    const b = Buffer.from(uds);
    if (b.length === 3 && b[0] === 0x7f && b[1] === 0x22)
        return fail('NRC ' + b.toString('hex', 2).toUpperCase());
    if (b.length < 3 || b[0] !== 0x62 || b.readUInt16BE(1) !== parseInt(did,16))
        return fail('Другой ответ');
    const bytes = b.length - 3, size = did === '6000' ? 1 : did === 'DA12' ? 2 : 10;
    const raw = b.toString('hex',3,23).toUpperCase();
    const invalid = error => Object.assign(fail(error), {raw,bytes});
    if (bytes !== size) return invalid('Длина ' + bytes + ' вместо ' + size);
    const values = [];
    if (did === '6000') values.push(b.readUInt8(3) - 40);
    else for (let i=3; i<b.length; i+=2) values.push(b.readInt16BE(i));
    if (did === 'DA12' || did === '6000') {
        if (did === 'DA12') values[0] -= 48;
        // Same display window as Lab. Outside it keep the bytes for inspection only.
        if (values[0] < -40 || values[0] > 160) return invalid('Вне диапазона');
    }
    return {ok:true, values, raw, bytes, decoded:true};
}
module.exports = {index, ids, decode};
