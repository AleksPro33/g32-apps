'use strict';
// Display-only additions for this application. Settings, protocol names and log data stay unchanged.
const exact = {
    'Smooth fade':'Перелив', 'Solid':'Без эффекта', 'Animation':'Эффекты',
    'Stop all':'Остановить всё', "Stops every app's work on the car":'Остановит управление во всех приложениях',
    'Nothing is sent to the car.  Tap here to resume':'Команды не отправляются. Нажмите для возобновления',
    'Press again to stop every app':'Нажмите ещё раз для остановки',
    'Settings history':'История настроек', 'Only my changes':'Только мои изменения',
    'Go back to before this':'Вернуть прежнее значение', 'Press again to go back':'Подтвердите возврат',
    'No changes yet. Every change to a setting is kept here, with what it was before.':'Пока изменений нет. Здесь сохраняются прежние значения.',
    'Nothing to change: the settings are already like that.':'Настройки уже восстановлены.',
    'QR log':'Журнал в QR-кодах', "The app's log as codes to photograph":'Коды для съёмки на телефон',
    'Take a photo of every page and add':'В журнале могут быть личные данные.',
    'the photos to your issue on GitHub.':'Проверьте их перед передачей снимков.',
    'The newest lines are on page 1.':'Свежие записи на первой странице.',
    'Too hard to scan? Try Size: Large.':'Не читается? Увеличьте размер кода.',
    'Small: more text per code, hold the phone steady.':'Мелкий код вмещает больше текста.',
    'Large: easiest to scan, more pages.':'Крупный код проще считать, но страниц будет больше.',
    'Size: Large':'Крупный код', 'Size: Medium':'Средний код', 'Size: Small':'Мелкий код',
    'Safe mode':'Восстановление','SAFE MODE':'БЕЗОПАСНЫЙ РЕЖИМ','WHERE IT FAILED':'ЭТАП','WHEN':'ВРЕМЯ',
    'A SETTING IT NAMES':'ПАРАМЕТР','THE ERROR':'ОШИБКА','WHAT YOU CAN DO':'ДЕЙСТВИЯ',
    'while starting':'При запуске','in its background work':'Фоновая служба','drawing its first screen':'Первый экран',
    'soon after starting':'После запуска','not known':'Неизвестно',
    'none was caught (it stopped or hung)':'Приложение остановилось без сообщения об ошибке.',
    'Nothing runs in the background now, and your saved settings are untouched until you choose.':'Фоновые процессы остановлены. Сохранённые настройки не менялись.',
    'Try normal start again':'Повторить запуск','Reset settings to defaults':'Сбросить настройки','Log as QR':'Журнал в QR-кодах',
    'Press again: reset all settings':'Подтвердить сброс', 'Starting normally ...':'Запуск…',
    'Press again within 5 s to reset. Your settings now are kept in Settings history.':'Для сброса нажмите ещё раз в течение 5 секунд. Текущие параметры останутся в истории.',
    'no headlight unit answered (Stealth needs LED headlights with their own unit)':'Нет ответа от блоков фар. Нужны светодиодные фары с собственным блоком управления.',
    'no lamp control found yet':'Блок управления светом пока не найден',
    'FLM02 headlights give a channel back after 2 s and take one channel a request, so they cannot be held dark':'Блок FLM02 восстанавливает состояние через 2 секунды. Режим недоступен.',
    'Lever: start / stop':'Рычаг света','Only for use on private property.':'Только на закрытой территории.',
    'Start show':'Запустить волну огней','Another ambient app is running':'Светом управляет Comfort',
    'Open door red':'Дверь красным', 'Hazard red':'Аварийка красным',
    'Turn signal glow':'Мигание при повороте', 'By driving mode':'Свет по режиму езды',
    'On':'Вкл.', 'Off':'Выкл.', 'Empty':'Свободно', 'Tap to save the look on now':'Нажмите, чтобы сохранить текущий свет',
};
function phrase(key) {
    if (Object.prototype.hasOwnProperty.call(exact,key)) return exact[key];
    let m = /^(\d+) changes kept$/.exec(key);
    if (m) return 'Сохранено изменений — ' + m[1];
    m = /^Lever start: flash the high beam (\d+) times quickly while parked to start it\. Hold the stalk on ([\d.]+) [сs] to stop it\.$/.exec(key);
    if (m) return 'Быстрых нажатий для запуска на стоянке — '+m[1]+'. Для остановки удерживайте рычаг '+m[2]+' с.';
    if (/^The last \d+ changes, newest first/.test(key)) return 'Последние изменения показаны первыми. Возврат к прежним настройкам тоже можно отменить.';
    if (/^Back to how it was before that change/.test(key)) return 'Прежние значения восстановлены. Действие можно отменить.';
    if (/^G32 Light failed to start /.test(key)) return 'Не удалось запустить приложение. Включён безопасный режим.';
    if (/^Settings reset to defaults \(/.test(key)) return 'Настройки сброшены и сохранены в истории. Повторите запуск.';
    if (/^STOPPED BY STOP ALL/.test(key)) return 'УПРАВЛЕНИЕ ОСТАНОВЛЕНО';
    m = /^Page (\d+) of (\d+)$/.exec(key);
    return m ? 'Страница ' + m[1] + ' из ' + m[2] : null;
}
const names={look:'Мой свет',favs:'Избранное',on:'Свой цвет',turnGlow:'Мигание',turnRgb:'Цвет поворотника',
    turnFrontOnly:'Только передние',turnSync:'Синхронизация',turnShift:'Поправка',turnPeriod:'Период поворотника',doorRed:'Свет при открытии',
    hazardRed:'Красная аварийка',follow:'Привязка к режиму',sportPulse:'Импульс Sport',welcome:'Приветствие',
    flashAlerts:'Вспышка',lightsKnown:'Модули подсветки',lightsReadFails:'Ошибки чтения'};
function change(settings,event) {
    const c=event.changes[0], k=c.key, item=settings.item(k);
    const rgb=a=>'#'+a.slice(0,3).map(v=>('0'+(Number(v)&255).toString(16)).slice(-2)).join('').toUpperCase();
    const profiles={sport:'Sport',comfort:'Comfort',eco:'Eco Pro',adaptive:'Adaptive',hybrid:'Hybrid',electric:'Electric'};
    const label=names[k] || (/^mode_/.test(k) ? 'Профиль '+(profiles[k.slice(5)]||k.slice(5)) : item ? item.label : k);
    const who={user:'Вы',app:'Приложение',rollback:'Возврат',reset:'Сброс',safe:'Восстановление'};
    function show(v){
        if(v==null)return 'нет';
        if(typeof v==='boolean')return v?'вкл.':'выкл.';
        if(k==='turnPeriod')return v?v+' мс':'Авто';
        if(k==='turnShift')return v+' мс';
        if(Array.isArray(v))return k==='turnRgb'?rgb(v):String(v.length);
        if(v==='original')return 'BMW';
        if(typeof v==='object'){
            if(v.upper && Array.isArray(v.upper.rgb)&&v.lower&&Array.isArray(v.lower.rgb))
                return rgb(v.upper.rgb)+' '+v.upper.bright+'% / '+rgb(v.lower.rgb)+' '+v.lower.bright+'%';
            return 'сохранено';
        }
        const opt=item&&item.options&&item.options.find(o=>o[0]===v);
        return opt?opt[1]:String(v);
    }
    const a=show(c.from),b=show(c.to);
    return (who[event.by]||'Изменение')+'   '+label+'   '+(a===b?'изменено':a+' > '+b);
}
// Load application artwork only for a normal settings sheet, never on safe boot.
function settingsView(sheet,settings,entries,version){
    if(settings.schema.some(s=>s.key==='decorWith'))
        require('./studio-settings').install(sheet,settings,entries,version);
}
// A missing optional view must leave the kit's built-in recovery page available.
function recovery(method,r,data){
    try{return require('./recovery')[method](r,data);}catch(e){return null;}
}
function recoveryLog(...args){
    try{return require('./studio-settings').log(...args);}catch(e){return null;}
}
module.exports={phrase,change,settingsView,recovery,recoveryLog};
