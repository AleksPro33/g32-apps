# Live Data

## G32 630d · 1.3.9

- На «Приборах», «Двигателе» и в «Поездках» работает один источник DDE 4456. В л/ч показано секундное среднее блока. С 5 км/ч при свежей скорости приложение вычисляет мгновенный расход в л/100 км. При потере скорости остаётся только л/ч. На этом DDE счётчик впрыска и OBD 5E не подставляются при потере связи. Настройки единиц применяются при выводе.
- В «Поездках» верхняя строка показывает расход сейчас и объём за измеренные интервалы местной поездки. При наличии цены выводится стоимость. При непрерывных данных скорости показываются путь и после 1 км средний расход за измеренные интервалы. Пропуски отмечаются. Ниже сохранены отдельные показатели BMW, архив и итоги за исходные периоды БК. Интервалы DDE сохраняются в виде сумм в поле dde файла data/trips.json.
- При включённых поездках и работающем двигателе опрос продолжается при скрытой MAIN, если MGU создала интерфейс RHMI. Для запуска без RHMI остаётся пассивная запись впрыска. До полного сканирования достаточно чтения F150 у 0x12. Запрос 4456 проходит через общую очередь только при подтверждённом 0F1FE8 / D83BX7C0. Минимальный интервал после ответа 1 с, срок значения 3,5 с. Ожидание после временного отказа 3 с. Отказ 31 останавливает повтор до следующего сканирования. При выключенных поездках расход можно смотреть на приборах.
- После успешного appStatus для локального пакета в SDK 26.23.1 первое точное сообщение о пустой секции Provisioning этого приложения получает SDK_INFO в файле приложения. Повтор, чужая секция, ошибка или неудачный запуск сохраняют предупреждение. Исходный журнал SDK не меняется.
- После сборки проверить node tests-vehicle/dde-trips.js, node tests-vehicle/dashboard.js и node tests-vehicle/live-startup.js.

## G32 630d · 1.3.8

