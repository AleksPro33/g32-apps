'use strict';
// Register only our artwork in this app's copy of the kit. No shared runtime files
// or custom build hooks are needed. A damaged resource leaves the stock fallback.
module.exports = function registerCabin(fonts) {
    const name = 'g32cabin';
    let atlas;
    try {
        const data = require('./g32-model');
        const spec = data.sizes[0];
        const alpha = require('zlib').inflateSync(Buffer.from(spec.alpha, 'base64'));
        if (spec.atlasW !== 952 || spec.atlasH !== 384 || alpha.length !== spec.atlasW * spec.atlasH ||
            ![67, 71, 82].every(cp => Array.isArray(spec.glyphs[cp]) && spec.glyphs[cp].length === 7)) {
            throw Error('Invalid G32 artwork');
        }
        atlas = Object.assign({}, spec, {alpha, family:name, cacheKey:data.cacheKey});
    } catch (e) {
        console.warn('G32 Light: embedded cabin unavailable: ' + e.message);
        return;
    }
    const has = fonts.has, get = fonts.get;
    fonts.has = key => key === name || has(key);
    fonts.get = (key, size, text) => key === name ? atlas : get(key, size, text);
};
