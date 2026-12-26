'use strict';
// Display-only helpers. The diagram shows a requested pattern, never a lamp reading.
const Studio=require('./studio');
const G=require('./kit/gauges');
const {withAlpha:alpha}=require('./kit/canvas');
const {t:tr}=require('./kit/i18n');
const fonts=require('./kit/fonts');
const ice='#4ea8ff',gold='#ffad5c',red='#ff5c6c',white='#f5f9ff',dim='#8ea3bd',seam=Studio.seam;
const label={literal:true},mid={align:'center',literal:true},right={align:'right',literal:true};
const art={font:'g32cabin',literal:true};
function header(cv,title,w,c){
    const accent = c || ice;
    Studio.backdrop(cv, { split: w - 1, accent, heroGlow: '#1c69d4', fiber: ['#0c40a8', accent, '#61daff'], panelH: 387, rightY: 42 });
    if(title){
        Studio.blade(cv, 26, 62, 22, accent, 3.5);
        cv.text(String(title).toUpperCase(), 44, 80, 16, accent, label);
    }
}
function fit(cv,s,x,y,w,size,c){
    let text=tr(String(s||''));
    if(cv.textWidth(text,size,label)>w){
        let n=Math.min(text.length,140);
        while(n>0&&cv.textWidth(text.slice(0,n)+'…',size,label)>w)n--;
        text=text.slice(0,n)+'…';
    }
    cv.text(text,x,y,size,c,label);
}
function choice(cv,key,x,y,w,h,title,fn,active,busy,c){
    Studio.keys(cv,c||ice).keycap(key,x,y,w,h,busy?null:fn,active&&!busy);
    const size=Math.max(15,Math.min(23,h*.44,(w-18)*22/Math.max(1,cv.textWidth(title,22,label))));
    cv.text(title,x+w/2,y+h/2+size*.35,size,busy?'#919dab':active?c||ice:white,mid);
}
// Use the kit's existing confirmation timer and input dispatch for all live actions.
function action(cv,t,key,x,y,w,title,fn,running,blocked){
    G.button(cv,Object.assign({},t,{sel:ice,crit:red,bg:'#090f16',dim}),x,y,w,56,
        running?'Стоп':title,fn,{key,primary:running||!blocked,color:running?red:null,confirm:!running,busy:!running&&!!blocked});
}
function reason(s){
    if(!s)return '';
    if(/^no lamp control/.test(s))return 'Предпросмотр доступен · нет связи с блоком света';
    if(/^a sequence needs/.test(s))return 'Этот блок не поддерживает сценарии';
    if(/standing still/.test(s))return 'Нет подтверждения стоянки';
    if(/someone in the car/.test(s))return 'Нет подтверждения присутствия в салоне';
    if(/switched on/.test(s))return 'Функция выключена в настройках';
    if(/is running/.test(s))return 'Выполняется другой сценарий';
    if(/not available/i.test(s))return 'Нет связи с блоком света';
    return tr(s);
}
function car(cv,x,y,scale,lit){
    if(!fonts.has('g32cabin')){
        require('./seqview').carView(cv,{dim},x,y,790*scale,380*scale,lit,{});
        return;
    }
    const p=(a,b)=>[x+a*scale,y+b*scale];
    cv.text('C',x,y,380*scale,'#e1e9fa',art);
    cv.text('R',x,y,380*scale,lit.has('brake')?'#ff1624':'#7d2530',art);
    const glow=(a,b,d,c,k)=>cv.text('G',x+a*scale,y+b*scale,d*380*scale/128,alpha(c,k),art);
    const stripe=(pts,c)=>{
        const v=pts.map(a=>p(...a));
        for(const [w,k] of [[22,.11],[12,.25],[5,.9]])cv.polyline(v,scale*w,alpha(c,k));
        cv.polyline(v,1.3,white);
    };
    for(const side of ['L','R']){
        const near=side==='L';
        const front=near?[[20,249],[33,266],[52,278],[76,284]]:[[58,97],[74,79],[100,68]];
        const back=near?[[710,272],[737,263],[762,244],[778,219]]:[[713,68],[741,80],[758,100]];
        const head=lit.has('high')||lit.has('park'+side)||lit.has('corn'+side);
        const turn=lit.has('ind'+side);
        if(turn){
            // Driver's left is the near mirror in this three-quarter view.
            const mirror=near?[[239,260],[245,275],[257,286],[274,291]]:
                [[267,32],[276,20],[287,13],[298,11]];
            glow(...mirror[1],61,'#ff9415',.7);
            stripe(mirror,'#ffa314');
        }
        if(head||turn){
            const colour=turn?'#ff9b18':lit.has('high')?white:'#c5e8ff';
            glow(...front[1],lit.has('high')?177:117,colour,.68);
            stripe(front,colour);
        }
        if(turn||lit.has('brake')||lit.has('reverse')||lit.has('rearFog')){
            const colour=turn?'#ff9b18':lit.has('reverse')?white:'#ff232b';
            glow(...back[1],115,colour,.7);
            stripe(back,colour);
        }
    }
    if(lit.has('fog')){glow(41,304,91,white,.6);stripe([[35,297],[54,305]],white);}
}
module.exports={ice,gold,red,white,dim,seam,label,mid,right,header,fit,choice,action,car,reason};
