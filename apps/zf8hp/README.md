# АКПП · ZF 8HP

На BMW G32 схема выбирается только после чтения F150 у EGS. Приложение не использует
индекс двигателя или VIN. Для неизвестной схемы показывается только
индекс с возможностью повторить чтение. Включение демонстрации явное.
Старые настройки demo и variants игнорируются.

## Сверка GSZFB1

Для блока `0F21D0` подтверждены десять поправок наполнения A–E по сравнению с BimmerLink на автомобиле. Проверка относится к 413A и 4140. В двух циклах на G32 оба канала температуры 6000 и DA12 дали одинаковые показания внутри каждого цикла. Независимой проверки температуры пока нет.

- **Адаптации.** Пока экран приложения виден, оно проверяет F150 и читает 413A и 4140 через сервис 22 блока 18. Первый опрос выполняется при открытии, следующий через минуту после полной пары. Выключите «Автоопрос при открытом экране» для ручного режима. После определения блока нажмите «Обновить». Настройка секундного интервала относится к другим профилям.
- **Графики.** Выберите A, B, C, D или E. Слева показано давление, справа время быстрого наполнения. Горизонтальная ось отражает время между сохранёнными замерами. Сверху последнее значение, снизу разница между последним и первым. До второй записи видно только первое значение. Линии соединяют наблюдения, промежуточные значения неизвестны.
- **История.** Сохраняются только полные пары из одного цикла длительностью до 12 секунд. Изменения попадают в архив сразу, повторы через 15 минут или позже. На ГУ в `egs-0F21D0-ae-v1.json` хранится до 120 записей, включая время ГУ. Нет VIN, фотографий или передачи данных на Mac. Повреждённый архив не перезаписывается. При замене коробки или переносе ГУ учитывайте, что индекс обозначает тип блока.
- **Обновление.** При новом опросе или через минуту после замера показания остаются на месте с пометкой «Предыдущий замер», временем и возрастом. После завершения чтения весь набор меняется одновременно. Пропущенная температура обозначается прочерком. При потере связи, закрытии экрана, ошибке идентификации или смене блока предыдущий замер убирается.
- **Ответы EGS.** При отказе 413A или 4140 вкладка показывает ответы последней попытки и причину отказа. На вкладке адаптаций остаётся помеченный предыдущий замер, если он был. Неполные пары в историю не попадают. Для повторного чтения после ошибки нажмите «Обновить». При выходе опрос прекращается.
- **Масло АКПП.** После полной пары в том же цикле читаются 6000 и DA12. На экране видны оба источника. При любом расхождении показываются оба значения и разница. Усреднения нет. Если доступен один канал, видна его температура. Если оба недоступны, полная пара адаптаций сохраняется с пропуском температуры. При выключенном автоопросе «Обновить» запускает тот же цикл вручную.
- **Цветовая шкала.** Ориентиры взяты из стандартных настроек [«Прогрева»](../warmup/app.json) и [его цветовых зон](../warmup/ready.js). Синий до 60 °C, бирюзовый от 60, оранжевый от 110, красный от 125. Это оформление шкалы. Значения не служат диагностическими пределами для коробки. Персональные настройки «Прогрева» не импортируются.
- **График масла.** Откройте «Графики → Масло» или нажмите «График масла». Оба графика используют одинаковые оси. Жёлтые точки обозначают расхождение в одном цикле. В истории при расхождении сначала идёт 6000, затем DA12. Изменение любого из каналов создаёт новую запись. Данные 1.7.0 сохраняются с прочерком в колонке масла. Архив ведётся в °C, отображение поддерживает °C и °F.

