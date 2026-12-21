'use strict';
// Pass sorted database_strings() as JSON on stdin. Sorting also keeps pack
// lookups local, as only the last few key prefixes are cached.
const assert = require('assert'), fs = require('fs'), path = require('path');
const stage = path.resolve(process.argv[2] || 'dist/dtc_scanner/source/javascript');
const {diagnosticText} = require(path.join(stage, 'diagnostic-text'));
const ru = require(path.join(stage, 'driver-ru'));
const texts = JSON.parse(fs.readFileSync(0, 'utf8'));
const stats = {unique: texts.length, catalog: 0, simplified: 0, topicOnly: 0, unknown: 0};
assert(texts.length > 86000);
for (const s of texts) {
    const source = s.replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/Ä/g, 'Ae')
        .replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue').replace(/ß/g, 'ss').replace(/[\x00-\x1f\x7f]/g, '');
    const translated = diagnosticText(source);
    const result = ru.fault('', source, translated);
    assert(/[А-Яа-яЁё]/.test(result) && !/\b(message|absent|receiver|sender|transmitter|telegram|signal|invalid|missing|fault|error)\b/i.test(result), result);
    if (result === ru.UNKNOWN) stats.unknown++;
    else if (result === translated) stats.catalog++;
    else if (/Точная причина не указана/.test(result)) stats.topicOnly++;
    else stats.simplified++;
}
console.log(JSON.stringify(stats));
