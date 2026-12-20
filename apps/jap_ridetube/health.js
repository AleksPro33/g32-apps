'use strict';
/**
 * The health check page (cap health, 0.4.0 service): what the service tests on the car (network, sign-in, the
 * fetcher, free space, ...), one row each with ok / failed and its line, then Run again. Text only: nothing to
 * type, so it works driving or parked. Where the HMI runs the screen (no buttons drawn), the menu entry pressed
 * again runs it again. The service sends the rows as each check finishes, then done.
 *
 *   const drawHealth = require('./health')({ model, say, fit, t, message, count, C, focus, X0, TOP, H, W, OFF, OFF2, edge });
 *   drawHealth(cv)        // from render, mode 'health'
 */
module.exports = function healthPage(o) {
    const { model, say, fit, t, C, H, W } = o;   // t: translate; o.message: a sentence with {values}; o.X0 per frame (fill)
    const LIT = { literal: true }, LITB = { literal: true, font: 'bold' };
    const GREEN = '#35d07f', GREY = '#5c6380';
    // the service's keys in the order shown (the rows come as each probe ends); others after them, as they came
    const ORDER = ['service', 'node', 'node22', 'python', 'ytdlp', 'uid', 'lease', 'dns', 'tls', 'free', 'audio', 'socket', 'width'];
    const rank = (k) => { const i = ORDER.indexOf(k); return i < 0 ? ORDER.length : i; };
    // "... unknown" (e.g. the socket lock before that package lands): not a failure, a grey dash
    const local = o.local || ((ru, en) => en);
    const unknown = r => r.hint || /\b(unknown|not checked|certificate date check skipped)\b/i.test(r.text);
    const names = {service:'Служба',node:'Node.js',node22:'Node.js 22',python:'Python',ytdlp:'Загрузка',
        uid:'Пользователь',lease:'Сеть',dns:'DNS',tls:'TLS',free:'Память',audio:'Звук',socket:'Доступ',width:'Экран'};
    function detail(text) {
        return local(text.replace(/^free space unknown/,'Нет данных о свободном месте')
            .replace(/^(\d+) MiB free for videos \(a video needs (\d+) MiB left\)/,'Свободно $1 МиБ, требуется $2 МиБ')
            .replace(/^control socket: the RideTube app only/,'Только RideTube')
            .replace(/^control socket: shared with other apps/,'Есть доступ из других приложений')
            .replace(/^control socket: lock state unknown/,'Уровень доступа неизвестен')
            .replace(/^control socket: root only/,'Только root')
            .replace(/^not checked/,'Не проверено')
            .replace(/^no uplink lease: the uplink is down or not installed/,'Нет подключения через Uplink')
            .replace(/^uplink lease, (\d+) DNS servers?/,'Uplink, DNS-серверов $1')
            .replace(/^uplink lease without DNS servers/,'Uplink без DNS-серверов')
            .replace(/^youtube.com resolves through the uplink DNS/,'Адрес youtube.com получен')
            .replace(/^TLS to youtube.com works with the certificate date check skipped: wrong clock/,'Дата сертификата не проверена, часы ГУ')
            .replace(/^TLS to youtube.com works/,'Соединение с youtube.com установлено')
            .replace(/^BMW audio service reachable/,'Аудиослужба BMW доступна')
            .replace(/^BMW audio service not available/,'Аудиослужба BMW недоступна')
            .replace(/^BMW audio service not connected yet/,'Ожидание аудиослужбы BMW')
            .replace(/ runs the service$/,'').replace(/^internet uid /,'UID ')
            .replace(/not installed$/,'не установлен').replace(/does not start$/,'не запускается'), text);
    }
    const mark = (cv, x, y, ok, unk) => {
        cv.circle(x, y, 15, ok ? GREEN : unk ? GREY : C.red);
        if (ok) cv.polyline([[x - 7, y], [x - 2, y + 6], [x + 8, y - 6]], 4, '#ffffff');
        else if (unk) cv.line(x - 7, y, x + 7, y, 4, '#ffffff');
        else { cv.line(x - 6, y - 6, x + 6, y + 6, 4, '#ffffff'); cv.line(x - 6, y + 6, x + 6, y - 6, 4, '#ffffff'); }
    };
    return function drawHealth(cv) {
        const X0 = o.X0, TOP = o.TOP;
        if (!model.connected) return say(cv, o.OFF, o.OFF2);
        const h = model.health || { items: [], loading: false };
        const items = h.items.slice();
        // the app's own row, full screen only: can it use the screen's left edge (o.edge: true, false, null = not full screen)
        const edge = o.edge ? o.edge() : null;
        if (edge !== null && (items.length || h.error)) items.push(edge ? { key: 'width', ok: true, text: t("Taps reach the screen's left edge") }
            : { key: 'width', ok: false, hint: true, text: t('For the full width, install Full-width touch from the MGU Store') });
        const bottom = H + (cv.own ? cv.extra : 0), rows = items.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r.key) - rank(b.r.key) || a.i - b.i).map((x) => x.r);
        const bad = rows.filter((r) => !r.ok && !unknown(r)).length;
        const partial = rows.some(unknown) || ORDER.slice(0,-1).some(key => !h.items.some(r => r.key === key));
        const head = h.queued ? local('Ожидание конца предыдущей проверки', 'Waiting for previous check')
            : h.loading ? t('Checking...') : h.error ? local('Служба не ответила', 'No service response')
            : !h.items.length ? t('No result yet') : bad ? o.count(bad, '{count} check failed', '{count} checks failed', t)
            : partial ? local('Проверено частично', 'Partly checked') : t('Everything works');
        const tw = cv.text(t('Health check'), X0, TOP + 41, 30, '#ffffff', LITB);
        const versions = 'YouTube ' + (model.hi && model.hi.app || '—') + '   ·   RideTube ' + (model.service || '—');
        const end = W - 44;
        const vw = cv.text(versions,end,TOP+41,22,C.dim,{literal:true,align:'right'});
        cv.text(fit(cv,head,23,end-X0-tw-55-vw,LITB), X0+tw+24, TOP+41,23,
            bad || h.error ? '#ff8f8f' : h.loading ? C.dim : partial ? '#ffd36b' : GREEN, LITB);
        const vehicle = o.telemetry && o.telemetry();
        if (vehicle) {
            const info = local('АКБ 12 В','12 V') + '   ' + (vehicle.charge === null ? local('нет свежих данных','no fresh data') : vehicle.charge + '%') +
                '    ·    ' + (vehicle.moving === null ? local('Скорость неизвестна', 'Speed unknown')
                    : vehicle.moving ? local('В движении','Moving') : local('До 3 км/ч','Up to 3 km/h'));
            cv.text(info,X0,TOP+78,22,C.dim,LIT);
        }
        if (h.finished) {
            const time = new Date(h.finished);
            const stamp = [time.getHours(),time.getMinutes(),time.getSeconds()].map(x=>('0'+x).slice(-2)).join(':');
            cv.text(local('Проверка по часам ГУ','Last check, head unit')+'   '+stamp,end,TOP+78,22,C.dim,{literal:true,align:'right'});
        }
        const y0 = TOP + 121, pitch = 40, btnH = 68;
        const perCol = Math.max(1, Math.floor((bottom - y0 - btnH - 42) / pitch)+1);
        const cols = rows.length > perCol ? 2 : 1, colW = Math.floor((W - X0 - 40) / cols) - 20, room = perCol * cols;
        rows.slice(0, room).forEach((r, i) => {
            const x = X0 + Math.floor(i / perCol) * (colW + 20), y = y0 + (i % perCol) * pitch;
            const unk = unknown(r);
            mark(cv, x + 15, y - 8, r.ok && !unk, unk);
            const name = Object.prototype.hasOwnProperty.call(names,r.key) ? local(names[r.key],r.key) : r.key;
            const kw = cv.text(fit(cv, name, 24, 260, LITB), x + 44, y, 24, C.text, LITB);
            if (r.text) cv.text(fit(cv, detail(r.text), 22, colW - 64 - kw, LIT), x + 44 + kw + 14, y, 22, r.ok || unk ? C.dim : '#ffb3b3', LIT);
        });
        if (rows.length > room) cv.text(o.message('+{count} more', { count: rows.length - room }), end, y0 + perCol * pitch, 22, C.dim, {literal:true,align:'right'});
        const by = bottom - btnH - 20;
        if (!cv.own) return cv.text(t('To run it again, press Health check in the menu again'), X0, by + 48, 24, C.dim, LIT);
        if (h.loading) return undefined;
        const label = rows.length || h.error ? t('Run again') : t('Run the check'), bw = Math.max(300, cv.textWidth(label, 30, LITB) + 80), f = o.focus() === 'health:run';
        cv.roundRect(X0, by, bw, btnH, 38, f ? '#ffffff' : C.red);
        cv.text(label, X0 + bw / 2, by + 49, 30, f ? '#0f0f0f' : '#ffffff', { literal: true, font: 'bold', align: 'center' });
        cv.target(X0, by, bw, btnH, () => model.runHealth(), 'health:run', 38);
        return undefined;
    };
};
