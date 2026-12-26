'use strict';
const {Canvas,withAlpha}=require('./kit/canvas');
const {setImage}=require('./kit/record');
const fonts=require('./kit/fonts');

// The 110 px light atlas omits I and G. Both Canvas and Recorder can scale the
// complete 64 px atlas to the original wordmark size, including at ID7 zoom.
const getFont=fonts.get;
fonts.get=function(family,size,text){
    if(family==='g32OpeningLight')return getFont('light',64,text);
    return getFont(family,size,text);
};

// Original 48 px GitHub avatar for @AleksPro33, stored as compressed RGBA.
// One texture per renderer connection, including after a controller reconnect.
const LOGO=9300;
const avatar=require('zlib').inflateSync(Buffer.from(
    'eJztmPlPE0EUx/8q0HhEoib6g1EixJgYY6KpCoIo3mi5CoIXl4hAOFRqFQ2KgnKDKIiKoNhWOeRWoKApQk+gec577Q5dvKnQkMw3'+
    'mbQzO/v2M2+/87ZbACEhISEhoVmZrBYIuZYMoaz1GIZorFrbTH3V/Wt8Xuy9fBqraHtJ/W7DZzoPG8ZA5T4ppTnXn5ZR32y38tjt'+
    'n/tprFb3mvoYT1J88Q1Z7H/RuNkEvpF7qb0b6KaxgoYK6gemKfm8wNQzNJZf/5j6bf0f+XkYA3WqMIv6UUW51J+0mvmcV90faEzT'+
    'WOmMzeJJ2p4eLYst+AW/4Bf8gl/wC37BL/gF/0Lzb00+za//v/g3nj8Khm/G/8bvYGMXSjU/8NfoWsA+Pf3P7L/iVzN+H6VzbLUq'+
    'BHLqSmBL0kmP+POePIJdmfHgE6lgTc4vyUEr9JzfNj0FefWPwC8ulK4lNU/4pfN9lAo4eCMVekaHOIPFboPM6mK42VjlEX9UUR4Y'+
    'TRP82CjzDr7bLYvcB75KT/kVEJByBp61t8muX/b2BWy6eILWN5/9a7bZ+Pl4nbVnwygPUzOzfmwf6of1Zw/Nm39tfBh5csrN47rB'+
    'HtidnUD3A+csj9oP5fN4/0XR/asphtWxB/i9DkxVQkPHOz7nb/bviduZMn4T48f793XyG48zOmGEGPbuvszNT0H5l6BrZHBe7O4a'+
    'Mn7hOaT7wWIfKkiDvrFhCPgFP84b+GKAxIdqlsN9Mn532dmewnPd95R/cgTU6Vs95p6rN32dsPOqintqRXQQrIwJ/jk/W6Nf3EHO'+
    'tPnSSWjs1Mri1b1vBf+kCNf8vbQGjINrWijNOBxQ/PoZbDh3hPsEm+r+dTr21s0/yI3ey6krBeuUncdATwQzb0jzsA6gd9BDC6la'+
    'fQs0denp+6TVAinld2FFTJAzxyzfOzJi6T8qH1c+j2kyyHuSjOZJSCxR056U2PdkJ4L+U++CcksqoOeXAsLV6dA/NkJj+Bmuvszr'+
    'qHuT9u/0zAzcel4N61y1Cte36eJxqpGLKc3zKqrX5H2W91SWf5PN+R9hU5cOtqVFyp5H6ZVFVKto3LW+VcxPWNPMrLYtthzM3/ea'+
    '68n70r7E7w/YfkDvY55vN1XD+oTDruMKvl5sWMPc/eQtTVjMkFJ2h+qPVE+xLrX2dtJx9Pn5Eg3Vcsz7jiux0NLb4WXqH4X1H58D'+
    'vsrZHEcUZsOwK8f4fMX1VWpfeZn092rs0JLHpTVgzcyqeQBrVKHUr9I2exvxj8LfRbi/Medz69BS4JdENf6hvMYvJX5JHcMDsMr1'+
    '22Ip8qMkLwl+72hk/Cs9ryxeeNYKLY6+AxH+4z4=','base64'));
const BG='#000207',FADE=340,LIMIT=2000;
const LAMP=9301;
const mark={w:48,h:48,d:avatar};
const light={w:960,h:480,d:null};

