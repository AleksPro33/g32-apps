const STATE = {
    connected: ['Служба активна', OK, 'Доступ с другого устройства проверяется отдельно'],
    login: ['Нужен вход', ACCENT, 'Подтвердите вход в личную сеть на телефоне'],
    needslogin: ['Нужен вход', ACCENT, 'Ждём ссылку от Tailscale'],
    approval: ['Ждём одобрения', ACCENT, 'Вход выполнен. Устройство ожидает допуска в сеть'],
    stopped: ['Отключено', ACCENT, 'Вход сохранён. Можно подключиться повторно'],
    starting: ['Запуск', DIM, 'Служба запускается'],
    down: ['Нет ответа', CRIT, '']
};
const PANEL = {
    needslogin: ['clock','Ожидание QR','Для нового запроса нажмите «Новый код»'],
    approval: ['lock','Устройство ожидает допуска','Нужно одобрение администратора сети Tailscale'],
    stopped: ['pause','Соединение отключено','Учётная запись сохранена'],
    starting: ['clock','Подготовка','Ожидаем состояние сети'],
    down: ['warning','Связь со службой','Запрос повторится автоматически','warn']
};
function clearCode() {
    if (qrImg) {
        screens.setImage('qr',null);
        runtime('kit/record.js').dropImage(qrImg);
        qrImg = null;
    }
    qrFor=null;
    if (screens) screens.set('linkText',{text:''});
}
function showQr(url) {
    if (url===qrFor) return;
    clearCode();
    try {
        const q=qrRgba(url,QR_PX);
        qrImg=runtime('kit/record.js').makeImage(q.w,q.h,q.data);
        qrFor=url;
        screens.setImage('qr',qrImg);
    } catch (_) { log('QR render failed'); }
}
function render() {
    if (!screens) return;
    const k=fresh()?kind():'down', panel=PANEL[k];
    const self=ts && ts.Self || {};
    const linked=k==='connected', need=k==='login' || k==='needslogin';
    const own=!linked?'':self.Online===true?'В сети':self.Online===false?'Вне сети':'Статус узла неизвестен';
    const pending=k==='down' && tsWhy==='Запрос статуса';
    const title=pending?'Проверка':linked?own:STATE[k][0];
    const color=pending?DIM:linked&&self.Online!==true?ACCENT:STATE[k][1];
    const addr=(self.TailscaleIPs || [])[0] || '--';
    const user=ts && ts.User && ts.User[self.UserID] || {};
    const fileAge=Number.isFinite(fileStamp)?Date.now()-fileStamp:Infinity;
    const route=uplink&&uplink.state;
    const routeKnown=route==='online'||route==='offline';
    const recent=fileAge>=0&&fileAge<30000;
    const upText=!route?'Нет файла':!routeKnown?'Нет данных':!recent?'Старая запись':route==='online'?'В сети':'Вне сети';
    const wait=busy || k==='starting'||pending;
    const currentMsg=msg && Date.now()>=msgAt && Date.now()-msgAt<=MSG_MS ? msg : '';
    const subtitle=armed()?'Повторное нажатие завершит сеанс Tailscale':
        currentMsg || (k==='down'?tsWhy:STATE[k][2]);
    const answer=Number.isFinite(age(lastOK))?'Ответ '+ago(age(lastOK))+' назад':'Нет замера';
    const version=ts && typeof ts.Version==='string'?ts.Version.split('-')[0]:'';
    screens.set('homeFrame',{chips:[[version?'Служба '+version:'Служба · нет данных', 'dim'],
            [answer,fresh()?'ok':'warn'],['Uplink · '+upText+(route?' · '+ago(fileAge):''),route==='online'&&recent?'ok':'warn']]})
        .set('stateText',{text:title.toUpperCase(),color})
        .set('stateSub',{text:subtitle})
        .set('infoTable',{rows:[['Устройство',tailnetName()||'--'],['Адрес',linked?addr:'--'],['Аккаунт',user.LoginName||'--']]})
        .set('actionBtn',{disabled:wait,text:linked?'Отключить':k==='stopped'?'Подключить':need?'Новый код':'Обновить',
            icon:linked?'pause':k==='stopped'?'play':'refresh',kind:need||k==='stopped'?'primary':'outline'})
        .set('logoutBtn',{hidden:!linked&&k!=='stopped',disabled:wait,text:armed()?'Выйти сейчас':'Выйти',kind:armed()?'danger':'outline'})
        .set('renameBtn',{hidden:k==='down',disabled:wait})
        .set('panelTitle',{text:linked?'СОСТОЯНИЕ СЕТИ':'ВХОД В СЕТЬ',hidden:k!=='login'&&!linked})
        .set('panelEmpty',panel?{icon:panel[0],head:panel[1],line:panel[2],color:panel[3]||'',hidden:false}:{hidden:true});
    const ok=!edit||validName(edit);
    screens.set('nameField',{text:edit})
        .set('renameFrame',{sub:edit?'a-z, 0-9 и дефис, до 63 знаков':'Пустое поле вернёт имя mgu',chips:ok?[]:[['Проверьте имя','warn']]})
        .set('saveBtn',{disabled:!ok||busy||!fresh()});
    LOGIN_PARTS.forEach(n=>screens.set(n,{hidden:k!=='login'}));
    CONNECTED_PARTS.forEach(n=>screens.set(n,{hidden:!linked}));
    if (k==='login' && typeof ts.AuthURL==='string' && active()) {
        showQr(ts.AuthURL);
        screens.set('linkText',{text:ts.AuthURL.replace(/^https?:\/\//,'')});
    } else if (qrFor) clearCode();
    if (linked) {
        screens.set('reach1',{text:'Служба Tailscale работает'})
            .set('reach2',{text:'Последний ответ · '+ago(age(lastOK))})
            .set('reach3',{text:'Uplink показывает последнее состояние интернета и возраст файла. Доступ с Mac и просмотр видео проверяются отдельно.'});
    }
}
