'use strict';
// Deliberately inject the whole filesystem. A socket is never opened.
const assert=require('assert'), link=require('../apps/g32_lab/link-state');
const U='/run/mgu-uplink/status.json';
const V='/var/opt/iteriodev-tailscale/current/component.json';
const S='/run/iteriodev-tailscale/tailscaled.sock';
let socket=true, status, version, files;
function mock() {
    files=[];
    const result=link.read({
        statSync(path) {
            files.push('stat '+path);
            if (path===S) {
                if (typeof socket==='string') throw {code:socket};
                return {isSocket:()=>socket};
            }
            const value=path===U?status:version;
            if (value==null) throw {code:'ENOENT'};
            return {size:value.length,mtime:new Date(1),isFile:()=>true};
        },
        readFileSync(path) {
            files.push('read '+path);
            return path===U?status:version;
        }
    });
    for (const f of files) assert(['stat '+U,'stat '+S,'stat '+V,'read '+U,'read '+V].includes(f),f);
    assert.deepStrictEqual(Object.keys(result).sort(),['source','uplink','vpn']);
    assert(!JSON.stringify(result).includes('PRIVATE'));
    return result;
}
version=JSON.stringify({id:'iteriodev-tailscale',version:'1.104.6',details:'PRIVATE'});
for (const [k,v] of [['online','Адрес получен'],['trust-needed','Доверие iPhone'],['searching','Поиск'],
    ['connecting','Подключение'],['busy','Занято'],['error','Ошибка'],['PRIVATE','Неизвестно']]) {
    status=JSON.stringify({state:k,error:'PRIVATE',wifi:{ssid:'PRIVATE'},device:{name:'PRIVATE'}});
    const result=mock();
    assert.strictEqual(result.uplink,v);
    assert(result.vpn.includes('1.104.6'));
    assert(result.vpn.includes('связь неизвестна'));
    if (k==='online') assert(result.source.includes('интернет не проверен'));
}
status=null;socket='ENOENT';
assert.strictEqual(mock().source,'Нет файла Uplink');
assert(mock().vpn.includes('Нет сокета'));
socket='EACCES';status='{';
assert(mock().vpn.includes('Сокет не проверен'));
assert.strictEqual(mock().source,'Ошибка чтения Uplink');
status=' '.repeat(65537);version=JSON.stringify({id:'iteriodev-tailscale',version:'1.2.3 PRIVATE'});
assert.strictEqual(mock().source,'Нет данных Uplink');
assert(!files.includes('read '+U));
version=null;socket=false;assert.strictEqual(mock().vpn,'Нет сокета');
assert.strictEqual(link.uplinkLabel(['online']),'Неизвестно');
console.log('Lab link-state: 6 Uplink states, no mtime expiry, missing/invalid files, socket, redaction OK');