// Use the profile sign as a stencil so the white avatar tile never flashes
// on the night display. Red channel has the greatest contrast on this mark.
for(let i=0;i<mark.d.length;i+=4){
    const mask=Math.min(255,Math.round((255-mark.d[i])*255/209));
    mark.d[i]=132;mark.d[i+1]=218;mark.d[i+2]=198;mark.d[i+3]=mask;
}
// Feather the light into the UI on all four sides. The same coverage mask
// is used by the HMI blitter and the native premultiplied texture.
function ease(t){
    return t>=1?1:t*t*(3-2*t);
}
function loadLight(){
    if(light.d)return;
    const rgba=require('zlib').inflateSync(Buffer.from(require('./night-light'),'base64'));
    for(let j=0;j<light.h;j++){
        const v=ease(Math.min(j,light.h-1-j)/78);
        for(let i=0;i<light.w;i++){
            const u=ease(i/175)*ease((light.w-1-i)/82);
            rgba[4*(j*light.w+i)+3]=Math.round(255*u*v);
        }
    }
    light.d=rgba;
    setImage(LAMP,light.w,light.h,rgba);
}
setImage(LOGO,mark.w,mark.h,mark.d);

function art(cv,x,y,a){
    loadLight();
    const tx=x-700,ty=y+98;
    // Let the credit and wordmark clear before the lighting controls appear.
    const label=ease(Math.max(0,(a-0.45)/0.55));
    if(cv.image){
        cv.alpha(a).image(LAMP,x-210,y-250,light.w,light.h);
        cv.alpha(label).image(LOGO,tx-7,ty-26,mark.w,mark.h).alpha(1);
    }else{
        cv.blit(light,x-210,y-250);
        cv.blit(mark,tx-7,ty-26);
    }
    cv.text('G32',tx-2,y-97,50,withAlpha('#a8c9df',label),{font:'g32OpeningLight',spacing:9,literal:true});
    cv.text('LIGHT',tx-6,y+14,115,withAlpha('#eff6fc',label),{font:'g32OpeningLight',spacing:7,literal:true});
    cv.text('Разработчик',tx+50,ty+8,23,withAlpha('#94a8bc',label),{literal:true});
    cv.text('AleksPro',tx+190,ty+8,27,withAlpha('#e6eff9',label),{literal:true,font:'bold'});
}

function create(ctx,now){
    const d=ctx.display, ui=ctx.ui, name='MAIN_GFX';
    let armed, start, visible, sent, still;
    function reset(on){
        armed=on; start=visible=still=null; sent=false;
    }
    function soft(n,cv){
        if(!armed)return ui.image(n,cv);
        if(!still){
            still=new Canvas(1600,520).clear(BG);
            art(still,836,278,1);
        }
        return ui.image(n,still);
    }
    function next(allowed){
        if(!armed)return 0;
        const g=d.gpu, t=now();
        if(start===null)start=t;
        const showing=g&&g.ready&&d.active('MAIN')&&g.visible&&g.onScreen&&sent;
        if(!allowed||!g||d.sheet||d.blocked||d.layout()!=='full'||
            (t<start||(t-start>=LIMIT&&(!showing||visible===null)))||
            (g.ready&&(!g.native||!g.info||!g.info.frontGate||g.screen.w!==1920||g.screen.h!==720))){
            // Even a ticking renderer can fail to reach the foreground. In
            // that case let the kit refresh the HMI with the usable page.
            if(sent&&!showing)d.openPageSent=false;
            reset(false);return 0;
        }
        if(!showing){
            visible=null;return 1;
        }
        if(visible===null)visible=t;
        const f=Math.min(1,Math.max(0,(t-visible)/FADE));
        if(f===1)reset(false);
        return 1-f*f*(3-2*f);
    }
    function present(r,a){
        if(!d.active('MAIN')){
            if(!sent)Promise.resolve(soft(name)).catch(e=>ctx.log.warn('opening: '+e));
            sent=true;
            return;
        }
        // The soft callback is also used during the controller reconnect.
        // Leave the native header, back column and Stop all handling to the kit.
        if(r.targets)r.targets.length=0;
        r.scroll=false;
        r.xf(1,0,0).noclip().fillRect(0,0,1920,720,withAlpha(BG,ease(a)));
        art(r,960,360,a*a);
        r.xf();
        sent=true;
        return d.present(name,r,soft);
    }
    reset(ui.isVisible('MAIN'));
    return {reset,next,present,active:()=>armed};
}
module.exports={create,art};