| DID | Длина полезных данных | Чтение по каталогу |
|---|---:|---|
| [6000](../warmup/gearbox.js) | 1 | Байтовое значение минус 40 °C по первому каналу «Прогрева». Для обоих каналов принимаются только показания от −40 до 160 °C |
| [DA12](https://github.com/strulock/m550-analyzer/blob/516242320cc7ca11b9fd948bce84cfe1d43d6936/src/n63read/data/GSZFB1_measurements.csv#L3480) | 2 | Масло, знаковое слово минус 48 °C. Окно отображения Lab от −40 до 160 °C |
| [413A и 4140](https://github.com/strulock/m550-analyzer/blob/516242320cc7ca11b9fd948bce84cfe1d43d6936/src/n63read/data/GSZFB1_measurements.csv#L1487-L1496) | по 10 | Пять знаковых слов A–E для каждого ряда. Поправки давления в мбар и времени быстрого наполнения в мс |

По [описанию декодирования](https://github.com/strulock/m550-analyzer/blob/516242320cc7ca11b9fd948bce84cfe1d43d6936/docs/decoding.md) старший байт идёт первым. Проверяются точный идентификатор и длина. Для GSZFB1 нет команд сброса, записи в EGS и запроса памяти ошибок. Значения являются поправками и сами по себе не определяют износ.

## Полные профили GSZFBCE и гибридной 8HP

В «Пакетах» и «Истории» сохраняются до 40 полных снимков адаптаций
A–E с датой ГУ и температурой масла. Нужны три свежих ответа за 12 с
от одного блока в одном сеансе. Одинаковые коррекции записываются
не чаще раза в 15 минут. Время и давление показаны как поправки.
В «Данных» есть список отдельных записей с давностью ответа.
Отказ, неполный пакет или истечение 45 с отменяют вывод о пустой
памяти ошибок по маске 0C.

An independent iDrive 7 app for the verified GSZFBCE / SGBD `0F25D0` controller
on the G22. It reads EGS `0x18` through the MGU's InternalTasu service, without
an ENET cable after installation. The hybrid 8HP of the G20 330e (SGBD `0F21E0`) is read too:
every record was read once on such a car; it has no torque converter, so its converter, lock-up and
histogram records are refused and shown as not on this EGS, its KF2 return-shift counters (`4137`) have 18
values, and five records with another length (`4143`, `4144`, `4440`, `4441`, `6090`) show raw. Any other
EGS identification stops data polling before these decoders are applied.

Pages: live oil and electronics temperatures, shaft and engine speeds, gear
and converter-clutch state; A–E fill-pressure and fast-fill-time corrections
and evaluation counters; KF1/KF2 upshift/downshift/skip maps; cold upshift
maps; accumulated oil/electronics temperature time in all 23 bands; converter
and engagement/release learning; EGS fault memory; a browser for all 108
selected records; and the standard 8HP applied-element reference matrix.

**Other gearboxes.** BMW's index lists more 8HP controllers at `0x18`: `GSZFB1` (`0F21D0`) and the 8HP gen 4
`GSZF04GF` / `GSZF04GD` (`0F2D60`, `0F2D70`, `0F2D80`, `0F3530`, `0F3540`), which a V8 car (N63 / S63) may have.
Each variant in `reader.js` can carry its own catalog (`catalog: require('./catalog_<sgbd>')`, the shape of
`catalog.js`): the reader then asks and decodes only its records, and every page draws its gears and maps from it.
A new catalog requires its own read schemas and vehicle validation.

The data schema was extracted from BMW/ZF `GSZFBCE.prg`, revision 15.000.
Adaptation words are little endian; the thermal histograms and shaft-speed
records are big endian. Responses must match the identifier and exact schema
length. Fast-fill values are **adaptation corrections**, not absolute fill
durations. The evaluation counters are not claimed to be lifetime shift counts.

Normal shift-map cells have a factor of 0.01 bar; the UI converts them to mbar.
Cold-map cells have a factor of 10 mbar. Where physical map support points are
unavailable, the app shows cell indices instead of inventing RPM/torque axes.
Packed `4800`–`480F` records remain explicitly raw: their returned lengths do
not match a naive array of the advertised job outputs, so no guessed time or
distance values are displayed.

Temperature histograms are historical counters, not operating limits. The
oil-service temperature/RPM window comes from this EGS (`DB03`/`DB04`). It is
not presented as a complete oil-service procedure. Adaptation values have no
invented wear percentage or generic green/red pass criterion.

Polling is serialized, limited by a 180 ms inter-request gap, and paused when
the app's main screen is hidden. Live fields default to a two-second refresh;
maps and counters refresh every 30 seconds while their page is visible.
Saved values are marked as cached and carry timestamps. A cached snapshot
never establishes a live connection. Demo mode is explicit and off by default.

The reader sends only `22` (documented identifiers) and `19 02 0C` (pending and
confirmed faults), to EGS `0x18`. It has no adaptation-reset, DTC-clear,
programming, actuation or coding commands. Existing apps and their sources are
not changed by this addition.

The reader stores each supported EGS index separately in data/egs-<index>-v2.json.
The unscoped legacy snapshot is left untouched and ignored. Only a fresh identity
can load the matching archive. Current values expire independently. The current
session's temperature trace is bounded to 20 minutes.

Controls, full-screen layout (the kit runs the screen): the header tabs open
the eight views, and a tap on the current tab reads its data again (not when
the tap closes Settings). Each page has its own controls, which work with a
tap or the iDrive controller. Live selects the plotted temperature. Clutches
selects a pack row. Shifts selects the map family and the up/down/skip table,
and a shift row opens its map. Map selects the family and has a pill for each
shift of the table, the one shown filled. Thermal selects oil or electronics.
Details selects Summary, Faults or Records; Faults shows when the list was
last read and has Read again. The fault list and the list of all records
scroll with a finger or the controller; only the records in view are read.
Reference highlights the gear the EGS reported within the last two live
intervals, and names the controller on this car. There is no button bar, so
the pages use the full height of the screen.

Controls, standard layout (the HMI's bar): Next page cycles the eight views.
Next item selects a pack/shift, temperature source, details view or
diagnostic-record batch; Shifts shows seven shifts at a time, those around
the selected one. View opens a selected shift map, changes the map family or
refreshes data. The settings select KF1/KF2 and the upshift/downshift/skip
group.

The History tab shows the latest corrections first. Select advances by six rows.

Reference: [ZF external transmission training](https://w124performance.com/ISO/LR/ZF_Workbook-6-8HP.pdf),
8HP power flow and controller matrix, printed pages 97–108; adaptation
principles, pages 31–33. The shift-element diagram is a reference, not a
measurement of hydraulic pressure.

Build and checks:

```sh
python3 kit/tools/build.py zf8hp
node kit/tools/test_zf8hp.js
node kit/tools/preview.js dist/zf8hp work/zf8hp-preview render BTN_PAGE render
```

The decoder/reader tests run without the SDK and use synthetic data. An
optional local capture path may be passed to validate additional responses;
captures, real adaptation values, snapshots and installed app data are not
part of the public test fixtures.
