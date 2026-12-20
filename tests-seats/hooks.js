    const truth = v => v === true || v === 1 || v === 'true';
    STATES.forEach(name => {
        hosts[name].on('focus', ev => {
            if (!screens.st || screens.st.name !== name) return;
            unfocused = !truth(ev && ev.focus);
            if (unfocused) hide();
            else refresh();
        });
        hosts[name].on('visible', ev => {
            if (!screens.st || screens.st.name !== name) return;
            if (!truth(ev && ev.visible)) hide();
            else if (asleep && !unfocused) refresh();
        });
    });
    gpu.on('close', () => {
        disconnected = true;
        invalidate('Связь с экраном потеряна', true);
    });
    gpu.on('ready', () => {
        const lost = disconnected;
        disconnected = false;
        if (lost && active()) refresh();
    });
    screens.on('show', () => { unfocused = false; refresh(); });
    screens.on('closed', why => { hide(); if (why !== 'hmi') STATES.slice().reverse().forEach(closeScreen); });
    setInterval(maintain,200);
    setInterval(() => { if (active()) send({op:'get'}); },300);
    gpu.connect();
