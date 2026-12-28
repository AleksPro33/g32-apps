'use strict';
// The app bundle is independent of Live Data. Keep this read-only profile in
// sync with apps/live_data/b57.js; kit/tools/test_dtc_b57.js checks the parity.
const channels = [
    { id: '44BE', bytes: 2 },
    { id: '44BD', bytes: 2 },
    { id: '44BF', bytes: 4 },
    { id: '44EF', bytes: 2 },
];

function matches(addr, index, variant) {
    return addr === 0x12 && index === '0F1FE8' && variant === 'D83BX7C0';
}

module.exports = { matches, channels };
