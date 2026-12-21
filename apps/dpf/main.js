'use strict';

/**
 * DPF Status
 *
 * Read-only DDE monitor. Identifies DDE 0x12 via physical UDS 22 F1 50.
 * Displays validated DPF measurements for identified B57 or B47 DDE.
 *
 * No diagnostic service other than the read-only services exposed by
 * ReadOnlyDiag can be sent by this app.
 */
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const fs = require('fs');
const path = require('path');
const { decode: decodePng } = require('./png');
const regenMessage = require('./regen-message');
const ddeProfiles = require('./dde-profiles');
const samples = require('./readings');
const distanceRecord = require('./distance-record');
const { t: translate } = require('./kit/i18n');
const Language = require('./language');
const { ReadOnlyDiag } = require('./kit/readonly-diag');
const CarEquipment = require('./kit/car-equipment');
const createSettingsCanvas = require('./kit/settings-canvas');

const W = 1600;
const H = 520;
const TABS = ['Overview', 'Detail', 'Settings', 'About'];

mgu.run({
    async start(ctx) {
        const { ui, log } = ctx;
        ctx.hideButton('BTN_SETTINGS');
        const settingsCanvas = createSettingsCanvas(ctx.settings, ctx.spec.version, () => openPage('overview'));
        const distanceHistory = distanceRecord.create(ctx.dataDir, log);
        const language = Language.start(ctx);
        const local = (ru, en) => language() === 'ru' ? ru : en;
        const serviceStatus = require('./service-status');
        let lastVO = null;
        let equipmentUsable = false;
        // Enable cluster messages only when VO confirms 6WB or Live Cockpit Professional (6U3).
        // An unresolved VO is a temporary state, not a reason to overwrite user preferences.
        ctx.settings.values.cluster6wbAvailable = false;
        let equipmentChecking = false;
        let equipmentCheckedAt = 0;
        let equipmentRetry = null;
        function scheduleEquipmentCheck() {
            if (equipmentRetry) return;
            equipmentRetry = setTimeout(() => {
                equipmentRetry = null;
                refreshClusterEquipment().catch(error => log.warn('DPF Car Equipment retry: ' + error));
            }, 10000);
        }
        async function refreshClusterEquipment(force = false) {
            if (equipmentChecking || (!force && Date.now() - equipmentCheckedAt < 10000)) return false;
            equipmentChecking = true;
            equipmentUsable = false;
            equipmentCheckedAt = Date.now();
            try {
                let reloadOk = !force;
                if (force) {
                    const reloaded = await CarEquipment.request({ op: 'reload' }, { timeout: 15000 });
                    reloadOk = !!(reloaded && reloaded.ok === true && reloaded.fresh === true);
                    if (!reloaded || reloaded.ok !== true || reloaded.available !== true)
                        log.warn('DPF Car Equipment reload: ' + (reloaded && reloaded.error || 'VO not yet available'));
                }
                const checked = await CarEquipment.check(['6WB', '6U3'], { timeout: 12000 });
                if (!checked || checked.ok===false || !checked.results) throw Error('No VO response');
                const sixWb = checked.results['6WB'];
                const sixU3 = checked.results['6U3'];
                const supported = sixWb === true || sixU3 === true;
                const confirmed = [sixWb, sixU3].every(value => value === true || value === false);
                if(confirmed) lastVO = checked;
                equipmentUsable = confirmed && supported && reloadOk && !checked.readFailed &&
                    !checked.error && serviceStatus.validTime(checked.updatedAt);
                ctx.settings.set('cluster6wbAvailable', equipmentUsable);
                ctx.settings.actionStatus.reloadEquipment = serviceStatus.vo(local,
                    confirmed ? checked : lastVO, !reloadOk || !confirmed && !!lastVO);
                log.info('DPF Car Equipment VO: 6WB=' + sixWb + ', 6U3=' + sixU3);
                if (!confirmed) scheduleEquipmentCheck();
                else if (equipmentRetry) { clearTimeout(equipmentRetry); equipmentRetry = null; }
                return reloadOk;
            } catch (error) {
                ctx.settings.set('cluster6wbAvailable', false);
                log.warn('DPF Car Equipment 6WB: ' + String(error && error.message || error));
                ctx.settings.actionStatus.reloadEquipment = serviceStatus.vo(local,lastVO,true);
                scheduleEquipmentCheck();
                return false;
            } finally { equipmentChecking = false; }
        }
        ctx.settings.actionStatus = {};
        ctx.settings.onAction('reloadEquipment', () => {
            if (equipmentChecking) {
                ctx.settings.actionStatus.reloadEquipment = 'Check in progress';
                return;
            }
            ctx.settings.actionStatus.reloadEquipment = 'Reloading...';
            log.info('DPF manual equipment reload pressed');
            refreshClusterEquipment(true).then(success => {
                if (!success && ctx.settings.actionStatus.reloadEquipment === 'Reloading...')
                    ctx.settings.actionStatus.reloadEquipment = 'Equipment reload failed';
                log.info('DPF manual equipment reload finished: ' + (success ? 'success' : 'failed'));
            }).catch(error => {
                ctx.settings.actionStatus.reloadEquipment = 'Reload failed';
                log.warn('DPF manual equipment reload: ' + error);
            });
        });
        refreshClusterEquipment().catch(error => log.warn('DPF Car Equipment: ' + error));

        const link = new ReadOnlyDiag(ctx.signals, log, {
            gapMs: 50, busyMs: 500,
            onDebug: message => {
                if (/^(SENDING|TRANSPORT|FRAME|NO MATCHING RESPONSE|REPLY|SKIPPED)/.test(message)) {
                    log.info('DPF TASU ' + message.slice(0, 100));
                }
            }
        });
        const DDE = 0x12;
        let profile = null;
        let ddeIndex = null;
        let identified = false;
        let identifying = true;
        let readAttempted = false;
        let testing = false;
        const readings = {};
        const errors = {};
        let identifyError = '';
        function invalidate(key, reason, nrc) {
            const previous = errors[key];
            delete readings[key];
            errors[key] = { reason, nrc };
            const averageOnB57 = profile && profile.engine === 'B57' && (key === 'AVERAGE' || key === 'AVG TEMP');
            // These are optional channels. Leave temporary busy/pending replies
            // to the normal polling cycle and stop repeating stable refusals.
            if (averageOnB57 && nrc != null && nrc !== 0x21 && nrc !== 0x78) {
                const repeats = previous && previous.nrc === nrc ? previous.repeats + 1 : 1;
                errors[key].repeats = repeats;
                errors[key].paused = nrc === 0x31 || repeats >= 3;
            }
        }
        let page = 'overview';
        let readPending = false;
        let detailReadAttempted = false;
        const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
        const requestOptions = { maxRetries: 2, retryBaseMs: 500, callTimeoutMs: 2500, hardTimeoutMs: 6500, pendingTimeoutMs: 2500 };
        // B57 calibration is unchanged; B47 gets only its verified DIDs.
        const overviewDids = () => profile ? profile.overview : [];
        const detailDids = () => profile ? profile.detail : [];
        const regenDids = () => profile && profile.regeneration
            ? profile.overview.filter(([key]) => key === 'REQUEST' || key === 'MODE') : [];
        const hex = b => Number.isInteger(b) ? b.toString(16).toUpperCase().padStart(2, '0') : String(b);
        const hexBytes = a => Array.from(a, hex).join(' ');
        async function testSelected(regenOnly = false) {
            if (!identified || (!regenOnly && (page === 'about' || page === 'settings'))) return;
            if (testing) {
                readPending = true;
                return;
            }
            testing = true;
            const address = DDE;
            const readingPage = page;
            const requested = regenOnly ? regenDids() : readingPage === 'detail' ? detailDids() : overviewDids();
            const selected = requested.filter(([key]) => !errors[key] || !errors[key].paused);
            let current = 0;
            try {
                link.wake(address);
                for (; current < selected.length; current++) {
                    const [name, did, len, factor, offset = 0] = selected[current];
                    const response = await link.physical(address, 0x22, [(did >> 8) & 255, did & 255], 1800,
                        u => u && ((u[0] === 0x62 && u[1] === (did >> 8) && u[2] === (did & 255)) || (u[0] === 0x7F && u[1] === 0x22)),
                        requestOptions);
                    let result = 'TIMEOUT';
                    if (samples.positive(response, did, len)) {
                        const bytes = response.slice(3);
                        let raw = 0;
                        for (const b of bytes) raw = raw * 256 + b;
                        const value = raw * factor + offset;
                        result = hexBytes(bytes) + ' = ' + value.toFixed(Number.isInteger(factor) ? 0 : 2);
                        if (raw === Math.pow(256, len) - 1 || (name === 'AVG TEMP' && value < -273.15) ||
                            (name === 'REQUEST' && raw > 6)) {
                            invalidate(name, 'range');
                            result = 'INVALID ' + result;
                        } else if (name === 'PRESSURE' && samples.atPressureFloor(value, offset)) {
                            invalidate(name, 'floor');
                            result = 'SCALE FLOOR (unconfirmed) ' + result;
                        } else {
                            readings[name] = { raw, value, at: samples.time() };
                            delete errors[name];
                            if (name === 'SINCE' && profile)
                                distanceHistory.observe(ddeProfiles.km(readings[name], profile.distanceFactor));
                        }
                    } else {
                        const nrc = samples.negativeCode(response);
                        invalidate(name, !response ? 'timeout' : nrc === null ? 'format' : 'NRC', nrc);
                        if (response) result = (nrc === null ? 'BAD REPLY ' : 'NRC ') + hexBytes(response);
                        if (errors[name].paused) result += ' (polling paused for this run)';
                    }
                    const line = name+' '+did.toString(16).toUpperCase()+': '+result;
                    log.info('DPF READ ECU '+address.toString(16)+' '+line);
                    if (readPending && page !== readingPage) break;
                }
            } catch (e) {
                for (const [key] of selected.slice(current)) invalidate(key, 'link');
                log.warn('DPF read: ' + String(e));
            }
            finally {
                testing = false;
                if (!regenOnly) {
                    if (readingPage === 'detail') detailReadAttempted = true;
                    else readAttempted = true;
                }
                if (readPending) {
                    readPending = false;
                    if ((regenOnly || page !== readingPage) && ui.isVisible('MAIN')) await testSelected();
                }
            }
        }


        const identify = async () => {
            identified = false;
            profile = null;
            ddeIndex = null;
            identifyError = '';
            try {
                if (!link.ready) await link.init();
                if (!link.available) {
                    log.warn('DPF diagnostic link unavailable: ' + (link.error || 'TASU unavailable'));
                    return;
                }
                link.wake(DDE);
                const u = await link.physical(DDE, 0x22, [0xF1, 0x50], 1800,
                    b => b && ((b[0] === 0x62 && b[1] === 0xF1 && b[2] === 0x50) || (b[0] === 0x7F && b[1] === 0x22)),
                    requestOptions);
                if (!u) { log.warn('DPF DDE did not respond'); return; }
                // F150 can have a suffix. Preserve the existing three-byte index.
                if (!samples.positive(u.slice(0, 6), 0xF150, 3)) {
                    identifyError = u[0] === 0x7F ? 'NRC' : 'format';
                    log.warn('DPF DDE identification refused: ' + hexBytes(u));
                    return;
                }
                const actual = hexBytes(u.slice(3, 6)).replace(/ /g, '');
                ddeIndex = actual;
                profile = ddeProfiles.forDde(actual);
                if (!profile) {
                    log.warn('DPF unsupported DDE index: ' + actual);
                    return;
                }
                log.info('DPF DDE ' + profile.engine + ' detected (index ' + actual + ')');
                identified = true;
            } catch (e) {
                log.warn('DPF identify: ' + String(e.message || e));
            }
        };

        const age = key => samples.age(readings[key], samples.time());
        const stale = key => !!readings[key] && age(key) >= 90000;
        const hasReading = key => !!readings[key] && !stale(key);
        const hasMeasurements = () => ['SOOT', 'ASH', 'SINCE', 'AVERAGE'].some(hasReading);
        const hasDetailMeasurements = () => detailDids().some(([key]) => hasReading(key));
        function failure(reason) {
            if (reason === 'range') return local('ВНЕ ДИАПАЗОНА', 'OUT OF RANGE');
            if (reason === 'floor') return local('НИЖНЯЯ ГРАНИЦА ШКАЛЫ', 'AT SCALE FLOOR');
            if (reason === 'NRC') return local('ОТКАЗ DDE', 'DDE REFUSED');
            if (reason === 'format') return local('ФОРМАТ ОТВЕТА', 'BAD REPLY');
            return local('НЕТ ОТВЕТА', 'NO REPLY');
        }
        function source() {
            const name = profile ? profile.engine : ddeIndex ? local('Нет профиля', 'Unsupported') :
                identifying ? local('Поиск DDE', 'Identifying') : failure(identifyError);
            return 'F150  ' + (ddeIndex || '—') + '  ·  ' + name;
        }
        function freshness(key) {
            const error = errors[key];
            if (error) return failure(error.reason) + (error.nrc == null ? '' : ' · NRC ' + hex(error.nrc));
            if (stale(key)) return translate('STALE');
            return hasReading(key) ? Math.floor(age(key) / 1000) + local(' с', ' s') : '';
        }

        function regenState(maxAge = 90000) {
            // Never reuse B57 mode bit semantics on unverified B47 values.
            if (!profile || !profile.regeneration) return null;
            const mode = readings.MODE;
            if (!mode || age('MODE') >= maxAge) return null;
            if (mode.raw & 0x02) return 'active';
            const request = readings.REQUEST;
            if (!request || age('REQUEST') >= maxAge) return null;
            return request.raw >= 4 && request.raw <= 6 ? 'requested' : 'idle';
        }

        const panelAllowed = () => equipmentUsable && !equipmentChecking && lastVO &&
            serviceStatus.validTime(lastVO.updatedAt) && ctx.settings.values.cluster6wbAvailable === true;
        const clusterEnabled = () => !!(profile && profile.regeneration) &&
            panelAllowed() && ctx.settings.get('regenClusterPanel') === true;
        const indicator = regenMessage.createIndicator();
        let clusterTestStartedAt = null;
        ctx.settings.onAction('regenClusterTest', () => {
            // A visual preview must not depend on the DDE profile or regeneration state.
            if (!panelAllowed()) return;
            ctx.settings.actionStatus.regenClusterTest = local('Ожидание панели','Waiting for panel');
            clusterTestStartedAt = Date.now();
            log.info('DPF notification preview requested (DDE-independent)');
        });
        regenMessage.start(log, () => {
            const now = Date.now();
            const liveMessage = indicator(clusterEnabled() ? regenState(15000) : null, now);
            if (!panelAllowed()) clusterTestStartedAt = null;
            if (clusterTestStartedAt !== null) {
                const message = regenMessage.testMessage(now - clusterTestStartedAt);
                if (message) return message;
                clusterTestStartedAt = null;
            }
            return liveMessage;
        }, result => {
            ctx.settings.actionStatus.regenClusterTest = serviceStatus.panel(local,result);
            if(result!=='ready') clusterTestStartedAt = null;
        }, () => panelAllowed() && (clusterTestStartedAt!==null || clusterEnabled()));

        const rasterRuns = src => {
            const d = src.d, w = src.w, h = src.h;
            // Join matching runs across rows to avoid seams inside solid areas.
            let previousRuns = new Map();
            const runs = [];
            const keepRun = run => runs.push(run);
            for (let y = 0; y < h; y++) {
                const currentRuns = new Map();
                let run = -1, last = -1;
                for (let x = 0; x <= w; x++) {
                    let color = -1;
                    if (x < w) {
                        const p = (y * w + x) * 4;
                        const a = Math.round(d[p + 3] / 17) * 17;
                        if (a >= 32) {
                            const r = Math.round(d[p] / 17) * 17;
                            const g = Math.round(d[p + 1] / 17) * 17;
                            const b = Math.round(d[p + 2] / 17) * 17;
                            color = (((r & 255) << 24) | ((g & 255) << 16) | ((b & 255) << 8) | (a & 255)) >>> 0;
                        }
                    }
                    if (color !== last) {
                        if (last !== -1) {
                            const id = run + ':' + x + ':' + last;
                            const rect = previousRuns.get(id);
                            if (rect) {
                                rect.height++;
                                previousRuns.delete(id);
                                currentRuns.set(id, rect);
                            } else {
                                currentRuns.set(id, { x: run, y, width: x - run, height: 1, color: last });
                            }
                        }
                        run = color === -1 ? -1 : x;
                        last = color;
                    }
                }
                previousRuns.forEach(keepRun);
                previousRuns = currentRuns;
            }
            previousRuns.forEach(keepRun);
            return runs;
        };
        let aboutLogoRuns;
        let aboutLayers;
        function renderAbout(cv, t) {
            if (!aboutLayers) {
                aboutLogoRuns = rasterRuns(decodePng(path.join(__dirname, 'brmodz_logo.png'), 300, 124));
                const feedback = [
                    ['dpf_about_bug', 'qr_report_bug.png', 102, 102, 667, 384, 'Report a bug'],
                    ['dpf_about_feature', 'qr_request_feature.png', 102, 102, 831, 384, 'Request a feature']
                ];
                const hasFeedback = feedback.every(([, file]) => fs.existsSync(path.join(__dirname, file)));
                const y = hasFeedback ? 375 : 390;
                const links = [
                    ['dpf_about_instagram', 'qr_instagram.png', 116, 120, hasFeedback ? 332 : 500, y, hasFeedback ? 'Instagram' : null],
                    ['dpf_about_facebook', 'qr_facebook.png', 116, 120, hasFeedback ? 496 : 664, y, hasFeedback ? 'Facebook' : null]
                ];
                aboutLayers = links.concat(hasFeedback ? feedback : []).map(([key, file, width, height, x, y, label]) => {
                    const runs = rasterRuns(decodePng(path.join(__dirname, file), width, height));
                    const feedback = key === 'dpf_about_bug' || key === 'dpf_about_feature';
                    return { runs: feedback ? runs.filter(run => run.color !== 0xffffffff) : runs,
                        x, y, width, height, label, feedback };
                });
            }
            G.panel(cv, t, 24, 44, 1552, 468, null);
            // Full-screen iDrive scales the canvas. Align adjacent runs to the
            // same display-pixel boundaries so fractional edges cannot leave seams.
            const scale = cv.place ? cv.place.scale : 1;
            const pixelEdge = coordinate => Math.round(coordinate * scale) / scale;
            const drawRect = (x, y, width, height, color) => {
                const left = pixelEdge(x);
                const top = pixelEdge(y);
                const right = pixelEdge(x + width);
                const bottom = pixelEdge(y + height);
                cv.fillRect(left, top, right - left, bottom - top, color);
            };
            const drawRuns = (runs, x, y) => {
                runs.forEach(run => drawRect(x + run.x, y + run.y, run.width, run.height, run.color));
            };
            drawRuns(aboutLogoRuns, 490, 58);
            aboutLayers.forEach(({ runs, x, y, width, height, label, feedback }) => {
                if (feedback) drawRect(x, y, width, height, 0xffffffff);
                drawRuns(runs, x, y);
                if (label) cv.text(label, x + width / 2, 512, 15, t.text, { align: 'center' });
            });
            cv.text('DPF STATUS', 640, 225, 30, t.text,
                { align: 'center', font: 'bold', spacing: 2.5 });
            cv.text('Read-only diesel particulate filter monitor for BMW iDrive 7.', 640, 258, 19, t.dim, { align: 'center' });
            cv.text('Supports B57 and B47 DDE with validated soot, ash and distances.', 640, 285, 19, t.dim, { align: 'center' });
            cv.text('Regeneration status and advanced detail are verified on B57 only.', 640, 312, 19, t.dim, { align: 'center' });

            const newsX = 1120;
            const milestones = [
                ['0.1.75', 'Restore direct TASU communication without Data Tool'],
                ['0.1.66', 'Correct Settings text after repeated page renders'],
                ['0.1.65', 'Language handling now uses the OSA controller'],
                ['0.1.64', 'Language selection aligned with OSA'],
                ['0.1.63', 'English (auto) language value readability'],
                ['0.1.62', 'Run button translated into all languages'],
                ['0.1.61', 'Additional translations and Detail text sizing'],
                ['0.1.38', 'B47 core gauges with automatic DDE detection'],
                ['0.1.37', 'Started alert translated into all languages'],
                ['0.1.36', 'New Started alert on regeneration begin'],
                ['0.1.34', 'Cluster notification settings require detected 6WB'],
                ['0.1.31', 'All 22 iDrive languages'],
                ['0.1.26', 'Cluster regeneration messages'],
                ['0.1.24', 'Equal-height gauges on Overview'],
                ['0.1.23', 'Milestones and clearer regen estimate'],
                ['0.1.21', 'Feedback QR codes in About'],
                ['0.1.17', 'Faster loading of Detail measurements'],
                ['0.1.16', 'Colour gauges'],
                ['0.1.9', 'Three tabs, regen status and distance estimate'],
                ['0.1.6', 'Live readings and periodic refresh'],
                ['0.1.0', 'First read-only DPF diagnostics']
            ];
            cv.text("WHAT'S NEW", newsX, 80, 22, t.text, { font: 'bold' });
            milestones.forEach(([version, label], index) => {
                const y = 104 + index * 20;
                cv.text(version, newsX, y, 14, t.text, { font: 'bold' });
                cv.text(label, newsX + 66, y, 14, t.dim);
            });

            cv.text('Developed by dzooky@bmrmodz', 640, aboutLayers.length > 2 ? 363 : 372, 18, t.text,
                { align: 'center', font: 'bold' });
        }

        function renderDetail(cv, t) {
            cv.text('DPF DETAIL', 48, 75, 32, t.text, { font: 'bold' });
            cv.text(source(), 815, 75, 22, profile ? t.dim : t.warn, { align: 'center', literal: true });
            if (profile && !profile.detail.length) {
                cv.text('Additional B47 measurements are not verified yet', 800, 245, 24, t.dim,
                    { align: 'center' });
                cv.text('Soot, ash and regeneration distances are available in Overview',
                    800, 289, 19, t.dim, { align: 'center' });
                return;
            }
            if (!hasDetailMeasurements()) {
                const loading = identifying || (identified && !detailReadAttempted);
                cv.text(loading ? 'LOADING DETAIL DATA' : 'NO DETAIL DATA',
                    1552, 75, 18, loading ? t.dim : t.warn, { align: 'right', font: 'bold' });
            }
            const measurement = (key, digits, unit) => hasReading(key)
                ? readings[key].value.toFixed(digits) + ' ' + unit : '--';
            const runtime = hasReading('RUNTIME') ? readings.RUNTIME.raw : undefined;
            const duration = runtime === undefined ? '--' : [
                Math.floor(runtime / 3600),
                Math.floor(runtime / 60) % 60,
                runtime % 60
            ].map(part => String(part).padStart(2, '0')).join(':');
            const release = hasReading('LOCK') && !stale('LOCK')
                ? (readings.LOCK.raw === 0 ? 'ALLOWED' : 'BLOCKED') : 'UNKNOWN';
            const rows = [
                ['PRESSURE BEFORE DPF', measurement('PRESSURE', 1, 'hPa'), 'PRESSURE',
                    local('Перепад давления · нет данных', 'Differential pressure · no data')],
                ['TEMPERATURE BEFORE DPF', measurement('TEMP', 1, '°C'), 'TEMP'],
                ['ENGINE TIME SINCE REGEN', duration, 'RUNTIME'],
                ['REGENERATION PERMISSION', release, 'LOCK'],
                ['AVG TEMP DURING REGEN', measurement('AVG TEMP', 1, '°C'), 'AVG TEMP',
                    errors['AVG TEMP'] && errors['AVG TEMP'].paused
                        ? local('4B4A · Опрос приостановлен', '4B4A · Polling paused') : '4B4A'],
                [local('ОЦЕНКА ОСТАТОЧНОГО ПРОБЕГА DDE', 'DDE REMAINING DISTANCE ESTIMATE'),
                    measurement('REMAINING', 0, 'km'), 'REMAINING',
                    local('Фактический ресурс неизвестен', 'Actual filter life unknown')]
            ];
            rows.forEach(([label, value, key, note], i) => {
                const x = 48 + (i % 2) * 768;
                const y = 96 + Math.floor(i / 2) * 128;
                cv.roundRect(x, y, 736, 108, 8, t.panel || t.bg);
                cv.text(label, x + 16, y + 32, 18, t.dim, { font: 'bold' });
                cv.text(value, x + 716, y + 80, 35, t.text, { align: 'right' });
                cv.text(freshness(key), x + 16, y + (note ? 61 : 80), 18,
                    hasReading(key) ? t.dim : t.warn, { literal: true });
                if (note) cv.text(note, x + 16, y + 88, 18, t.dim, { literal: true });
            });
        }

        function render() {
            const t = ctx.theme();
            const cv = ctx.canvas(W, H).clear(t.bg);
            // Recorder instances are reused across frames. Remove any text auto-fit
            // installed on a prior DPF frame so Settings uses the native OSA renderer.
            delete cv.text;
            // Match OSA: Settings uses the shared sheet renderer without DPF's text auto-fit.
            if (page === 'settings') {
                settingsCanvas.draw(cv, t);
                G.frame(cv, t, TABS.map(label => translate(label)), 2, []);
                return ui.image('MAIN_GFX', cv);
            }
            const drawText = cv.text.bind(cv);
            cv.text = (value, x, y, size, colour, options) => {
                const opts = options || {};
                const text = opts.literal ? String(value) : translate(value);
                let available = opts.align === 'center' ? Math.min(x, W - x) * 2 - 32 : W - x - 24;
                if (page === 'about') available = x >= 1120 ? W - x - 24 : x === 640 ? 880 : 150;
                else if (page === 'detail' && (size === 18 || opts.align === 'right')) available = 700;
                else if (page === 'overview' && opts.align === 'right') available = x < 740 ? x - 45 : x - 670;
                else if (page === 'overview' && x > 1200) available = W - x - 42;
                const measured = cv.textWidth(text, size, { ...opts, literal: true });
                const fitted = measured > available ? size * available / measured : size;
                return drawText(text, x, y, fitted, colour, { ...opts, literal: true });
            };

            if (page === 'detail') {
                renderDetail(cv, t);
                G.frame(cv, t, TABS.map(label => translate(label)), 1, []);
                return ui.image('MAIN_GFX', cv);
            }
            if (page === 'about') {
                renderAbout(cv, t);
                G.frame(cv, t, TABS.map(label => translate(label)), 3, []);
                return ui.image('MAIN_GFX', cv);
            }

            const gutter = 16;
            const columnWidth = (W - 48 - 2 * gutter) * 0.4;
            const massX = 24;
            const secondX = massX + columnWidth + gutter;
            const statusX = secondX + columnWidth + gutter;
            const statusWidth = W - 24 - statusX;
            const distanceWidth = 2 * columnWidth + gutter;

            // Two mass gauges above one full-width adaptive distance gauge.
            const gaugeHeight = 213;
            const loading = !readAttempted && (identifying || identified);

            function massGauge(key, label, x) {
                const reading = hasReading(key) ? readings[key] : null;
                G.segBar(cv, t, x, 44, columnWidth, gaugeHeight, {
                    label: translate(label), value: reading ? reading.value : null,
                    unit: 'g', decimals: 2, min: 0, max: 100, step: 5,
                    ramp: 'hot', limit: 100,
                    zones: [
                        { from: 60, to: 73.333333, color: 'warn' },
                        { from: 73.333333, to: 100, color: 'crit' }
                    ],
                    scale: { every: 20 }
                });
                cv.text(freshness(key), x + 24, 111, 18, reading ? t.dim : t.warn, { literal: true });
            }
            massGauge('SOOT', 'Soot mass', massX);
            massGauge('ASH', 'Ash mass', secondX);

            const averageKm = profile && hasReading('AVERAGE')
                ? ddeProfiles.km(readings.AVERAGE, profile.averageFactor) : 0;
            const sinceReading = hasReading('SINCE') ? readings.SINCE : null;
            const distanceKm = sinceReading && profile
                ? ddeProfiles.km(sinceReading, profile.distanceFactor) : null;
            const distanceMax = distanceHistory.scale(averageKm, distanceKm);
            G.segBar(cv, t, massX, 286, distanceWidth, gaugeHeight, {
                label: translate('Since last regen'), value: distanceKm, unit: 'km',
                decimals: 1, min: 0, max: distanceMax, step: distanceMax / 16,
                ramp: 'hot', limit: distanceMax, scale: { every: distanceMax / 4 },
                marks: averageKm > 0 && averageKm <= distanceMax
                    ? [{ value: averageKm, color: 'warn' }] : []
            });
            cv.text(freshness('SINCE'), massX + 24, 352, 18, sinceReading ? t.dim : t.warn, { literal: true });
            G.panel(cv, t, statusX, 44, statusWidth, 464, null);
            cv.text('REGENERATION', statusX + 18, 83, 20, t.text, { font: 'bold' });
            // Regeneration statuses are B57-only until B47 state bits are validated.
            const state = regenState();
            const inProgress = state === 'active';
            const statusText = inProgress ? 'IN PROGRESS' : state === 'requested' ? 'REQUESTED'
                : state === 'idle' ? local('НЕТ ЗАПРОСА', 'NO REQUEST') : 'UNKNOWN';
            const statusColor = inProgress ? t.ok : state === 'idle' ? t.dim : t.warn;
            cv.text(statusText, statusX + 18, 150, 30, statusColor, { font: 'bold', literal: state === 'idle' });
            if (profile && profile.regeneration) {
                const stamp = key => freshness(key) || '--';
                cv.text(local('Режим  ', 'Mode  ') + stamp('MODE'), statusX + 18, 181, 17,
                    hasReading('MODE') ? t.dim : t.warn, { literal: true });
                cv.text(local('Запрос  ', 'Request  ') + stamp('REQUEST'), statusX + 18, 206, 17,
                    hasReading('REQUEST') ? t.dim : t.warn, { literal: true });
            }

            const estimateAvailable = (!profile || !profile.regeneration || state === 'idle' || state === 'requested')
                && averageKm > 0 && hasReading('SINCE');
            const sinceKm = estimateAvailable ? ddeProfiles.km(readings.SINCE, profile.distanceFactor) : null;
            // Count down to the average interval; once exceeded, show +km beyond it.
            // The average is not a guaranteed regeneration trigger.
            const distanceToAverageKm = estimateAvailable ? averageKm - sinceKm : null;
            const distanceText = distanceToAverageKm === null ? '--'
                : (distanceToAverageKm < 0 ? '+' + (-distanceToAverageKm).toFixed(1)
                    : distanceToAverageKm.toFixed(1)) + ' km';
            if (profile) {
                if (averageKm > 0) {
                    cv.text('DISTANCE TO AVG REGEN', statusX + 18, 252, 16, t.dim, { font: 'bold' });
                    cv.text('Countdown to average; +km after average',
                        statusX + 18, 273, 12, t.dim);
                    cv.text(distanceText, statusX + 18, 315, 42, t.text, { font: 'num' });
                    if (estimateAvailable) {
                        G.segBar(cv, t, statusX + 18, 342, statusWidth - 36, 26, {
                            panel: false, ramp: 'hot', min: 0, max: averageKm, step: averageKm / 12, value: sinceKm
                        });
                    }
                    cv.text(local('Среднее DDE · ', 'DDE average · ') + averageKm.toFixed(1) + ' km',
                        statusX + 18, 402, 17, t.dim, { literal: true });
                } else {
                    cv.text(local('СРЕДНИЙ ИНТЕРВАЛ DDE', 'DDE AVERAGE INTERVAL'), statusX + 18, 252, 16, t.dim,
                        { font: 'bold', literal: true });
                    cv.text(loading ? '--' : local('Недоступен', 'Unavailable'), statusX + 18, 315, 30, t.dim,
                        { literal: true });
                    cv.text(freshness('AVERAGE'), statusX + 18, 349, 17, t.warn, { literal: true });
                    if (profile.engine === 'B57') {
                        const paused = errors.AVERAGE && errors.AVERAGE.paused;
                        cv.text(paused ? local('4B2F · Опрос приостановлен', '4B2F · Polling paused') : '4B2F',
                            statusX + 18, 374, 16, t.dim, { literal: true });
                    }
                }
            }
            if (!hasMeasurements()) {
                cv.text(loading ? 'LOADING DPF DATA' : 'NO DPF DATA',
                    statusX + 18, 438, 18, loading ? t.dim : t.warn, { font: 'bold' });
            } else {
                const count = overviewDids().filter(([key]) => hasReading(key)).length;
                const total = overviewDids().length;
                cv.text(local('Свежие данные  ', 'Fresh readings  ') + count + '/' + total,
                    statusX + 18, 438, 19, count === total ? t.ok : t.warn, { literal: true });
            }
            cv.text(source(), statusX + 18, 481, 20, profile ? t.text : t.warn, { literal: true, font: 'bold' });

            G.frame(cv, t, TABS.map(label => translate(label)), 0, []);
            return ui.image('MAIN_GFX', cv);
        }

        function openPage(next) {
            const openingDetail = next === 'detail' && page !== 'detail';
            page = next;
            if (openingDetail || next === 'overview') testSelected();
            return render();
        }

        ctx.onScroll(delta => page === 'settings' ? settingsCanvas.scroll(delta) : false);
        ctx.onTab(index => {
            const next = ['overview', 'detail', 'settings', 'about'][index];
            if (next && next !== page) return openPage(next);
        });
        ui.onVisible((name, visible) => {
            if (name === 'MAIN' && visible) refreshClusterEquipment().catch(error => log.warn('DPF Car Equipment: ' + error));
            if (name === 'MAIN' && visible && identified && !testing
                && (page === 'detail' ? !hasDetailMeasurements() : !readAttempted)) {
                testSelected();
            }
        });
        ctx.loop('MAIN', 4, render);
        // Let the app initialize while the diagnostic link is connecting.
        (async () => {
            await identify();
            identifying = false;
            if (identified && page !== 'about' && ui.isVisible('MAIN')) await testSelected();
            let nextPageRead = 0;
            while (true) {
                const dataReady = page === 'detail' ? hasDetailMeasurements() : hasMeasurements();
                await sleep(5000);
                const pageVisible = page !== 'about' && page !== 'settings' && ui.isVisible('MAIN');
                const clusterActive = clusterEnabled();
                if (testing || (!pageVisible && !clusterActive)) continue;
                if (!identified) await identify();
                if (!identified) continue;

                const now = Date.now();
                if (pageVisible && now >= nextPageRead) {
                    nextPageRead = now + (dataReady ? 60000 : 5000);
                    await testSelected();
                } else if (clusterActive) {
                    if (profile && profile.regeneration) await testSelected(true);
                }
            }
        })().catch(e => log.warn('DPF polling: ' + e));
        render()
            .then(() => log.info('DPF Status first frame rendered'))
            .catch((e) => log.warn('DPF Status first render: ' + e));
    }
});
