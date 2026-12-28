'use strict';
// Display only. The address, variant, code, status and original diagnostic text
// are resolved independently. Never infer a failed part from a missing message.
const units = {
    '00': 'Электроника кузова', '01': 'Подушки и ремни', '06': 'Камеры обзора',
    '07': 'Тяговая батарея', '08': 'Угловой радар', '0B': 'Очистка выхлопа',
    '0D': 'Крышка багажника', '10': 'Связь блоков', '12': 'Двигатель',
    '13': 'Двигатель 2', '14': 'Зарядное устройство', '18': 'Коробка передач',
    '19': 'Полный привод', '1D': 'Топливный бак', '20': 'Угловой радар',
    '21': 'Передний радар', '22': 'Помощь водителю', '23': 'Помощь водителю',
    '26': 'Задние экраны', '28': 'Угловой радар', '29': 'Тормоза и DSC',
    '2A': 'Угловой радар', '2B': 'Заднее руление', '2C': 'Парктроник',
    '30': 'Усилитель руля', '37': 'Аудиосистема', '38': 'Полный привод',
    '39': 'Усилитель тормозов', '3A': 'Электромотор', '3F': 'Звук двигателя',
    '40': 'Кузов', '43': 'Фара', '44': 'Фара', '45': 'Камера водителя',
    '50': 'Сигнализация', '53': 'Пневматика слева', '56': 'Потолочная панель',
    '57': 'Ночное видение', '59': 'Пневматика справа', '5D': 'Передняя камера',
    '5E': 'Селектор КПП', '5F': 'Дальний свет', '60': 'Панель приборов',
    '61': 'Связь автомобиля', '63': 'Мультимедиа', '64': 'Парктроник',
    '65': 'Блокировка руля', '67': 'Контроллер iDrive', '6D': 'Кресло водителя',
    '6E': 'Кресло пассажира', '71': 'Прицеп', '73': 'Экран', '76': 'Подвеска',
    '78': 'Климат', '79': 'Задний климат', '7B': 'Климат'
};
function unit(addr, variant, shared) {
    // An address can be used by different systems across generations.
    const specific = variant && [
        [/^RDC/, 'Давление в шинах'], [/^EMF/, 'Стояночный тормоз'],
        [/^EHC/, 'Пневмоподвеска'], [/^SRR/, 'Угловой радар'],
        [/^(FLM|FLE|LHM|TMS).*_L/, 'Левая фара'], [/^(FLM|FLE|LHM|TMS).*_R/, 'Правая фара'],
        [/^HUD/, 'Проекция'], [/^SZL/, 'Рулевая колонка'], [/^EKP/, 'Топливный насос'],
        [/^BATT?48/, 'Батарея 48 В'], [/^ICM|^VIP/, 'Управление шасси']
    ].find((pair) => pair[0].test(variant));
    if (specific) return specific[1];
    const label = units[addr];
    if (!label) return variant ? 'Блок ' + variant : 'Блок 0x' + addr;
    return shared && !variant ? label + ' (0x' + addr + '?)' : label;
}

