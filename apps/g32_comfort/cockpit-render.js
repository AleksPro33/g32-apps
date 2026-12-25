'use strict';
// Adapter for mgu-render/1 (native dialect) pixel images in g32_comfort.
// Strictly ES2017 (Node 8.7.0 compatible).
//
// Why this exists:
//   kit/runtime/renderd.js skips uploading images when gpu.native === true and
//   kit/runtime/record.js encodes OP.IMAGE as [OP.IMAGE, id, ver, x, y, w, h]
//   (upstream layout), whereas mgu-render/1 expects MI_IMAGE (msg type 10,
//   premultiplied RGBA) and OP.IMAGE as [OP.IMAGE, x, y, w, h, radius, id].
//
// Offline playback (record.play) and upstream dialect remain untouched because
// wire() copies the word array and wraps the frame object without mutating it.
const record = require('./kit/record');
const OP = record.OP;
const MI_IMAGE = 10;
const MAX_IMG_SIDE = 1024;
const clients = new WeakSet();

function premultiplyRgba(src, dst, offset) {
    for (let i = 0; i < src.length; i += 4) {
        const a = src[i + 3];
        if (a === 255) {
            dst[offset + i] = src[i];
            dst[offset + i + 1] = src[i + 1];
            dst[offset + i + 2] = src[i + 2];
            dst[offset + i + 3] = 255;
        } else if (a === 0) {
            dst[offset + i] = 0;
            dst[offset + i + 1] = 0;
            dst[offset + i + 2] = 0;
            dst[offset + i + 3] = 0;
        } else {
            dst[offset + i] = Math.min(255, ((src[i] * a + 127) / 255) | 0);
            dst[offset + i + 1] = Math.min(255, ((src[i + 1] * a + 127) / 255) | 0);
            dst[offset + i + 2] = Math.min(255, ((src[i + 2] * a + 127) / 255) | 0);
            dst[offset + i + 3] = a;
        }
    }
}

function upload(gpu, id) {
    const im = record.imageById.get(id);
    if (!im || !im.data) return false;
    if (im.w < 1 || im.h < 1 || im.w > MAX_IMG_SIDE || im.h > MAX_IMG_SIDE) return false;
    if (im.data.length !== im.w * im.h * 4) return false;
    if (gpu.sent.image.get(id) === im.ver) return true;
    const len = im.data.length;
    const packet = Buffer.allocUnsafe(20 + len);
    packet.writeUInt32LE(MI_IMAGE, 0);
    packet.writeUInt32LE(12 + len, 4);
    packet.writeUInt32LE(id >>> 0, 8);
    packet.writeUInt32LE(im.w >>> 0, 12);
    packet.writeUInt32LE(im.h >>> 0, 16);
    premultiplyRgba(im.data, packet, 20);
    gpu._write(packet);
    gpu.sent.image.set(id, im.ver);
    return true;
}

function rewriteImageOps(words) {
    const out = new Uint32Array(words);
    const found = new Set();
    const n = out.length;
    let i = 0;
    while (i < n) {
        const op = out[i++];
        switch (op) {
        case OP.CLEAR:
            i += 1;
            break;
        case OP.RECT:
            i += 5;
            break;
        case OP.GRAD:
            if (i + 5 > n) return { words: out, images: found };
            i += 5 + out[i + 4] * 2;
            break;
        case OP.RRECT:
            i += 6;
            break;
        case OP.RSTROKE:
            i += 7;
            break;
        case OP.CARD:
            if (i + 6 > n) return { words: out, images: found };
            i += 6 + out[i + 5] * 2;
            break;
        case OP.RAMPRECT:
            i += 8;
            break;
        case OP.ARC:
            i += 11;
            break;
        case OP.LINE:
            i += 6;
            break;
        case OP.TRIS:
            if (i + 1 > n) return { words: out, images: found };
            i += 1 + out[i] * 9;
            break;
        case OP.GLYPHS:
            if (i + 3 > n) return { words: out, images: found };
            i += 3 + out[i + 2] * 8;
            break;
        case OP.LAYER:
            i += 3;
            break;
        case OP.CLIP:
            i += 4;
            break;
        case OP.NOCLIP:
            break;
        case OP.QUAD:
            i += 9;
            break;
        case OP.ALPHA:
            i += 1;
            break;
        case OP.XF:
            i += 3;
            break;
        case OP.IMAGE:
            if (i + 6 > n) return { words: out, images: found };
            {
                const id = out[i];
                const x = out[i + 2];
                const y = out[i + 3];
                const w = out[i + 4];
                const h = out[i + 5];
                out[i] = x;
                out[i + 1] = y;
                out[i + 2] = w;
                out[i + 3] = h;
                out[i + 4] = 0; // float32 corner radius 0
                out[i + 5] = id;
                found.add(id);
            }
            i += 6;
            break;
        default:
            return { words: out, images: found };
        }
    }
    return { words: out, images: found };
}

function wire(gpu, frame) {
    if (!gpu || !gpu.native) return frame;
    if (!frame || !frame.images || !frame.images.size) return frame;
    const translated = rewriteImageOps(frame.words());
    translated.images.forEach(function(id) { upload(gpu, id); });
    const out = translated.words;
    return Object.assign(Object.create(frame), {
        words: function() { return out; },
        images: new Set()
    });
}

function prepare(display) {
    const gpu = display && display.gpu;
    if (!gpu || !gpu.ready) return false;
    if (!clients.has(gpu)) {
        const send = gpu.frame;
        if (!send || !gpu._write || !gpu.sent || !gpu.sent.image) return false;
        gpu.frame = function(frame) {
            return send.call(this, wire(this, frame));
        };
        clients.add(gpu);
    }
    return !!gpu.native;
}

module.exports = { prepare: prepare, wire: wire, upload: upload, rewriteImageOps: rewriteImageOps, premultiplyRgba: premultiplyRgba, MI_IMAGE: MI_IMAGE };
