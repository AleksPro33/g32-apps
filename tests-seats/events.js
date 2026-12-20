// An existing memory and a new memory use the same explicit confirmation.
// A second tap on the slot never saves it or starts a recall while armed.
function record(seat, key) {
    const s = tool.seats;
    if (armed && (age(armed.at) >= 10000 || armed.seat !== seat ||
            armed.signature !== signature(s,seat))) {
        disarm(); feedback('Запись отменена'); return render();
    }
    if (!armed) {
        armed = {seat, at:stamp(), signature:signature(s,seat)};
        saveMode[seat] = true; note = ''; return render();
    }
    if (key !== 'Save') { confirm = key; return render(); }
    if (!confirm) { disarm(); return render(); }
    const q = confirm === 'Exit' ? {op:'exit',seat,save:true}
        : {op:'memory',seat,slot:Number(confirm.slice(-1)),save:true};
    if (send(q)) pending = {seat, signature:armed.signature, at:stamp()};
    disarm();
    feedback(pending ? 'Команда записи отправлена' : 'Нет связи с Comfort');
    render();
}
function onEvent(name) {
    if (!active() || screens.st.name !== 'seats') return;
    const m = /^([dp])(Mem[012]|Save|Exit)$/.exec(name);
    if (!m && name !== 'gentleman') return;
    const seat = m ? SEAT(m[1]) : 'passenger', key = m ? m[2] : name;
    if (busyJob() || ownJob) return stopJob();
    if (!fresh() || tool.seats.stopUnconfirmed) return;
    const s = tool.seats;
    if (held || pending || pendingJob || s.failed || s.moving || !hallOf(seat) || !axesOf(seat).length) return;
    if (key === 'gentleman') {
        if (armed || !tool.parked || s.pre.driver || s.pre.passenger) return;
        requestJob({op:'gentleman'});
        return;
    }
    if (key === 'Exit' && s.pre[seat] && !armed && !tool.settings.easyExit) {
        requestJob({op:'returnExit',seat});
        return;
    }
    if (!available(s)) return;
    if (armed || key === 'Save') return record(seat,key);
    if (key === 'Exit') {
        if (s.exit[seat]) requestJob({op:'exit',seat});
        return;
    }
    const slot = Number(key.slice(-1));
    if (s.memories[seat][slot] && requestJob({op:'memory',seat,slot,save:false})) {
        recall = {seat,slot,t:Date.now()};
        render();
    }
}
function onChange(name, o) {
    if (!active()) return null;
    const page = Object.keys(MENUS).find(pg => MENUS[pg] === name);
    if (page) {
        const to = STATES[o.sel];
        screens.set(name, {sel:STATES.indexOf(page)});
        if (to !== page) resetInput(true);
        return goTo(to);
    }
    if (screens.st.name === 'settings') {
        if (name === 'sideRow' && [0,1].includes(o.sel)) return setSide(o.sel === 1 ? 'right' : 'left');
        if (name === 'exitRow' && fresh() && [0,1].includes(o.sel) && !busyJob() && !ownJob && !tool.seats.moving) {
            if (o.sel === 0 || (guarded(tool) && available(tool.seats) &&
                    SIDES.every(k=>tool.seats.exit[k] && tool.seats.hall[k])))
                send({op:'set',settings:{easyExit:o.sel === 1}});
            render();
        }
        return null;
    }
    const m = /^([dp])(Fore|Height|Tilt|Head|BackUp|BackDown)$/.exec(name);
    if (!m || screens.st.name !== 'seats') return null;
    const seat = SEAT(m[1]), k = m[2];
    const axis = PILL[k] || ROUND[k][0];
    const on = PILL[k] ? o.pressed === 'a' || o.pressed === 'b' : !!o.pressed;
    if (!on) {
        if (held && held.seat === seat && held.axis === axis) jogEnd(true);
        else render();
        return null;
    }
    if (!fresh() || !axesOf(seat).includes(axis)) return null;
    if (busyJob() || ownJob) return stopJob();
    const dir = PILL[k] ? (o.pressed === 'a' ? 1 : -1) : ROUND[k][1];
    jogStart(seat,axis,dir);
    return null;
}
