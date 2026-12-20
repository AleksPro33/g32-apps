'use strict';
// Bounded, local diagnostics. Do not copy raw payloads or exception text to the UI.
const busy = s => /TEMPORARILY_NOT_ACCEPTED|\bBUSY\b|refused \(21\)/i.test(s);
function codeOf(s) {
    const verdict = /^transport refused: ([A-Z0-9_]{1,48})$/.exec(s);
    if (verdict) return verdict[1];
    const nrc = /^the body module refused \(([0-9a-f]{1,2})\)$/i.exec(s);
    if (nrc) return 'BDC  0x' + nrc[1].toUpperCase();
    if (busy(s)) return 'BUSY';
    if (/timeout|timed out|no answer/i.test(s)) return 'TIMEOUT';
    return 'LINK_ERROR';
}
function message(error, op) {
    if (!error) return null;
    if (op === 'read') return busy(error) ? 'Канал занят. Поиск модулей не завершён' : 'Не удалось прочитать данные подсветки';
    if (busy(error)) return op === 'release' ? 'Канал занят. Возврат штатного света не подтверждён' : 'Канал занят. Изменение цвета не подтверждено';
    if (op === 'release') return 'Не удалось подтвердить возврат штатного света';
    if (codeOf(error) === 'TIMEOUT') return 'Нет ответа от блока подсветки';
    return 'Блок подсветки не подтвердил команду';
}
class Status {
    constructor() { this.last = null; this.count = 0; this.busyCount = 0; }
    record(error, op, bus, at) {
        this.count++;
        if (busy(error)) this.busyCount++;
        this.last = { code:codeOf(error), op, bus, at };
    }
}
module.exports = { Status, busy, message };
