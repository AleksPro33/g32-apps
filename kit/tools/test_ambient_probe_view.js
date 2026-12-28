'use strict';
// Run after build.py ambient_config --language ru --preview-only.
const assert = require('assert');
const { Canvas } = require('../../dist/ambient_config/source/javascript/kit/canvas');
const { Recorder } = require('../../dist/ambient_config/source/javascript/kit/record');
const { rhythm } = require('../../dist/ambient_config/source/javascript/turn-view');
const sync = { settings: {get: () => true}, monitor: {rows: []} };
const state = { running:false, ready:false, done:false, title:'Включите правый указатель поворота',
    seconds:18, step:1, candidates:0, counts:{bdc:150,fl:154,fr:165,trailer:110,phase:0,button:4} };
const calls=[];
const probe = {
    page:false, state:()=>state,
    open(){this.page=true;calls.push('open');},
    close(){this.page=false;calls.push('close');},
    start(){state.running=true;calls.push('start');},
    stop(){state.running=false;calls.push('stop');}
};

function frame(withProbe, Surface){
    const cv = new Surface(1600,520), buttons={}, words=[];
    cv.own=true;
    cv.target=(x,y,w,h,fn,id)=>{
        assert(x>=0 && x+w<=1600 && y>=46 && y+h<=520 && !buttons[id],id);
        buttons[id]=fn;
    };
    const draw=cv.text.bind(cv);
    cv.text=(str,x,y,size,c,o)=>{
        const w=cv.textWidth(str,size,o);
        const left=x-(o.align==='right'?w:o.align==='center'?w/2:0);
        assert(size>=14 && left>=0 && left+w<=1600 && y<=520 && y-size>=46,str);
        words.forEach(prev=>{
            if(Math.abs(y-prev.y)<10)assert(left>=prev.end || left+w<=prev.left,prev.str+' overlaps '+str);
        });
        words.push({str,y,left,end:left+w});
        draw(str,x,y,size,c,o);
    };
    rhythm(cv,sync,()=>calls.push('back'),withProbe?probe:undefined);
    return {buttons,text:words.map(x=>x.str).join(' ')};
}

const old=frame(false,Recorder);
assert(old.buttons['rhythm-back'] && !old.buttons['rhythm-probe']);
frame(true,Recorder).buttons['rhythm-probe']();
const blocked=frame(true,Canvas);
assert(!blocked.buttons['probe-start'] && blocked.text.includes('70 секунд'));
state.ready=true;
frame(true,Recorder).buttons['probe-start']();
for(let step=1;step<=7;step++){
    state.step=step;
    const current=frame(true,step===4?Canvas:Recorder);
    assert(current.text.includes('ШАГ '+step+' ИЗ 7') && current.text.includes('18 с'));
    assert(current.buttons['probe-stop'] && !current.buttons['probe-start']);
}
state.auto=true;state.step=12;state.seconds=90;state.title='Рычаг в нейтрали';
for(const surface of [Canvas,Recorder]){
    const auto=frame(true,surface);
    assert(auto.text.includes('АВТОЗАМЕР') && auto.text.includes('35 с') && !auto.text.includes('ИЗ 7'));
    assert(auto.buttons['probe-stop'] && auto.buttons['probe-back']);
}
state.auto=false;
frame(true,Recorder).buttons['probe-stop']();
state.error='Нет подтверждения неподвижности автомобиля';
assert(frame(true,Recorder).text.includes(state.error));
state.error='';state.done=true;state.candidates=2;
const done=frame(true,Canvas);
assert(done.text.includes('каналов найдено  2'));
done.buttons['probe-back']();
assert.deepStrictEqual(calls,['open','start','stop','close']);
console.log('G32 Light probe UI passed on Canvas and Recorder');
