    function enter(name) {
        hide();
        if (name==='home') loginAsked=false;
        show();
    }
    screens.on('show',enter);
    screens.on('closed',why=>{
        hide();
        if (why!=='hmi') STATES.slice().reverse().forEach(closeScreen);
    });
    const truth=v=>v===true||v===1||v==='true';
    STATES.forEach(name=>{
        hosts[name].on('focus',ev=>{
            if (!screens.st || screens.st.name!==name) return;
            if (truth(ev && ev.focus)) show(); else hide();
        });
        hosts[name].on('visible',ev=>{
            if (!ev || !truth(ev.visible)) {
                if (!screens.st || screens.st.name===name) hide();
            }
        });
    });
    let lost=false;
    gpu.on('close',()=>{lost=true; hide();});
    gpu.on('ready',()=>{if (lost && screens.st && !screens.paused) show(); lost=false;});
    gpu.connect();
    watchController(v=>screens.controller(v),log);
    setInterval(monitor,500);
}
