'use strict';
// Munich Cockpit v2. Coordinates are logical ID7 pixels, independent of display scale.
const blue='#2078ff',ice='#8bd4ff',green='#00d494',gold='#dec08a',ink='#e8eff8',
    muted='#91a7c3',amber='#ffad44',rule='#8bd4ff32',shadow='#020409';
function fiber(cv,x,y,w){
    cv.rampRect(x,y,w,2,0,['#0a3ca8',blue,green,'#00d49488']);
}
function backdrop(cv){
    cv.clear(shadow);
    cv.gradientRect(0,0,1600,520,[[0,shadow],[.63,'#061329'],[.87,'#03111c'],[1,shadow]]);
    cv.gradientRect(0,491,1600,27,[[0,'#2078ff00'],[1,'#2078ff18']]);
    fiber(cv,0,518,1600);
}
function controls(cv,action){
    function text(str,x,y,size,color,room,align,spacing,font){
        const s=String(str),o={font:font||'label',literal:true,align:align||'left',spacing:spacing||0};
        const width=cv.textWidth(s,size,o);
        if(width>room){
            o.spacing=0;
            size*=room/width;
        }
        cv.text(s,x,y,size,color||ink,o);
    }
    function btn(id,title,x,y,w,h,active,disabled,size){
        const selected=active&&!disabled, fg=disabled?'#71849d':selected?'#ffffff':'#c3d5ec';
        if(!disabled)cv.gradientRect(x,y,w,h,selected?
            [[0,'#2078ff59'],[1,'#0a3ca819']]:[[0,'#c7e2ff12'],[1,'#c7e2ff03']]);
        cv.fillRect(x,y+h-2,w,2,selected?blue:disabled?rule:'#8bd4ff64');
        if(selected)cv.gradientRect(x,y+h-11,w,9,[[0,'#2078ff00'],[1,'#2078ff27']]);
        // Draw the symbols explicitly. The ID7 Russian atlas omits arrows and U+2212.
        const cx=x+w/2,cy=y+h/2;
        if(title==='−'||title==='+'){
            cv.line(cx-11,cy,cx+11,cy,2.5,fg);
            if(title==='+')cv.line(cx,cy-11,cx,cy+11,2.5,fg);
        }else if(['↑','↓','←','→'].includes(title)){
            const dx=title==='←'?-1:title==='→'?1:0,dy=title==='↑'?-1:title==='↓'?1:0;
            cv.line(cx-dx*13,cy-dy*13,cx+dx*13,cy+dy*13,2.5,fg);
            for(const sign of [-1,1])cv.line(cx+dx*13,cy+dy*13,cx+dx*3+dy*sign*10,cy+dy*3+dx*sign*10,2.5,fg);
        }else text(title.toUpperCase(),cx,cy+7,size||20,fg,w-22,'center',1.25);
        if(!disabled)cv.target(x,y,w,h,()=>action(id),id,2);
    }
    function segmented(keys,labels,selected,x,y,w,h){
        const u=(w+10)/keys.length;
        keys.forEach((key,i)=>btn(key,labels[i],x+i*u,y,u-10,h,i===selected,false,19));
    }
    function banner(title,info){
        cv.line(33,88,39,62,3,green);
        text(title,54,82,21,gold,620,'left',1);
        text(info,1568,82,21,muted,652,'right',.35);
    }
    return {text,btn,segmented,banner};
}
function header(cv,tabs,sel,badges){
    // Full-screen: preserve native status strip, rotary focus and touch claims.
    const info={tabs,sel,badges};
    if(cv.chrome){cv.chrome.tabs=info;return;}
    cv.tabInfo=info;
    cv.tabRects=[];
    const {text}=controls(cv);
    const xs=[32,237,428,593,796];
    tabs.forEach((name,i)=>{
        const x=xs[i],w=xs[i+1]-x;
        text(name.toUpperCase(),x,32,20,i===sel?ink:muted,w-23,'left',1.4);
        if(i===sel){
            cv.gradientRect(x,33,w-27,14,[[0,'#2078ff00'],[.65,'#2078ff38'],[1,'#2078ff00']]);
            fiber(cv,x,41,w-27);
        }
        cv.tabRects.push({i,x:x-12,y:0,w,h:49});
    });
    let edge=1568;
    for(const badge of badges){
        text(badge.text.toUpperCase(),edge,32,18,badge.color,320,'right',1.45);
        edge-=Math.min(320,cv.textWidth(badge.text.toUpperCase(),18,{font:'label',literal:true,spacing:1.45}))+34;
    }
}
// Schematic, not a feed. Offset zero is the centre of the guide. Never infer a
// measured crop from an automatic or unavailable width.
function projection(cv,p){
    const {text}=controls(cv);
    const cx=520,top=198,base=379;
    cv.fill([[cx-99,top],[cx+99,top],[cx+246,base],[cx-246,base]],'#0a3ca827');
    for(const d of [-1,1]){
        cv.line(cx+d*99,top,cx+d*246,base,1.5,'#8bd4ff55');
        for(let i=0;i<5;i++){
            const t=i*i/25;
            cv.line(cx+d*(47+100*t),top+181*t,cx+d*(50+100*t),top+181*t+6+i*2,2,'#8bd4ff4b');
        }
    }
    const route=[[cx,363],[cx,323],[cx+2,300],[cx+8,282],[cx+18,264],[cx+57,213]];
    cv.polyline(route,23,'#2078ff1a');cv.polyline(route,14,'#2078ff50');
    cv.polyline(route,8,blue);cv.polyline(route,2.5,ice);
    cv.fill([[cx,313],[cx+13,342],[cx,336],[cx-13,342]],'#ffffff');
    if(p.width){
        const w=p.width*3.0,h=62+p.width*.94;
        const x=cx-w/2+p.x*.095,y=289-h/2+p.y*.021;
        for(const v of [0,1]){
            for(let a=0;a<w;a+=14)cv.fillRect(x+a,y+v*h,Math.min(w-a,8),1.5,gold);
            for(let a=0;a<h;a+=14)cv.fillRect(x+v*w,y+a,1.5,Math.min(h-a,8),gold);
        }
    }
    text('СХЕМА HUD',36,192,17,gold,214,'left',2);
    text(p.width?p.width+'%':'Авто',36,250,51,ice,170,'left',0,'light');
}
module.exports={blue,ice,green,gold,ink,muted,amber,rule,backdrop,controls,projection,header};
