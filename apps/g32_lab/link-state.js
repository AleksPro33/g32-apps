'use strict';

// Included verbatim by tests-tailscale/build.py. Uplink writes on change,
// not at a fixed interval. "online" means a lease, never an internet probe.
// BEGIN UPLINK DECODER
function uplinkLabel(state) {
    switch (state) {
    case 'searching': return 'Поиск';
    case 'connecting': return 'Подключение';
    case 'trust-needed': return 'Доверие iPhone';
    case 'busy': return 'Занято';
    case 'online': return 'Адрес получен';
    case 'error': return 'Ошибка';
    case null: case undefined: return 'Нет данных';
    default: return 'Неизвестно';
    }
}
// END UPLINK DECODER

// Read only public metadata. Never open the daemon socket, enumerate peers,
// return the raw error, or infer the car's wireless chipset from a network.
function read(fs) {
    fs = fs || require('fs');
    function record(file) {
        const s = fs.statSync(file);
        if (!s.isFile() || s.size > 65536) return null;
        const v = JSON.parse(fs.readFileSync(file, 'utf8'));
        return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
    }
    let uplink, source, version = '', socket;
    try {
        const status = record('/run/mgu-uplink/status.json');
        uplink = uplinkLabel(status && status.state);
        source = uplink === 'Нет данных' || uplink === 'Неизвестно'
            ? 'Нет данных Uplink'
            : 'По файлу · интернет не проверен';
    } catch (e) {
        uplink = 'Нет данных';
        source = e.code === 'ENOENT' ? 'Нет файла Uplink' : 'Ошибка чтения Uplink';
    }
    try {
        const tool = record('/var/opt/iteriodev-tailscale/current/component.json');
        if (tool && tool.id === 'iteriodev-tailscale' && typeof tool.version === 'string' &&
            /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(tool.version)) version = tool.version + ' · ';
    } catch (_) {}
    try {
        socket = fs.statSync('/run/iteriodev-tailscale/tailscaled.sock').isSocket()
            ? 'Сокет есть · связь неизвестна' : 'Нет сокета';
    } catch (e) {
        socket = e.code === 'ENOENT' ? 'Нет сокета' : 'Сокет не проверен';
    }
    return {uplink, vpn:version + socket, source};
}
module.exports = {read, uplinkLabel};
