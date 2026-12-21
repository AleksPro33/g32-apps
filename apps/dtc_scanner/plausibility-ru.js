'use strict';

const words = {
    'Speed against rpm': 'Скорость и обороты', 'Oil against coolant': 'Масло и антифриз',
    'G against speed change': 'Ускорение и скорость', 'Outside temperature': 'Температура снаружи',
    'Signals on time': 'Обновление данных', OK: 'Норма', ODD: 'Расхождение', LATE: 'Задержка', 'NO DATA': 'Нет данных',
    oil: 'масло', coolant: 'антифриз', sent: 'датчик', 'from speed': 'по скорости',
    rpm: 'Обороты', speed: 'Скорость', 'forward g': 'Ускорение', 'Quiet for': 'Без сигнала',
    'a full bar: quiet 5 times longer than usual (at least 2 s)': 'Полная шкала — пауза в 5 раз дольше обычной, минимум 2 с',
    'No data yet': 'Нет данных', Waiting: 'Ожидание', 'All in agreement': 'Показания согласуются',
    'Two values disagree or one went quiet: look at the card for what and why.': 'Причина расхождения или задержки указана в карточке.',
    'Every pair of values that has to agree does.': 'Расхождений пока нет.',
    'When a check disagreed: the last 30 minutes': 'Расхождения за последние 30 минут',
    'Nothing found yet: every pair has agreed so far.': 'Расхождений пока не зафиксировано.',
    'How the Plausibility tab works': 'Как работает сверка показаний',
    'It compares values that have to agree.': 'Сверка связанных показаний',
    'Speed and rpm must sit on one of your gears; oil and coolant must stay close once warm; the forward g the car sends must match how fast the speed changes; the outside temperature cannot jump.':
        'Приложение сопоставляет скорость с оборотами на передаче, температуры масла и антифриза после прогрева и ускорение с изменением скорости. Отдельно проверяет скачки наружной температуры.',
    "It watches each signal's rhythm.": 'Паузы между сигналами',
    'rpm, speed and g arrive many times a second while driving. One that goes quiet for five times its usual gap is LATE.':
        'При движении обороты, скорость и ускорение обновляются несколько раз в секунду. Задержка отмечается, когда пауза достигает пяти обычных интервалов и длится хотя бы 2 с.',
    'It cannot say which one is wrong.': 'Что означает расхождение',
    'ODD means two values disagree: one of the sensors, a wiring fault, a slipping clutch, a steep hill. Use it as a pointer for a closer look next to the faults, not as a verdict.':
        'Расхождения возможны из-за датчика, проводки, проскальзывания сцепления или крутого уклона. Для поиска причины сопоставьте показания с кодами ошибок.',
    'It learns your car first.': 'Когда начинаются проверки',
    'The gears are learned from steady driving (kept between drives); oil and coolant are compared after 10 min with the coolant at 80 C; nothing while parked. It checks while the Fault Scanner is on screen.':
        'Передачи определяются при равномерном движении и запоминаются между поездками. Масло и антифриз сравниваются после 10 мин прогрева при температуре антифриза от 80 °C. Для сверки оставьте сканер открытым.',
    'Read only: it uses what the car sends the head unit anyway and asks nothing of any control unit. Settings > Plausibility checks turns it off.':
        'Приложение читает данные, которые автомобиль уже передаёт на экран. Сверку можно отключить в настройках.',
    'Waiting for the car': 'Ожидание данных автомобиля', Shifting: 'Переключение передачи',
    'Waiting for oil and coolant': 'Ожидание температур масла и антифриза', 'Waiting for forward g': 'Ожидание данных ускорения',
    'Compared above 20 km/h': 'Сверка при скорости выше 20 км/ч', 'Waiting for the outside temperature': 'Ожидание наружной температуры',
    'Checked while driving': 'Проверка во время движения', 'rpm, speed and g arrive on time': 'Обороты, скорость и ускорение обновляются вовремя',
    now: 'сейчас', '0 km/h': '0 км/ч'
};

const patterns = [
    [/^Learning the gears: (\d+) of at least 2 so far$/, 'Определено передач: $1. Нужно хотя бы 2'],
    [/^(\d+) gears learned; checked above 30 km\/h$/, 'Определено передач: $1. Сверка выше 30 км/ч'],
    [/^On gear (\d+): ([\d.]+) rpm per km\/h$/, 'Передача $1: $2 об/мин на км/ч'],
    [/^([\d.]+) rpm per km\/h is on no gear for (\d+) s:.*$/, '$1 об/мин на км/ч уже $2 с вне известных передач. Возможны проскальзывание или ошибка показаний.'],
    [/^Oil (-?\d+) C is (\d+) C below the coolant after (\d+) min with the coolant warm$/, 'Масло $1 °C, ниже антифриза на $2 °C после $3 мин прогрева.'],
    [/^Warming up: compared after 10 min with the coolant at 80 C or more \((\d+) so far\)$/, 'Прогрев: $1 из 10 мин при температуре антифриза от 80 °C'],
    [/^Oil (-?\d+) C, coolant (-?\d+) C$/, 'Масло $1 °C, антифриз $2 °C'],
    [/^Oil jumped (\d+) C in ([\d.]+) s$/, 'Температура масла изменилась на $1 °C за $2 с'],
    [/^Coolant jumped (\d+) C in ([\d.]+) s$/, 'Температура антифриза изменилась на $1 °C за $2 с'],
    [/^Sent ([-\d.]+) g, the speed change says ([-\d.]+) g, three times in a row \(a steep hill does this too\)$/, 'Датчик: $1 g, по скорости: $2 g. Три расхождения подряд. Возможен крутой уклон.'],
    [/^Sent ([-\d.]+) g, from the speed ([-\d.]+) g$/, 'Датчик: $1 g, по скорости: $2 g'],
    [/^Jumped from ([-\d.]+) to ([-\d.]+) C in ([\d.]+) s$/, 'Скачок с $1 до $2 °C за $3 с'],
    [/^([-\d.]+) C, no sudden jumps$/, '$1 °C, без резких скачков'],
    [/^(\d+) found so far: History \(Plausibility again\)$/, 'Событий в истории: $1'],
    [/^Found \((\d+), newest first\)$/, 'События: $1, сначала новые'],
    [/^Every pair of values that has to agree does\. (\d+) not checked yet\.$/, 'Расхождений пока нет. Ожидают данных: $1'],
    [/^(\d+) min ago$/, '$1 мин назад'], [/^([\d.]+) s$/, '$1 с'], [/^([\d.]+)k rpm$/, '$1 тыс.']
];

function translate(value) {
    if (Object.prototype.hasOwnProperty.call(words, value)) return words[value];
    if (/^(rpm|speed|forward g) quiet /.test(value)) {
        return value.replace(/(rpm|speed|forward g) quiet ([\d.]+) s \(usually every (\d+) ms\)/g,
            (_, signal, age, gap) => words[signal] + ': пауза ' + age + ' с, обычно ' + gap + ' мс');
    }
    if (/^\d+ (odd|late)/.test(value)) return value.replace(/(\d+) odd/, 'Расхождений: $1').replace(/(\d+) late/, 'Задержек: $1');
    for (const pair of patterns) if (pair[0].test(value)) return value.replace(pair[0], pair[1]);
    return /[a-z]{3,}/i.test(value) ? 'Подробности проверки недоступны' : value;
}
module.exports = { translate };