// Hand-checked subjects require BOTH a matching source and the expected unit.
// The source patterns also work with equivalent wording in other BMW tables.
const familiar = {
    '30:4822EF': [/EPS control unit: Program\/coding data match the delivery status/i, 'Программа и кодировка EPS соответствуют состоянию при поставке'],
    '60:E11598': [/M\s*Drive.*\b3\b/i, 'Нет данных о режиме M Drive (набор 3)'],
    '60:E114D0': [/M\s*Drive.*\b2\b/i, 'Нет данных о режиме M Drive (набор 2)'],
    '60:E115B9': [/M systems?.*status/i, 'Данные о системах M от блока стабилизации не прошли проверку'],
    '60:E11518': [/M systems?.*display/i, 'Нет команды для отображения систем M на панели приборов'],
    '60:E12C3B': [/start[ -\/]stop/i, 'Неверные данные о работе системы «Старт-стоп»'],
    '60:E12CA6': [/acoustic signal/i, 'Неверные данные о состоянии звукового сигнала'],
    '40:80417C': [/tailgate.*lower sensor defective/i, 'Сбой нижнего датчика бесконтактного открытия багажника'],
    '12:2E1400': [/piston cooling.*open/i, 'Обрыв в цепи клапана охлаждения поршней'],
    '12:030E06': [/power management.*consumer/i, 'Для экономии энергии ограничена работа части оборудования'],
    '12:2D7900': [/recirculation.*current/i, 'Слишком большой ток в цепи клапана EGR низкого давления'],
    '12:245600': [/filter.*regeneration/i, 'Из-за сильного загрязнения началась очистка сажевого фильтра'],
    '40:8041A5': [/short.circuit.*cycles.*one or several outputs/i, 'На одном или нескольких выходах превышен предел счётчика коротких замыканий'],
    '40:8042C4': [/(?:short circuit.*ground lights|ground light output.*short circuit)/i, 'Короткое замыкание в цепи наружной подсветки зоны у дверей'],
    '40:804343': [/washer jet heating.*short/i, 'Обогрев форсунок омывателя — обрыв или замыкание на плюс'],
    '0D:801767': [/backrest.*right button.*disconnected/i, 'Обрыв в цепи правой кнопки складывания задней спинки'],
    '61:03178A': [/mobile/i, 'Связь автомобиля с мобильной сетью ограничена'],
    '61:031786': [/last state call/i, 'Передача последних данных о состоянии автомобиля ограничена'],
    '61:026172': [/ipsec/i, 'Ошибка защищённого соединения IPsec'],
    '37:B7F500': [/microphone driver is not calibrated/i, 'Калибровка микрофона не выполнена'],
    '63:B7F87B': [/audio configuration.*between (?:the )?RAM and (?:the )?head unit/i, 'Настройки звука аудиомодуля RAM и головного устройства не совпадают'],
    '78:E71449': [/(?:MSA function status|automatic engine start.stop function).*not valid/i, 'Блок климата получил недостоверный статус системы «Старт-стоп»']
};
// Additional context for the expanded card. Reuse the same source guards.
const context = {
    '60:E11598': 'Часть данных не пришла. Сам код не подтверждает поломку двигателя.',
    '60:E114D0': 'Для отображения режима не хватило данных. Сам код не указывает, какой блок неисправен.',
    '60:E115B9': 'Панель приборов получила данные, но не смогла проверить их целостность.',
    '60:E11518': 'Панель приборов не получила указание, какие индикаторы систем M нужно показать.',
    '60:E12C3B': 'Неясно, готова ли система автоматически глушить и запускать двигатель.',
    '60:E12CA6': 'Панель приборов не смогла определить, включено ли звуковое оповещение.',
    '40:80417C': 'Открытие багажника движением ноги под бампером может не сработать.'
};
function detail(key, text) {
    return familiar[key] && familiar[key][1] === text ? context[key] : '';
}
const simple = {
    'Hot film air mass meter: Intake air temp too high': 'Расходомер показывает слишком высокую температуру воздуха на впуске',
    'Intake air temperature sensor: Short to B+': 'Цепь датчика температуры воздуха на впуске замкнута на плюс',
    'BDC: LED GEN2: Headlight temperature too high': 'Слишком высокая температура светодиодной фары',
    'Head unit: Bluetooth/Wi-Fi aerial 1: Disconnected line': 'Обрыв в цепи первой антенны Bluetooth и Wi-Fi',
    'High-voltage battery unit: Insufficient battery condition': 'Блок сообщает о плохом состоянии тяговой батареи',
    'EME, DC/DC converter, temperature sensor, signal: Implausible value': 'Сомнительные показания датчика температуры преобразователя питания',
    'LIM: Signal line, charging readiness, cable break': 'Обрыв провода, по которому передаётся готовность к зарядке',
    'ABS: Voltage too low': 'Слишком низкое напряжение питания системы ABS',
    'EPS control unit: Internal fault (standby current too high)': 'Усилитель руля потребляет слишком много тока в режиме ожидания',
    'Electric A/C compressor: Internal malfunction detected': 'Внутренний сбой электрического компрессора кондиционера',
    'EGS, PT-CAN2: fault in communication': 'Сбой связи коробки передач с другими блоками по шине PT-CAN2',
    'KAFAS: camera calibration missing': 'Передняя камера не откалибрована',
    'FA-CAN message missing: fuel tank level / range (0x373)': 'Не получены данные об уровне топлива и запасе хода',
    'Debug mode active (SSH open)': 'Включён режим отладки с доступом по SSH',
    'HU-H: Reset': 'Мультимедийная система перезапустилась'
};
const subjects = [
    [/electronic fuse/i, 'электронный предохранитель'], [/starter motor/i, 'стартер'],
    [/electric fan|radiator fan/i, 'вентилятор охлаждения'], [/radiator (shutter|blind)/i, 'жалюзи радиатора'],
    [/injector|injection valve/i, 'форсунка'], [/camshaft/i, 'распределительный вал'],
    [/crankshaft/i, 'коленчатый вал'], [/ignition coil/i, 'катушка зажигания'],
    [/glow plug/i, 'свеча накаливания'], [/spark plug/i, 'свеча зажигания'],
    [/throttle/i, 'дроссельная заслонка'], [/boost pressure|charge.air pressure/i, 'давление наддува'],
    [/turbocharger/i, 'турбокомпрессор'], [/mass air|air mass/i, 'расход воздуха'],
    [/intake air|intake manifold/i, 'впуск воздуха'], [/exhaust.gas recirculation|\bEGR\b/i, 'рециркуляция выхлопных газов'],
    [/fuel pressure|rail pressure/i, 'давление топлива'], [/fuel pump/i, 'топливный насос'],
    [/coolant mixing valve/i, 'клапан смешивания антифриза'], [/cooling system/i, 'охлаждение'],
    [/gearshift|gear shift/i, 'переключение передач'], [/clutch/i, 'сцепление'],
    [/yaw rate/i, 'скорость поворота автомобиля'], [/ride height/i, 'высота подвески'],
    [/suspension|damper/i, 'подвеска'], [/air supply/i, 'подача воздуха'],
    [/wiper/i, 'стеклоочиститель'], [/central locking/i, 'центральный замок'],
    [/power window|window lift/i, 'стеклоподъёмник'], [/exterior mirror/i, 'наружное зеркало'],
    [/seat.?belt/i, 'ремень безопасности'], [/sunroof|sun shade/i, 'люк или шторка крыши'],
    [/armrest heat/i, 'обогрев подлокотника'], [/door handle/i, 'дверная ручка'],
    [/parking (aid|sensor)/i, 'парктроник'], [/turn indicator|turn signal/i, 'указатель поворота'],
    [/light sensor/i, 'датчик света'], [/low beam/i, 'ближний свет'], [/high beam/i, 'дальний свет'],
    [/air flow|flap motor/i, 'распределение воздуха'], [/heating/i, 'обогрев'],
    [/navigation/i, 'навигация'], [/loudspeaker|speaker/i, 'динамик'], [/antenna|aerial/i, 'антенна'],
    [/microphone/i, 'микрофон'], [/amplifier/i, 'усилитель звука'], [/mobile (phone )?network/i, 'мобильная сеть'],
    [/drivetrain|drive system/i, 'система привода'], [/washer fluid/i, 'жидкость омывателя'],
    [/brake fluid/i, 'тормозная жидкость'], [/brake pad/i, 'тормозные колодки'],
    [/wheel speed/i, 'скорость вращения колеса'], [/vehicle speed|road speed/i, 'скорость автомобиля'],
    [/engine speed/i, 'обороты двигателя'], [/engine torque/i, 'крутящий момент двигателя'],
    [/oil pressure/i, 'давление масла'], [/oil level/i, 'уровень масла'],
    [/oil temperature/i, 'температура масла'], [/coolant temperature/i, 'температура охлаждающей жидкости'],
    [/fuel level|tank level/i, 'уровень топлива'], [/steering angle/i, 'угол поворота руля'],
    [/brake pressure/i, 'давление в тормозной системе'], [/brake light/i, 'стоп-сигналы'],
    [/parking brake/i, 'стояночный тормоз'], [/tyre pressure|tire pressure/i, 'давление в шинах'],
    [/gear selector/i, 'селектор передач'], [/transmission|gearbox/i, 'коробка передач'],
    [/start[ -\/]stop/i, 'система «Старт-стоп»'], [/accelerator pedal/i, 'педаль газа'], [/acceleration/i, 'ускорение'],
    [/high.voltage battery|traction battery/i, 'тяговая батарея'], [/battery|state of charge/i, 'аккумулятор'], [/alternator/i, 'генератор'],
    [/air conditioning|a\/c compressor/i, 'кондиционер'], [/climate/i, 'климатическая установка'],
    [/exhaust gas temperature/i, 'температура выхлопа'], [/particulate filter/i, 'сажевый фильтр'],
    [/oxygen sensor/i, 'датчик кислорода'], [/coolant pump/i, 'насос охлаждения'],
    [/charging/i, 'зарядка'], [/inverter/i, 'инвертор'], [/headlight|headlamp/i, 'фара'],
    [/interior light/i, 'освещение салона'], [/tailgate/i, 'крышка багажника'],
    [/seat heating/i, 'обогрев сиденья'], [/seat pneumatics/i, 'пневматика сиденья'],
    [/airbag/i, 'подушки безопасности'], [/ultrasonic sensor/i, 'ультразвуковой датчик'],
    [/radar/i, 'радар'], [/camera/i, 'камера'], [/steering/i, 'рулевое управление'],
    [/braking|brake/i, 'тормозная система'], [/fuel/i, 'топливная система'],
    [/exhaust/i, 'выхлопная система'], [/coolant/i, 'охлаждающая жидкость'],
    [/engine|^D[MD]E\d?\b/i, 'двигатель'], [/^(EGS|SMG|DKG)\b/, 'коробка передач'],
    [/^(?:HU-H|CIC|Head unit)\b/i, 'мультимедиа'], [/^DSC\b/, 'система стабилизации'],
    [/^KOMBI\b/, 'панель приборов'], [/^BDC\b/, 'электроника кузова'],
    [/NOx sensor|nitrogen oxide probe/i, 'датчик оксидов азота'], [/tank leak/i, 'герметичность бака'],
    [/temperature sensor/i, 'датчик температуры'], [/pressure sensor/i, 'датчик давления'],
    [/position sensor|sensor for position/i, 'датчик положения'], [/level sensor/i, 'датчик уровня'],
    [/electric (?:drive|motor)/i, 'электропривод'], [/power converter|DC.DC converter/i, 'преобразователь питания'],
    [/supply voltage|voltage supply|power supply/i, 'электропитание'], [/hydraulic/i, 'гидравлика'],
    [/seat adjustment/i, 'регулировка сиденья'], [/seat back|backrest/i, 'спинка сиденья'],
    [/seat\b/i, 'сиденье'], [/door\b/i, 'дверь'], [/button/i, 'кнопка'],
    [/instrument (?:cluster|panel)/i, 'панель приборов'], [/audio bus/i, 'связь аудиосистемы'],
    [/ethernet/i, 'сетевая связь'], [/SecOC|secure bus communication/i, 'защищённая связь блоков'],
    [/secure feature activation/i, 'активация функций'], [/secure token/i, 'авторизация'],
    [/communication|\bLIN\b|\bCAN\b|FlexRay/i, 'обмен данными'], [/coding/i, 'кодирование блока'],
    [/software/i, 'программное обеспечение'], [/hardware/i, 'электроника блока'],
    [/\bsensor\b/i, 'датчик'], [/\bvalve\b/i, 'клапан'], [/\bpump\b/i, 'насос'],
    [/\btemperature\b/i, 'температура'], [/\bvoltage\b/i, 'напряжение'],
    [/\bpressure\b/i, 'давление'], [/\bcurrent (?:too|above|below|limit|monitor)/i, 'сила тока'],
    [/\bcircuit\b/i, 'электрическая цепь'], [/\b(?:message|telegram)\b/i, 'обмен данными']
];
const issues = [
    [/(?:message|telegram|signal).*(?:outdated|too old|not up.to.date)/i, 'Полученные данные устарели'],
    [/\b(?:check|verification) (?:failed|unsuccessful)/i, 'Проверка не пройдена'],
    [/\bmisfires?(?: detected|, cylinder|: emission| with fuel| during|, several)/i, 'Зафиксированы пропуски воспламенения'],
    [/transport mode (?:is )?activ(?:e|ated)\b/i, 'Включён транспортный режим'],
    [/not been coded|not coded/i, 'Не выполнено кодирование блока'],
    [/temporarily deactivated due to current overload/i, 'Временное отключение из-за перегрузки по току'],
    [/shut down due to excessive internal temperature/i, 'Отключение из-за перегрева'],
    [/not responding|no response from/i, 'Нет ответа от устройства'],
    [/jammed|mechanically blocked/i, 'Механизм заклинило'],
    [/checksum|check sum|\bcrc\b/i, 'Данные не прошли проверку целостности'],
    [/alive counter|rolling counter|sequence counter/i, 'Нарушена последовательность данных'],
    [/missing (?:can )?message|no (?:can )?message|(?:message|telegram|signal).*(?:absent|missing|not received|timeout)|timeout.*message/i, 'Блок не получил ожидаемые данные'],
    [/(invalid|not valid|implausible|faulty).*(signal|message|telegram)|(signal|telegram|message).*(invalid|not valid|implausible|faulty)/i, 'Блок получил недостоверные данные'],
    [/communication.*(fault|error|interrupted|failure|lost|timeout|problem)|(?:impaired|faulty|no|fault in) communication|lost communication|bus.off/i, 'Нарушена связь между блоками'],
    [/short.*(?:open circuit|circuit open|break|disconnected)|(?:circuit open|open circuit|break|disconnected).*short/i, 'Возможен обрыв или короткое замыкание'],
    [/short.*(?:ground|earth).*(?:positive|battery|B\+)|short.*(?:positive|battery|B\+).*(?:ground|earth)/i, 'Замыкание на массу или на плюс'],
    [/short (?:circuit )?to (?:ground|earth|B-)/i, 'Замыкание на массу'],
    [/short (?:circuit )?to (?:battery|positive|B\+|supply)/i, 'Замыкание на плюс питания'],
    [/short[ -]circuit/i, 'Короткое замыкание'],
    [/circuit open|open circuit|(?:line|wire|wiring|cable) (?:break|disconnected)|disconnected line/i, 'Обрыв электрической цепи'],
    [/undervoltage|voltage (?:is )?too low/i, 'Слишком низкое напряжение'],
    [/overvoltage|voltage (?:is )?too high/i, 'Слишком высокое напряжение'],
    [/overheat|temperature (?:is )?too high/i, 'Слишком высокая температура'],
    [/implausible|plausibility|not plausible|implausibly/i, 'Обнаружено несоответствие показаний'],
    [/internal (?:fault|error|malfunction|failure)|fault inside unit/i, 'Внутренний сбой'],
    [/not calibrated|calibration missing/i, 'Нет калибровки'],
    [/fault in control unit|internal (?:software |hardware )?fault/i, 'Внутренний сбой блока'],
    [/\b(?:value|signal|voltage|temperature|pressure|current) (?:is )?(?:too|excessively) high/i, 'Значение выше допустимого'],
    [/\b(?:value|signal|voltage|temperature|pressure|current) (?:is )?(?:too|excessively) low/i, 'Значение ниже допустимого'],
    [/faulty|defective|malfunction|failure|\bfault\b|\berror\b/i, 'Зарегистрирован сбой']
];
function readable(value) {
    // Keep BMW abbreviations, hex IDs and model names, never mixed English sentences.
    return typeof value === 'string' && /[А-Яа-яЁё]/.test(value) &&
        !/\b(message|absent|receiver|sender|transmitter|telegram|signal|invalid|missing|fault|error)\b/i.test(value) &&
        !/[a-z]{3,}/.test(value.replace(/0x[0-9a-f]+|iDrive|xDrive|Bluetooth|Apple|CarPlay|AdBlue|ConnectedDrive|Auto Start.Stop|M Drive|Valvetronic|FlexRay|Ethernet|NOx|Rail|BMW/gi, ''));
}
const UNKNOWN = 'Для этого кода нет точной расшифровки. Уточните его по типу блока';
function fault(key, source, translated) {
    const known = Object.prototype.hasOwnProperty.call(familiar, key) && familiar[key];
    if (known && known[0].test(source)) return known[1];
    if (Object.prototype.hasOwnProperty.call(simple, source)) return simple[source];
    const catalog = String(translated || '')
        .replace(/Secure Feature Activation/gi, 'защищённой активации функций')
        .replace(/Secure Token/gi, 'ключ доступа')
        .replace(/\s*\([A-Za-z0-9]+_[A-Za-z0-9_]+\)/g, '')
        .replace(/ERROR RAM/g, 'ошибка оперативной памяти')
        .replace(/Security Error/ig, 'защиты').replace(/, Sender /g, ', отправитель ')
        .replace(/RAD_ON-Signal/g, 'RAD_ON').replace(/ \/ electrical error$/i, '');
    const ru = readable(catalog) ? catalog : readable(source) ? source : '';
    // The part after "receiver" identifies network endpoints, not the failed signal.
    // "Short to battery" describes the circuit fault, not the battery's condition.
    const topic = source.split(/,\s*(?:receiver|recipient|sender|transmitter|receiving|sending)\b/i)[0]
        .replace(/short (?:circuit )?to (?:the )?battery( voltage)?/ig, '');
    // Do not turn a negation / alternative into a definite diagnosis.
    const uncertain = /\b(no fault|no error|not defective|not jammed|not blocked|not overheated|not active|fault.free)\b/i.test(source);
    const issue = !uncertain && issues.find((p) => p[0].test(source));
    const communication = /\b(message|telegram|signal)\b/i.test(source);
    if (ru && (!issue || !communication)) return ru;
    const match = subjects.find((p) => p[0].test(topic));
    let subject = match && match[1];
    if (ru) {
        const name = /^(?:Сообщение|Сигнал)\s*\(([^()]*)\)/i.exec(ru);
        const item = name && name[1].replace(/(?:^|,\s*)(?:0[xх][0-9a-f]+|\d+\.\d+\.\d+)(?:,\s*|$)/ig, ' ').trim();
        if (item && /[А-Яа-яЁё]/.test(item)) subject = item;
        if (!subject || !/данные|последовательность|проверку целостности/i.test(issue[1])) return ru;
    }
    const fuse = /electronic fuse (\d+)/i.exec(topic);
    const cylinder = /(?:cyl\.|cylinder)\s*(\d+)\b/i.exec(topic);
    if (fuse) subject = 'электронный предохранитель ' + fuse[1];
    else if (cylinder) subject = (subject ? subject + ', ' : '') + 'цилиндр ' + cylinder[1];
    if (issue && (subject || issue[1] !== 'Зарегистрирован сбой'))
        return issue[1] + (subject ? ' — ' + subject : '');
    if (subject) return subject[0].toUpperCase() + subject.slice(1) + '. Точная причина не указана';
    return UNKNOWN;
}

