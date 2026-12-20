// Standalone code included in the original app module, with its existing LocalAPI.
let session = 0, visible = false, inFlight = false, again = false;
let lastOK = null, fileStamp = null, confirmation = null, lastRead = null;
const now = () => {
    const t = process.hrtime();
    return { wall: Date.now(), mono: t[0]*1000+t[1]/1e6 };
};
function age(stamp) {
    if (!stamp) return Infinity;
    const t = now(), w = t.wall-stamp.wall, m = t.mono-stamp.mono;
    return w < 0 || m < 0 ? Infinity : Math.max(w,m);
}
function ago(ms) {
    if (!Number.isFinite(ms) || ms < 0) return 'нет даты';
    if (ms < 60000) return Math.floor(ms/1000)+' с';
    if (ms < 3600000) return Math.floor(ms/60000)+' мин';
    if (ms < 86400000) return Math.floor(ms/3600000)+' ч';
    return Math.floor(ms/86400000)+' д';
}
const active = () => visible && screens && screens.st && !screens.paused;
const fresh = () => !!ts && age(lastOK) < 6500;
function failure(e) {
    const code = e && e.code;
    if (code==='ENOENT' || code==='ECONNREFUSED') return 'Служба недоступна';
    if (code==='EACCES' || code==='EPERM') return 'Нет прав на чтение';
    if (code==='ETIMEDOUT') return 'Время ожидания истекло';
    return 'Ошибка связи со службой';
}
function readUplink() {
    uplink = fileStamp = null;
    try {
        const file = fs.statSync(UPLINK);
        const item = JSON.parse(fs.readFileSync(UPLINK,'utf8'));
        if (item && typeof item.state==='string') {
            fileStamp = Number(file.mtime);
            uplink = item;
        }
    } catch (_) {} // No file is different from an offline report.
}
function identity(s) {
    const own = s && s.Self || {};
    return JSON.stringify([s && s.BackendState,own.ID,own.UserID,own.DNSName,own.Online]);
}
function invalidate(reason) {
    ts = null; confirmation = null;
    tsWhy = reason;
    msg = '';
}
function hide() {
    visible = false; session++; again = false;
    invalidate('Нет данных');
    lastRead = lastOK = fileStamp = uplink = null;
    clearCode();
}
function show() {
    if (visible && active()) return;
    visible = true; session++;
    invalidate('Запрос статуса');
    readAll();
}
function readAll() {
    if (!active() || busy) return Promise.resolve();
    if (inFlight) { again = true; return Promise.resolve(); }
    const token = session, sent = now();
    inFlight = true;
    again = false; lastRead = sent;
    readUplink();
    render();
    function finish() {
        inFlight = false;
        if (active() && !busy && (again || token !== session)) readAll();
    }
    return Promise.resolve().then(() => tsapi.status()).then(s => {
        if (token !== session || !active()) return;
        if (age(sent) >= 5500) invalidate('Запоздалый ответ');
        else if (!s || typeof s.BackendState !== 'string' || !s.BackendState)
            invalidate('Неверный ответ службы');
        else {
            if (identity(ts) !== identity(s)) { confirmation=null; msg=''; }
            ts = s; tsWhy = ''; lastOK = now();
            if (kind()==='needslogin' && !loginAsked && !busy && screens.st.name==='home') {
                loginAsked = true;
                act('Получаем ссылку входа',tsapi.login);
            }
        }
        render();
    },e=>{
        if (token===session && active()) { invalidate(failure(e)); render(); }
    }).then(finish,()=>{finish();log('status display error');});
}
function monitor() {
    if (!active()) return;
    if (ts && !fresh()) invalidate('Ответ устарел');
    if (!armed()) confirmation = null;
    if (!inFlight && !busy && age(lastRead)>=POLL_MS) readAll();
    else render();
}
function act(label,fn) {
    if (busy || !active()) return Promise.resolve();
    const token=++session;
    confirmation=null; busy=true;
    say(label);
    return Promise.resolve().then(()=>{if (token===session && active()) return fn();})
        .then(()=>{if(token===session)invalidate('Запрос статуса'); return true;},e=>{
            if(token===session)say('Действие не подтверждено');
            log('action failed',failure(e));
            return false;
        }).then(ok=>{busy=false;readAll();return ok && token===session;});
}
const armed = () => confirmation && age(confirmation)<CONFIRM_MS && fresh();
const EVENTS = {
    action: () => {
        if (!fresh()) return readAll();
        const k = kind();
        if (k==='connected') return act('Отключение', tsapi.disconnect);
        if (k==='stopped') return act('Подключение', tsapi.connect);
        if (k==='login' || k==='needslogin') return act('Получаем ссылку входа', tsapi.login);
        return readAll();
    },
    logout: () => {
        if (!fresh() || !['connected','stopped'].includes(kind())) return;
        if (!armed()) { confirmation=now(); msg=''; render(); return; }
        confirmation=null; loginAsked=true;
        return act('Выход из сети', tsapi.logout);
    },
    rename: () => {
        if (!fresh()) return;
        const token=session;
        return tsapi.prefs().then(p=>p && p.Hostname,()=> '').then(n=>{
            if (token!==session || !active() || !fresh()) return;
            edit=n || tailnetName(); return showScreen('rename');
        });
    },
    save: () => saveName(edit),
    default: () => saveName(''),
    cancel: () => closeScreen('rename')
};
function typeKey(k) {
    if (!active() || busy || screens.st.name!=='rename') return;
    if (k==='Save') return saveName(edit);
    if (k==='Delete') edit=edit.slice(0,-1);
    else if (/^[a-z0-9-]$/i.test(k) && edit.length<MAX_NAME) edit+=k.toLowerCase();
    render();
}
function saveName(name) {
    if (busy || !fresh() || !active() || screens.st.name!=='rename' || (name && !validName(name))) return;
    return act('Меняем имя',()=>tsapi.setHostname(name)).then(ok=>{
        if (ok && active() && screens.st.name==='rename') closeScreen('rename');
    });
}
const onEvent = name => {
    const token=session;
    if (!active() || busy || !Object.prototype.hasOwnProperty.call(EVENTS,name)) return;
    if (name!=='logout') confirmation=null;
    const renaming=screens.st.name==='rename';
    if (renaming !== ['save','default','cancel'].includes(name)) return;
    return Promise.resolve().then(()=>token===session && active() && !busy && EVENTS[name]())
        .catch(()=>log('screen action failed'));
};