- При AUTOSTART подписки поездок запускаются сразу. Кнопки и изображение MAIN, строки SETTINGS отправляются при показе соответствующего экрана. Виджет обновляется отдельно.
- Локальный пакет с совпадающим идентификатором, без входа пользователя и без конфигурации аналитики использует отправку appStatus на SDK 26.23.1. Для остальных профилей сохраняется штатный запуск SDK.
- На сводке «Двигатель» для DDE 12 / 0F1FE8 / D83BX7C0 выводится прямой расход. Источник — [SG_FUNKTIONEN, D83BX7C0, ревизия 22.010](https://emdzej.github.io/ediabasx-docs-sgbd/sgbd/D83BX7C0/#sg_funktionen), FlSys_dvolFlConsAvrg. Ответ 62 44 56 00 0D соответствует 0,65 л/ч. Блок усредняет расход за секунду, шаг 0,05 л/ч. Опрос через общую очередь не чаще раза в секунду только при показе сводки. Показание истекает через 3,5 с. Запрос не входит в «Прочитать всё» и фоновую запись. Источник расхода в «Поездках» и калибровка счётчика не изменены.
- Проверка после сборки — node tests-vehicle/live-startup.js, node tests-vehicle/dde-direct.js и node tests-vehicle/dashboard.js.

## G32 630d · 1.3.7

Для проверки расхода приложение запрашивает автозапуск у MGU. При фоновом запуске без экрана оно слушает штатные сигналы BMW через SOME/IP. Если есть экран, используются подписки «Поездок», в том числе когда окно скрыто. Отдельно открывать Hunter не нужно. Служебный запуск CONFIG_STATE без экрана пропускается. «Поездки» и «Запись впрыска для сверки с БК» включены по умолчанию. Отключение любой настройки, деморежим и общая остановка прекращают запись.

Файл `data/injection-check.json` локальный. Запись попадает на диск после признака движения или прироста пути. Для каждого непрерывного участка сохраняются границы, суммарное приращение 16-битного счётчика, число сообщений и переходов через ноль, наибольшая пауза, последние 180 минутных точек [время мс, код, сумма, сообщения, переходы], точки БК from и to и причина окончания. Периодическое сохранение раз в 30 с и при штатном выходе. После аварийного завершения возможна потеря хвоста. Сохраняются текущий участок, последние 8 пригодных для сравнения и 8 неполных. Данные не отправляются по сети.

При потере CDS2, недопустимом коде, скачке, паузе свыше 1,5 с, переводе часов назад, смене периода или повторном запуске отсчёты разных участков не суммируются. Если нет уточнённого пути и среднего за активный период STARTOFDRIVING, пригодной пары границ нет. Нулевой путь задаёт начальный нулевой объём. Сравнение использует разницу двух произведений пути на средний расход, делённую на 100. Поле comparison.estimate равно 3600 × разница литров ÷ приращение между этими границами. Рабочие ограничения составляют 10 км, 60 с и не более 10 % отклонения от округления пути и среднего на полшага. Задержка сигналов и физическая точность этими ограничениями не оцениваются. Сверять на нескольких поездках. В рабочую калибровку оценка не переносится.

После сборки проверить `node tests-vehicle/injection.js` и `node tests-vehicle/dashboard.js`. Первый тест запускает фоновый обработчик на имитации сигналов, второй проверяет запись со скрытым экраном.

## G32 630d · 1.3.6

На сводке «Двигатель» наддув теперь указан относительно атмосферы. Для DDE 0F1FE8 / D83BX7C0 из фактического давления A по PID 70 вычитается текущее атмосферное давление DDE по PID 33. Разность вычисляется в кПа до перевода в выбранные единицы и округления. Значение ниже атмосферного сохраняет знак. Для проверки на стенде сохранены примеры кадров, включая 103,28125 кПа и 99 кПа, что даёт 0,04 бар.

Дополнительное чтение PID 33 идёт через общую очередь только на открытой сводке двигателя при поддержке обоих каналов. Интервал после успеха для 33 составляет минимум 5 с, предел свежести 10 с. Для 70 сохранены 1,5 и 3,5 с. Если данных нет, отображается причина. Фиксированная атмосфера и задание регулятора не используются. Отдельные показания OBD и штатный прибор FES не изменены. Проверки после сборки выполняют `node tests-vehicle/dde-direct.js` и `node tests-vehicle/dashboard.js`.

## G32 630d · 1.3.5

«Опрашивать блоки при открытии» включено по умолчанию. Через 1,5 с после появления основного экрана приложение проверяет готовность диагностики. Если служба ещё запускается, ждёт до 12 с без обращения к машине. Если очередь занята или никто не ответил, приложение повторит общий запрос через 3 с, затем через 6 с после предыдущей попытки. Перед каждым запросом снова проверяется готовность. При закрытии экрана ожидание отменяется. Если список пуст, следующее открытие даёт новую попытку. Полученный список сохраняется на время работы приложения. Ручная кнопка остаётся доступной и при отсутствии общего ответа может опросить адреса по отдельности.

После сборки запустите `node tests-vehicle/auto-scan.js`. Проверка использует имитацию очереди и часов.

## G32 630d · 1.3.4

- При недействительном коде программы в D используется свежий MDrive. Явный возврат в обычный режим или выход из D отменяет предыдущие S/M.
- Запоздалое чтение не замещает более новое уведомление. Для давления и поездки учитывается смена единицы и начала поездки.
- После разрыва отсчётов свыше 5 с локальный счётчик помечает расход и стоимость неполными. Итоги штатного БК считаются отдельно.
- На экране «Двигатель» для 0F1FE8 / D83BX7C0 выводится BP_A_ACT по OBD 70. Используется значение канала A, переданное DDE, без вычитания атмосферного давления. Задание регулятора и FES в эту строку не подставляются. Маска должна разрешать фактическое давление. Если такого поля нет, повторное чтение прекращается до нового сканирования. При потере данных показание истекает через 3,5 с.
- Строка «Расход топлива · DDE 5E» требует подтверждения PID в карте блока. Без поддержки 5E запрос не отправляется. На этом G32 в двух картах 27 декабря 5E отсутствовал. При наличии PID после пропадания откалиброванного счётчика доступен резервный опрос.
- Отдельные проверки после сборки выполняют `node tests-vehicle/dde-direct.js`, `node tests-vehicle/dashboard.js`, `node tests-vehicle/live-sources.js`, `node tests-vehicle/trip-totals.js` и `node kit/tools/test_signals_poll.js`.

## G32 630d · 1.3.3

- «Приборы» и сигнал «Передача» показывают D8, S8 или M8 по номеру передачи и программе АКПП. Кнопка SPORT в выборе режима движения не определяет программу коробки.
- Программа приходит через Powertrain.dataDisplayGearboxSecure (dummy2), резерв через MDrive.dataDisplayGearbox (displayProgramGearbox). Приоритет у Powertrain. Без свежего подтверждения S или M остаётся обычное обозначение передачи. Дополнительного опроса ЭБУ нет.

## G32 630d · 1.3.2

- На «Приборах» и «Двигателе» видно масло АКПП из подтверждённого GSZFB1. Опрос от 10 с, после 20 с без обновления появляется прочерк. Резервный DA12 требует изменения показания.
- Обороты и ОЖ обеих сводок используют BMW CDS. Более свежий OBD может подменить затихший поток с указанием источника. Для температур CDS предусмотрено повторное чтение после 10 с тишины. Для давления требуется известная единица BMW.
- Сажа на «Приборах» опрашивается от 10 с, режим и запрос прожига от 5 с. Давность DPF ограничена 15 с. Показания ЭБУ из каталога, оценочные коэффициенты и отсутствие запроса на регенерацию подписаны отдельно.
- При неполной карте PID повторяется недостающая часть. В журнале visible samples указаны число получений за окно, средний и максимальный интервал в мс. Это интервалы получения в приложении, включая повторные чтения.
- Отделены локальная поездка, текущие данные БК и сохранённые итоги. При смене валюты задайте цену литра заново. Пробег до замены масла считается от ориентира владельца без CBS.
- На главной странице две шкалы оборотов и температуры масла ДВС. «Блоки» показывают по девять карточек. Поддержка изображений mgu-render/1 сохранена с 1.3.1. Целевая совместимость ES2017, Node.js 8.7+.

## G32 630d · 1.2.39

- Согласованы недопустимые значения (sentinel) `signals.js` со схемой SOME/IP этой MGU (`d=4095` для `KombiIF.statusBordcomputerAverage`, `rideDurationHours`, `FES.statusVehicleDynamicEngineMaxValue`, `pitch`, `LaneSlope`, `MassVehicle`, `DSC.qualifierFunction*`; `d=63` для `statusBrakingDriver`).
- При смене единицы давления (`statusNewCurrentUnitsStatusExt`) очищается также `boost` (`FES.statusSwitchDriveDynamicSport2`), чтобы исключить пересчёт старых значений в новой единице.
- Исправлена сетка вкладки «Блоки»: `CARDS = 25` (`5×5`, высота карточки `68 px`), добавлена постраничная навигация «Назад» / «Дальше» — все 33 блока G32 (включая `KOMBSP18`, `ATM02`, `HU_MGU`, `ZBE6`, `FAS_G11`, `BFS_G11`, `VDP_G11`, `IHKA_G11`) теперь помещаются в экран `1600×520` без обрезки и доступны по тапу и шайбе.
- В `trips.js` (`total()`) добавлена верхняя граница даты (`<= сегодня`), чтобы повреждённая запись из-за скачка часов (`2179-06-05`) не попадала в сводки дня, недели и месяца.
- `trips.json` сохраняется также при скрытии экрана `MAIN` (при наличии несохранённых изменений).
- Заголовок виджета локализован через `translate('Live Data')` («Параметры»).
- В `ru.json` добавлены переводы заголовков таблицы Hunter (`Before` → «До», `Times` → «Раз», `Trace` → «График»).

## G32 630d · 1.2.38

Если на экране показаны сигналы автомобиля и заряд 12 В не обновлялся 30 секунд, приложение запрашивает только statusBattery2 через уже открытое соединение CDS. Ответ учитывается при значении от 0 до 100 % и отсутствии более нового события. Ошибки чтения не продлевают срок показания в 60 секунд. Первые шесть результатов повторного чтения отмечены в журнале как `CDS battery refresh`.

Для сверки мгновенного расхода включить запись поездок в обычном режиме, открыть Hunter и перейти из него в штатный БК «С начала поездки». При работающем процессе в течение первых 90 секунд после выхода из Hunter журнал получает до пяти строк `BMW current STARTOFDRIVING` в секунду с единицей, Digit, Scale и средним кодом. Используются только новые ответы ResetLogic2 для активного периода с единственной строкой STARTOFDRIVING. Дополнительных подписок и пересчёта в литры нет. Код 999 сам по себе не даёт расход в л/ч.

Проверка — `node tests-vehicle/battery-current.js`.

## G32 630d · 1.2.37

«Итого» учитывает только сохранённые поездки BMW из bmw-trips.json. Строка «Последние 5 завершённых» исключает текущую поездку. Остальные сводки включают её один раз. В расчёте участвуют до 30 завершённых периодов и текущий. День определяется по местной дате начала поездки, интервалы 7 и 30 дней включают сегодняшний день. Если в этом окне было больше поездок, чем сохранилось, показана сумма по сохранённым.

Расход за период равен сумме литров, делённой на общий путь и умноженной на 100. Стоимость складывается из сохранённых сумм до округления. При неизвестном расходе одной из поездок общий путь остаётся, литры и расход за период скрыты. При недостающей цене или несовпадающей валюте скрыта стоимость. Прежние записи остаются в «Архиве». При ошибочной дате начала, в том числе из-за скачка часов в 2179 год, показано «Дата неизвестна». Файлы и даты архива не исправляются задним числом.

На первой странице приборов убрана подпись «Сверить с БК 1». Для каждого колеса выведены давление и цель TPMS в барах и температура. При отличии показаний от цели в любую сторону цвет меняется от янтарного до оранжево-красного по мере увеличения разницы в десятых бара. Это сравнение показаний, без порога опасности. При отсутствии цели или факта сравнения нет.

Проверки после сборки — `node tests-vehicle/trip-totals.js`, `node tests-vehicle/live-sources.js`, `node tests-vehicle/dashboard.js`.

## G32 630d · 1.2.36

«История BMW» хранит 30 завершённых периодов STARTOFDRIVING, по пять строк на странице. «Раньше» и «Новее» переключают страницы. После первого запуска список пуст до подтверждения следующего периода. «Архив» открывает до пяти старых записей приложения на момент перехода. Пропущенное топливо в архиве не восстанавливается. «Итого» и пользовательские приборы по-прежнему используют отдельный локальный счётчик trips.json.

При включённых поездках в реальном режиме приложение читает штатные показатели и за пределами вкладки, пока процесс работает. Во время просмотра Hunter используются его подписки на ResetLogic2 и ConsumptionHistory2/3. Для записи нужны согласованные данные БК и приборки. Смена даты и времени начала с точностью до секунды закрывает предыдущую поездку только после повторных показаний обеих служб. Простои, пропуски данных, скачок времени МГУ в 2179 год и перезапуски приложения сами по себе поездку не завершают. Нулевые по пути периоды пропускаются.

Запись содержит последний согласованный путь, длительность и средние показатели BMW. Литры рассчитаны по пути и среднему расходу БК, стоимость по цене на момент записи. При смене валюты суммы в другой валюте скрыты. Максимальная скорость и бак отражают только полученные показания. Начальный уровень запоминается в первые две минуты до 1 км пути. При позднем запуске вместо него виден прочерк. При остановке процесса до завершения поездки последние изменения могут не попасть в историю.

Текущая поездка, завершённые периоды и копия архива хранятся в data/bmw-trips.json. Обновление через временный файл при смене периода, периодически при изменениях и при штатном выходе. Неизвестный формат не перезаписывается. Проверки после сборки — `node tests-vehicle/trip-history.js`, `node tests-vehicle/live-sources.js`, `node tests-vehicle/board-trip.js`, `node tests-vehicle/dashboard.js`.

## G32 630d · 1.2.35

На G32 ConsumptionHistory2 передал 1413, 1415, 1417 и 1419 с единицей KM без распознанного периода. Приборка в те же моменты показала 141, 142, 142 и 142 км. При отсутствующем или неопределённом периоде только для этого источника допускается шаг 0,1 км при одновременном выполнении условий.

- В ResetLogic2 активен STARTOFDRIVING. Старт и длительность сверены с приборкой.
- Свежие единица и счётчик переданы в километрах. При округлении до целого километра результат совпадает с wayPassed.
- Служба не сообщала о другом периоде после последнего подтверждения. Выбор другого периода блокирует подстановку.

При отсутствии подтверждения сохраняется показ целых километров при наличии пути. История поездок не изменена.

## G32 630d · 1.2.34

На странице поездки BMW путь отображается с шагом 0,1 км при получении подходящих данных. На время просмотра открываются подписки только для чтения на counterDistance, resetOption и unitDistance служб ConsumptionHistory2 и ConsumptionHistory3. Нужны период STARTOFDRIVING, километры, свежесть менее 8 с и совпадение периода с приборкой. В справочнике нет масштаба UInt32. Для положительного wayPassed проверяются делители 10, 100 и 1000 по целой части или округлению до целого километра. Выбирается только однозначный вариант. Если два подходящих источника расходятся, остаются целые километры приборки. На первом километре при wayPassed = 0 десятые не определяются. Одометр для восстановления дробной части не используется.

Расчёт объёма и стоимости использует отображаемую дистанцию в км. Убрано постоянное предупреждение о сверке средних значений. Их коэффициенты не менялись. В локальном журнале до шести строк `BMW trip distance` за открытие. В values идут две группы для версий 2 и 3 соответственно. В каждой указаны счётчик, период и единица. Поля whole, km и precise позволяют проверить выбор источника. Масштаб требуется подтвердить на машине сравнением с БК.

## G32 630d · 1.2.33

Верхняя панель «Поездок» показывает штатный период BMW STARTOFDRIVING. Время старта и длительность приходят из ResetLogic2.bcDataAll. Путь берётся из KombiIF.wayPassed при совпадении даты, минуты начала и длительности с учётом задержки обновления приборки. Если нет свежей строки ResetLogic2, панель может показать только данные приборки. Полный пробег GWSZ и локальные фрагменты пути не подставляются. При отсутствии данных поля остаются пустыми.

Средняя скорость и средний расход требуют проверки масштаба на автомобиле. Для наблюдавшихся метрических полей используется шаг 0,1. Оценка литров равна пути в целых километрах, умноженному на средний расход за тот же период и делённому на 100. Стоимость считается до округления по цене литра из настроек. При нулевом пути расчёта нет. Локальная история и итоги по записям приложения продолжают работать независимо.

Проверки после сборки — `node tests-vehicle/board-trip.js`, `node tests-vehicle/live-sources.js` и `node tests-vehicle/dashboard.js`.

## G32 630d · 1.2.32

Для проверки штатных поездок откройте Hunter на стоянке на 70–80 секунд в режиме реальных данных. Сбрасывать БК не нужно. Формат локальной записи `fuel check` расширен. В `bc` каждой версии ResetLogic поле `data.trip` содержит только единственную строку STARTOFDRIVING (код 4). Если она отсутствует или неоднозначна, результат null. Сохраняются индекс строки, компоненты dateTimeReset и dateTimeTrip, speedAverage и tachoDigital. У ResetLogic3 также доступно поле counterDistance. Год, единицы и масштаб требуют проверки на автомобиле.

В `travel` отдельно записываются старт поездки по приборке (statusBordcomputerTravelStart), длительность и wayPassed (statusBordcomputerTravelData), одометр (statusRangeTankStatus) и drivenDistance с единицей (ResetLogic2.gwsz). У каждого сигнала свои статус подписки, счётчик ответов и возраст. Через 7 с без обновлений данные скрываются. Периоды приборки и ResetLogic могут различаться. Hunter не меняет историю и расчёт поездок.

## G32 630d · 1.2.31

Hunter сверяет три версии поля bcDataAll при открытой вкладке в режиме реальных данных. Используются чтение при подключении, подписка и повторное чтение с интервалом 5 с. Доступ только к чтению, без сброса БК. После выхода со вкладки подписки закрываются.

В локальном журнале до 60 строк `fuel check` за одно открытие. В bc для каждого ResetLogic указаны состояние службы, статус подписки, число доставок (включая повторное чтение), возраст и данные. Ответ старше 7 с скрывается. Отсутствие данных, пустой список и числовой ноль различаются. В массиве rows на каждый период идут его код, текущее цифровое значение, текущая шкала, среднее цифровое значение и средняя шкала. Первая версия не передаёт обе шкалы. В третьей версии единицы текущего и среднего расхода раздельные. Сырые коды не используются при расчёте поездок.

Для проверки модели счётчика injection содержит пары из смещения времени в мс относительно at и кода впрыска. Сохраняются до 64 сообщений за интервал записи, число пропущенных указано в dropped. Сравнение требует участка без пропусков и независимого значения расхода за тот же период. Порядок проверок после сборки — `node tests-vehicle/fuel-check.js`, `node tests-vehicle/dashboard.js`, `node kit/tools/test_signal_hunter.js`.

## G32 630d · 1.2.30

«Сажа DPF» показывает статус по той же логике, что и приложение «Сажевый фильтр» для DDE 0F1FE8. Жёлтое «Идёт регенерация» означает установленный бит 0x02 в режиме 467E. Если бит сброшен, код запроса 44BB от 4 до 6 даёт «Есть запрос», от 0 до 3 даёт «Нет запроса». Отсутствие свежего валидного ответа обозначено «Статус неизвестен». Успешные показания обновляются с интервалом 10 с и истекают через 20 с. Запрос не читается при активной регенерации. Масса сажи обновляется независимо.

Для проверки расхода откройте Hunter в обычном режиме с подключённой машиной. Пока вкладка видна, до 60 раз за сеанс в локальный журнал приложения попадает строка `fuel check` с интервалом от секунды. Используются уже существующие подписки. Строка содержит только коды ResetLogic для текущего и среднего расхода ДВС, единицы, давность, код среднего БК 1, код скорости (км/ч × 64) и оценку скорости изменения счётчика впрыска. Значение null означает отсутствие пригодного отсчёта. Шкала и единицы ResetLogic требуют сверки с приборкой до подключения к расчётам. Проверки через `node tests-vehicle/fuel-check.js`, `node tests-vehicle/dashboard.js` и `node tests-vehicle/dash-diag.js`.

## G32 630d · 1.2.29

«Приборы» открываются со сводки в метрических единицах. Повторное нажатие вкладки открывает сохранённые наборы. Их порядок в screens.json и выбор виджета сохранены. Сводка сама по себе не занимает слот редактора.

Момент приходит из FES. Текущая мощность в л. с. вычисляется по положительному моменту и оборотам. Границы 800 Н·м и 400 л. с. задают длину шкал. Бак и запас хода передаёт приборка. Средний расход БК 1 с коэффициентом 0,1 требует сверки. Мгновенный расход при наличии потока топлива и скорости показан до 5 км/ч в л/ч, далее в л/100 км. При неизвестной единице TPMS давление скрыто.

При открытой сводке после идентификации блоков общая очередь читает температуру масла АКПП (EGS 0F21D0, GSZFB1, 6000) и массу сажи (DDE 0F1FE8, D83BX7C0, 44BE). Если автосканирование отключено, для этих двух полей откройте «Блоки» и запустите сканирование. Утратившие актуальность значения на сводке заменяются прочерком.

После сборки русской версии проверьте очередь командой `node tests-vehicle/dash-diag.js` и экран командой `node tests-vehicle/dashboard.js`. Обе проверки автономны.

## G32 630d · 1.2.28

На «Приборах» рядом с названием стоит источник. В «Сигналах», «Двигателе» и списках значений блоков для него отведён отдельный столбец. «Детали» добавляют технические имена и сырые коды. «Масштаб?» означает, что перевод кода в физические единицы ещё требует сверки. Если нет свежего сообщения, на приборе виден статус «Устарело». Для передачи учитываются читаемые ответы G32. Таблица ручной коробки G8x исключена из рабочего выбора.

«Поездки» считают путь по скорости и времени. Когда данных о расходе нет или приложение зафиксировало интервалы без расхода, итоговые литры, средний расход и стоимость скрыты. Средние значения БК 1 и БК 2 на странице итогов относятся к собственным периодам приборки. Они не подставляются в поездку. Старые агрегаты по дням сохраняются без пересчёта.

Для проверки собранного приложения добавлен автономный сценарий `node tests-vehicle/live-sources.js` после русской сборки в режиме `--preview-only`. Он проверяет оба экрана приборов, источники, недоступные значения и переходы по страницам поездок.

## G32 630d · 1.2.26

В первом предустановленном наборе обороты, масло, ОЖ и передача. Во втором — бак, запас хода, SOC и температура за бортом. Ранее сохранённые наборы имеют приоритет. Шкала тахометра до 6000 об/мин задаёт диапазон отображения, фактическая отсечка не измерялась. Код масла CDS2, секции бака, тангаж и угол руля доступны в деталях без неподтверждённых единиц. В поездках отображается доля времени с известным расходом.

После «Блоки → Сканировать блоки» откройте «Двигатель». При точном совпадении F150 `0F1FE8` и варианта `D83BX7C0` появится «B57 · DDE + OBD-II». Сводка показывает температуру масла CDS и запас хода с приборки. Показания оборотов, температуры ОЖ, напряжения блока, расхода и температуры воздуха берутся только из поддерживаемых PID. Напряжение относится к блоку управления.

На видимой части списка раз в пять секунд или реже читаются четыре канала DDE из профиля DPF. Это сажа 44BE, зола 44BD, расстояние 44BF и температура перед фильтром 44EF. После устойчивого отказа 11, 12, 31 или 33 повторное чтение канала возможно после нового сканирования. Данные не попадают в фоновый виджет. Полного каталога DDE в сборке нет. Давление 44EB и неподтверждённый наддув для расчётов не используются. При отсутствии совпадения сохраняется стандартный OBD-II.

## История · 1.2.22

В режиме автомобиля вкладка двигателя показывает поддерживаемые OBD-II. Для B57 в поставке нет отдельного каталога DDE. Бензиновые показатели ниже относятся к исходной версии и явной демонстрации. Сохранённые сканы не загружаются как свежие, для обновления списка блоков нужен новый опрос. Старый выбор Auto означает «Только автомобиль».

Срок отображения быстрых сигналов составляет 5 с, других сигналов BMW 60 с, ответов диагностики 15 с. Молчание может означать неизменное значение. После истечения срока приложение не считает его подтверждённым. Расход опирается на поддерживаемый OBD 5E или сигнал BMW, откалиброванный по этому параметру. При отсутствии расхода сумма скрывается. Частичные данные поездки могут занижать итог. Для RUB укажите цену вручную. Старая цена 1,80 и неоднозначные старые сводные суммы в RUB не используются.

Далее приведено описание исходного универсального приложения.

Live values from the car and its control units, a trip computer with the fuel cost, and gauge
screens of your own, one of them as the home-screen widget. It only reads: nothing is written,
coded, reset or actuated.

## Pages

| Tab | What it shows |
|---|---|
| **Gauges** | Screens of your own: dials, sport-display bars and big numbers (with the last 5 minutes as a trace and their min / max). Tap or press a gauge to choose its value: a group, then the value, with what each one reads now. The layout and the removal of a screen are in the same sheet. A new install starts with two screens: *Engine* (engine speed, oil, coolant, boost) and *Trip* (fuel consumption, and this trip's consumption, distance and cost). Up to 6; the next one starts on the page after the last. *Misfires, all cylinders* (Engine unit: Ignition and knock) shows every cylinder's misfire counter side by side on one gauge, the total big, a cylinder well ahead of the others in yellow. Values show in the units Settings names (km or miles, psi, lb-ft, hp, gallons, AFR ...); the scales follow. |
| **Trips** | Current BMW period, up to 30 previous periods and a separate archive. Litres and cost are estimates based on distance and average consumption. Totals include only saved BMW periods. The price is set on that page. |
| **Signals** | What the car sends the head unit on its own over SOME/IP (`signals.js`), with no request to any unit: engine speed, torque and power, the sport display's power / torque / boost, pedal, temperatures, fuel in the tank and range, odometer, the board computer's averages, speed, gear, driving mode, accelerations, yaw / roll / pitch rates, steering angle, outside temperature, battery, tyre pressures and temperatures. |
| **Engine: Energy** | The DME's 12 V battery and charging values; when the scan identifies supported units, the BATT48 battery's voltage, current, SOC, SOH and temperature, and the PCU48 converter's 12 V / 48 V voltage, current, power and energy-flow mode. Only values in view are read. A missing unit or unsupported layout is not evidence that the car lacks a 48 V system. |
| **Engine** | The engine unit's values worth a look, in groups (`useful.js`): engine, temperatures, oil (pressure, level, life, fuel in the oil), fuel (rail pressures, consumption, ethanol), fuel quality (the adapted octane, the time since refuelling, how many refuellings the engine unit counted as low, medium and high quality, and the last five with their mileage and quality: identifier 4035, also on the S63's master unit), boost and air, ignition and knock per cylinder, VANOS and Valvetronic, mixture and injector corrections, wear and service (spark plugs, particulate filter). The 12 V group is on its Energy pages, after the engine's own. Each value comes from the first identifier the car answers, and one the car doesn't have is left out. Per-cylinder values stop at the engine's own cylinder count, from the engine unit's list of its misfire monitors (asked once a start; a B48's engine unit also answers the cylinder 5 and 6 identifiers), so a 4-cylinder lists four; while the list isn't known all six are listed. A V8 with two engine units (N63, S63, S68: the engine unit's SGBD index says so, asked once and remembered for 90 days (asked again at once if the second unit stops answering), or a scan finds the second unit) also has misfires and rough running of cylinders 7 and 8, the master's ignition angles and injector corrections for bank 1 only, and *Bank 2* groups read from the second unit (`0x13`): its cylinders' ignition angles and injector corrections, knock, boost, VANOS, mixture, fuel consumption and exhaust. Its fuel figure for the trip computer is both units' added (never one bank's). Not yet checked on a car. |
| **Units** | *Scan units* asks every control unit at once for its type (UDS `22 F1 50`). A unit's page has its identification (VIN, part, hardware and software numbers: ISO 14229 `22 F1xx`), the engine unit's also the OBD-II data it supports (SAE J1979 service 01 and 09), and every identifier its catalog lists except the curated built-in battery/converter values reserved for Energy. Full local catalogs retain their normal unit-page and *Read all* behavior. *Read all* asks each one once and keeps what answered in `data/scan-<address>.json`. |
| **Hunter** | A developer tab, shown only with *Settings > Advanced settings > Signal Hunter tab (developer)*: which value moves when you do something in the car. *Mark before*, then open a door, switch the A/C or press a button, and *What changed* lists every value the car sent differently since, before and now, with how often and a trace. *Live* shows what is moving right now, *Found* the values you labelled (*Label it*, the label chosen in Settings), *Playback* a saved window (*Save window*: by default 20 s before and 10 s after) step by step, *How it works* the same in words. It listens, read only, to every status field the apps in this repo declare (`hunter_fields.js`, written by `kit/tools/gen_signal_hunter.js`): what the car already sends the head unit, not raw CAN. Nothing is sent to the car. It listens only while the setting is on and a Hunter page is on screen (never in the background or for the widget); labels and windows are kept in `data/hunter/`. Noise (values that flap in the first 10 quiet seconds, counters, checksums and clocks by name) is learned and hidden. |

**This drive's misfires and knocks** (issue #327). The engine unit's misfire counters count over a
moving window: they rise and fall back. *Misfires this drive* (per cylinder, and all cylinders on one
gauge) and *Knocks this drive* (Engine unit: Ignition and knock, also on the Engine page) add them up:
every rise of a counter between two readings (a fall adds nothing), and every time *Knock detected*
goes from *no* to *YES*. The app keeps these totals itself from the readings it takes anyway, so they
only cover the time the values were being read (on the Engine page, a gauge on screen or the widget):
nothing is read for them in the background. The knock flag is read a few times a second at best, so a
knock that comes and goes between two readings is missed; the totals are a lower bound. A new drive
starts them at 0: the trip computer's next trip (a stop to refuel is the same drive), or with the trip
computer off, each time the car is switched on. *Reset drive totals* on the Engine page (where the
lists are paged: *Browse*, then press on one of the totals) starts them again. They are the app's own
numbers: nothing in the car is reset, and they are not kept when the head unit sleeps.

The **home-screen widget** shows the screen *Settings > Home-screen widget shows* names: the big
widget as a picture of its gauges, the small one as text lines.

Where the kit runs the screen (the GPU renderer, *Screen layout: Full screen*) a finger or the
controller scrolls the lists and the sheets are drawn over the page. Elsewhere the lists are paged
(*Next page*) and *Browse* gives the knob the same jobs.

## How it reads

- **Only reading.** The diagnostic link the app has (`kit/runtime/readonly-diag.js`) refuses every
  service but `22` ReadDataByIdentifier and OBD-II `01` / `09`, and every functional request but
  `22 F1 50`, before anything reaches the transport. No session change, no tester present, no
  routine, no write, no clear. Car signals are only watched, never set or called.
- **Gently.** One request at a time, at least 25 ms apart, while the app's screen or its widget is
  shown; the values in sight only, up to 8 identifiers of one unit in a request once their reply
  lengths are known. A value a unit doesn't have (NRC 31) is asked again after 30 s at the soonest.
  Background recording listens for BMW trip data and can also read the engine unit's fuel
  figure while the engine runs until the injection signal's scaling is learned.
- **Small files.** `data/bmw-trips.json`, `data/trips.json`, `screens.json`, `signals.json` (the
  fuel signal's scaling), `units.json` and the scans.

### Energy flow

On Energy, the converter mode indicates `48 V -> 12 V (buck)` or `12 V -> 48 V (boost)`.
This is the reported operating mode, not proof of actual power transfer or recuperation.
Both sides' signed currents and powers are shown separately, without inferring their sign convention.
For BATT48, a negative battery current means charging. The existing DME 12 V current remains
uninterpreted. Use *Scan units* to identify the 48 V controllers; `PCU48_2` has no supported mapping.
No battery-health verdict, efficiency estimate or vehicle-wide energy balance is calculated.

## Catalogs

A catalog tells how to decode a unit type's replies (the `kit/runtime/sgbd.js` format).

- **Built in** (`builtin/`, in git): the engine unit's identifiers that the Engine page uses
  (`DME8FF_R`, the B58 / B48 / B38 engines of the G series and a V8's two units; 123 identifiers), the curated BATT48
  and PCU48 identifiers used by Energy, and the SGBD index that names unit types. Battery and
  converter layouts are static source mappings and have not yet been qualified on a vehicle.
- **Full** (`catalog/`, not in git): every readable identifier of a unit type, made from the public
  [EdiabasX SGBD reference](https://emdzej.github.io/ediabasx-docs-sgbd/) with
  `python3 kit/tools/sgbd_catalog.py <sgbd>` (and `--index`). With it, a unit's page lists every
  identifier of its type (1789 for `DME8FF_R`), and a gauge can show any value that answered.

The standard identification and OBD-II values (`std.js`) are public standards and work on any unit.

## Settings

| Setting | Default | |
|---|---|---|
| Unit pages show | What the unit may have | or only what answered, or everything its catalog lists |
| Scan units when opened | on | |
| Home-screen widget shows | Gauges 1 | and its picture size and redraws a second |
| Trip computer | on | counts every drive in the background |
| Currency | RUB | of the fuel price |
| Temperature unit | Celsius | every temperature, its gauge scale included, in °C or °F |
| Pressure unit | bar | boost, oil, fuel and tyre pressures (and the ambient pressure) in bar, psi or kPa |
| Torque unit, Power unit | Nm, kW | lb-ft; hp or PS |
| Distance and speed | km, km/h | or miles and mph |
| Fuel volume | litres | or US / UK gallons; with miles too, consumption in mpg (US or UK) instead of l/100 km |
| Lambda shown as | lambda | or AFR, the air-fuel ratio (lambda x 14.7, x 14.5 on a diesel) |
| Show sources and unverified values | off | the identifier or signal each value comes from, car signals whose scaling isn't known yet (raw numbers), the units' refusals |
| Signal Hunter tab (developer) | off | with *Advanced settings* on; then its label, window length (10 / 20 / 30 s), play speed (0.25x / 1x) and whether noisy values show |

## Build and test

```sh
python3 kit/tools/build.py live_data
node kit/tools/test_live_data.js          # read-only link, decoding, built-in catalog, defaults, picker, trip computer
node kit/tools/test_signal_hunter.js      # the Signal Hunter tab
node kit/tools/gen_signal_hunter.js       # rewrite its field list after an app declares new signals (--check: CI)
node kit/tools/emu.js live_data           # the live emulator, with demo data
```