const messages = {
    'check engine oil level': 'Проверьте уровень масла в двигателе',
    'check engine': 'Предупреждение о работе двигателя', 'engine malfunction': 'Сбой в работе двигателя',
    'check tire pressure': 'Проверьте давление в шинах', 'check tyre pressure': 'Проверьте давление в шинах',
    'washer fluid level low': 'Мало жидкости в бачке омывателя', 'top up washer fluid': 'Долейте жидкость омывателя',
    'brake pads worn': 'Износ тормозных колодок', 'brake fluid level low': 'Низкий уровень тормозной жидкости',
    'parking brake malfunction': 'Сбой стояночного тормоза', 'abs malfunction': 'Сбой антиблокировочной системы тормозов',
    'dsc malfunction': 'Сбой системы стабилизации', 'restraint system': 'Предупреждение о подушках и ремнях безопасности',
    'battery discharged': 'Аккумулятор разряжен', 'coolant temperature high': 'Высокая температура охлаждающей жидкости',
    'engine oil level low': 'Низкий уровень масла в двигателе',
    'engine oil pressure low': 'Низкое давление масла в двигателе',
    'drive system': 'Предупреждение о работе привода', 'drivetrain': 'Предупреждение о работе привода',
    'drivetrain malfunction': 'Сбой в работе привода', 'high-voltage system': 'Высоковольтная система',
    'charging not possible': 'Зарядка невозможна', 'brake system': 'Предупреждение о тормозной системе',
    'steering malfunction': 'Сбой рулевого управления', 'air conditioning restricted': 'Работа кондиционера ограничена',
    'transmission': 'Предупреждение о коробке передач', 'transmission malfunction': 'Сбой коробки передач',
    'low washer fluid': 'Мало жидкости в бачке омывателя', 'washer fluid low': 'Мало жидкости в бачке омывателя',
    'low tire pressure': 'Низкое давление в шинах', 'low tyre pressure': 'Низкое давление в шинах',
    'tire pressure low': 'Низкое давление в шинах', 'tyre pressure low': 'Низкое давление в шинах',
    'flat tire': 'Спущена шина', 'flat tyre': 'Спущена шина', 'door open': 'Открыта дверь',
    'hood open': 'Открыт капот', 'bonnet open': 'Открыт капот', 'tailgate open': 'Открыт багажник',
    'parking brake': 'Стояночный тормоз', 'battery discharge': 'Разряд аккумулятора',
    'increased battery discharge': 'Повышенный разряд аккумулятора', 'low battery': 'Низкий заряд аккумулятора',
    'low fuel': 'Мало топлива', 'engine overheating': 'Перегрев двигателя',
    'engine temperature high': 'Высокая температура двигателя', 'coolant level low': 'Низкий уровень охлаждающей жидкости',
    'check coolant level': 'Проверьте уровень охлаждающей жидкости', 'service required': 'Требуется обслуживание',
    'engine oil': 'Моторное масло', 'brake fluid': 'Тормозная жидкость', 'vehicle check': 'Осмотр автомобиля',
    'front brake pads': 'Передние тормозные колодки', 'rear brake pads': 'Задние тормозные колодки'
};
function message(item, translated, service) {
    const source = String(item.name || '').trim();
    const key = source.toLowerCase().replace(/[.!]+$/, '').replace(/\s+/g, ' ');
    const known = Object.prototype.hasOwnProperty.call(messages, key) && messages[key];
    const text = known || (readable(source) && source) || (readable(translated) && translated);
    const id = item.id == null ? '' : String(item.id);
    if (service) return text || 'Обслуживание ' + id;
    // A partial match is a topic only. The original warning may include
    // instructions which cannot safely be reconstructed from a short name.
    const topic = !text && subjects.find((p) => p[1] !== 'обмен данными' && p[0].test(source));
    const alert = text || (topic ? topic[1][0].toUpperCase() + topic[1].slice(1) + '. ' : '') +
        'См. предупреждение на панели приборов';
    return (id ? id + ' · ' : '') + alert;
}
const bits = [
    'Последняя проверка выявила ошибку', 'Была ошибка в этом цикле зажигания',
    'Есть отметка об ожидающей ошибке', 'Блок подтвердил ошибку',
    'После сброса проверки ещё не было', 'После сброса была ошибка',
    'В этом цикле проверки ещё не было', 'Блок запросил включение индикатора'
];
module.exports = { bits, detail, unit, fault, message, UNKNOWN };
