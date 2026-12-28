'use strict';

// Vector preview on the settings screen only. The coordinates refer to the
// drawing area, never to the vehicle's display or to a live navigation feed.
function layout(panel, state) {
    const m = state.mode;
    function area(w, h, x, y, roomX, roomY, input) {
        const dx = roomX - w / 2, dy = roomY - h / 2;
        return {x:x - w / 2 + dx * input[1] / 100, y:y - h / 2 - dy * input[2] / 100, w, h, dx, dy};
    }
    const s = state.cue[0] / 100;
    const cue = panel
        ? (m === 0 ? null : area((m === 2 ? 285 : 200) * s, 61.5 * s, 500, 170.75, 181, 39.75, state.cue))
        : area([160,174,298][m] * s, (m === 0 ? 43.5 : 66) * s,
            [600,630,700][m], m === 0 ? 275 : 269, [135,120,190][m], 85, state.cue);
    const w = (panel ? 4.4 : 2.8) * state.map[0];
    const top = 210 - w * .2, bottom = 357.5;
    const map = panel
        ? area(w, w / 2, 486, (top + bottom) / 2, 195, (bottom - top) / 2, state.map)
        : (m === 0 ? null : area(w, w / 2, 350, 232.5, 150, 70, state.map));
    return {map, cue};
}

// Use the same coordinates for the display list and the returned touch regions.
function surface(cv, box) {
    const sx = box.w / 1000, sy = box.h / 500, scale = Math.min(sx, sy);
    const X = v => box.x + v * sx, Y = v => box.y + v * sy;
    const points = pts => pts.map(p => [X(p[0]), Y(p[1])]);
    return {
        rect:(x,y,w,h,c) => cv.fillRect(X(x),Y(y),w*sx,h*sy,c),
        grad:(x,y,w,h,a,b) => cv.gradientRect(X(x),Y(y),w*sx,h*sy,[[0,a],[1,b]]),
        round:(x,y,w,h,r,c) => cv.roundRect(X(x),Y(y),w*sx,h*sy,r*scale,c),
        frame:(x,y,w,h,r,t,c) => cv.strokeRoundRect(X(x),Y(y),w*sx,h*sy,r*scale,t*scale,c),
        dot:(x,y,r,c) => cv.circle(X(x),Y(y),r*scale,c),
        line:(x,y,u,v,t,c) => cv.line(X(x),Y(y),X(u),Y(v),t*scale,c),
        path:(pts,t,c) => cv.polyline(points(pts),t*scale,c),
        fill:(pts,c) => cv.fill(points(pts),c),
        text:(str,x,y,size,c) => cv.text(str,X(x),Y(y),size*scale,c,{align:'center',font:'bold',literal:true}),
        bounds:r => r && {x:X(r.x),y:Y(r.y),w:r.w*sx,h:r.h*sy,dx:r.dx*sx,dy:r.dy*sy}
    };
}

function windscreen(p, night) {
    p.grad(0,0,1000,158,night?'#08132a':'#5f91bd',night?'#394661':'#e6d9c9');
    const horizon = 154;
    for (let i=0; i<20; i++) {
        const x=i*50, y=33+(i*37%82)+Math.max(0,55-Math.abs(x-500)*.23);
        const h=Math.max(9,horizon-y);
        p.rect(x,horizon-h,50,h,night?'#141c2e':'#586f84');
        p.rect(x,horizon-h,8,h,night?'#252f45':'#94a2af');
        for(let j=0;j<3;j++) {
            if(h>15+j*18 && (i+j)%3!==0) {
                p.rect(x+15,horizon-h+7+j*18,11,5,night?'#e1ba7d':'#acbbc6');
                p.rect(x+31,horizon-h+7+j*18,9,5,night?'#ac8c68':'#90a4b9');
            }
        }
    }
    p.grad(0,horizon,1000,255,night?'#181f2d':'#414f60',night?'#0c111d':'#273445');
    for (const sign of [-1,1]) {
        const pt=(x,y)=>[500+sign*x,y];
        p.fill([pt(68,154),pt(500,154),pt(500,332)],night?'#111825':'#57626e');
        p.path([pt(68,154),pt(500,332)],5,'#adb5c2');
        p.path([pt(68,148),pt(497,293)],5,night?'#666d80':'#c3cad1');
        for(const z of [.1,.28,.54,.87]) {
            const x=500+sign*(68+427*z), y=152+145*z;
            p.line(x,y,x,y-50-167*z,2+3*z,night?'#0d162a':'#344459');
            p.line(x,y-50-167*z,x-38*sign*z,y-50-167*z,4,night?'#fdce7d':'#657183');
            if(night) p.dot(x-28*sign*z,y-50-167*z,11*z,[255,200,94,58]);
        }
        for(const z of [.07,.19,.39,.69]) {
            const e=z*1.35;
            p.fill([pt(25+206*z,154+258*z),pt(26+217*z,154+258*z),
                pt(26+217*e,154+258*e),pt(25+206*e,154+258*e)],night?'#424b5a':'#7d8992');
        }
        for(const z of [.25,.5,.75]) {
            p.dot(500+sign*(68+427*z),152+145*z,4,night?'#ff8b38':'#fbac44');
        }
    }
    p.fill([[0,371],[260,397],[740,397],[1000,371],[1000,500],[0,500]],'#111923');
    p.path([[1,383],[260,408],[740,408],[999,383]],2,'#445166');
    p.grad(0,424,1000,76,'#151c25','#070b12');
}

function instruments(p) {
    p.grad(0,0,1000,500,'#111a27','#02050a');
    p.round(12,44,976,405,95,'#030609');
    p.frame(12,44,976,405,95,2,'#35424f');
    p.grad(306,100,388,274,'#060a10','#111d28');
    for(const mirror of [false,true]) {
        const X=x=>mirror?1000-x:x;
        const arc=[[305,91],[211,100],[146,120],[99,151],[68,194],[61,223],[70,255],[109,325],[143,367],[178,382],[288,382]];
        const curve=arc.map(t=>[X(t[0]),t[1]]);
        p.fill(curve.concat([[X(221),313],[X(181),237],[X(203),179]]),'#0a3ca8');
        p.path(curve,4,'#c7d7e9');
        p.path(curve.slice(0,mirror?3:2),6,mirror?'#fb344b':'#3e94ff');
        const nums=mirror?['7','6','5','4','3','2','1','0']:['260','220','180','140','100','60','30','0'];
        const marks=[[274,116],[207,128],[153,149],[114,184],[90,225],[111,273],[140,321],[176,363]];
        marks.forEach((v,i)=>p.text(nums[i],X(v[0]),v[1]+6,21,'#e1eaf8'));
        p.line(X(216),307,X(193),377,6,'#ff3344');
    }
    p.text('0',220,256,61,'#f2f6ff');
    p.text('км/ч',220,285,22,'#95acc4');
    p.text('D1',791,255,51,'#f2f6ff');
    p.text('COMFORT',791,283,18,'#8dc6ff');
    p.dot(245,382,22,'#dd2b3d');
    p.dot(245,382,17,'#f4f6fb');
    p.text('60',245,390,22,'#19202e');
    for(let i=0;i<3;i++) {
        const x=480+i*13;
        p.fill([[x,94],[x+10,94],[x+20,77],[x+10,77]],['#64c8fd','#1359c9','#f83943'][i]);
    }
    p.text('11:23',211,422,24,'#e5e9f4');
    p.text('ул. Тверская',500,422,24,'#e5e9f4');
    p.text('+ 3 °C',789,422,24,'#e5e9f4');
}

function ink(rgb,opacity) {return rgb.concat(Math.round(255*opacity));}

function streets(p, r, panel, state) {
    // HUD streets and marker use a fixed grid. Only its visible extent changes.
    // The cluster scales its grid and marker with the window instead.
    const k=panel?r.w/300:1;
    const x=r.x+r.w/2, y=r.y+r.h*.7;
    const night=panel || state.theme==='night';
    const values=panel?[0,100,100,65]:state[state.theme];
    const bg=1-values[0]/100, route=values[1]/100, car=values[2]/100;
    const brightness=.35+values[3]*.013;
    const shade=rgb=>ink(rgb.map(v=>Math.min(255,Math.round(v*brightness))),bg);
    if(bg>0) {
        p.round(r.x,r.y,r.w,r.h,4,ink(night?[17,35,57]:[253,238,181],bg));
        const minor=shade(night?[70,93,123]:[153,135,105]);
        const major=shade(night?[132,169,201]:[255,251,227]);
        // Trim each road explicitly. Software playback ignores the GPU clip command.
        for (const offset of [-120,-92,-48,-23,0,45,82,117]) {
            if(Math.abs(offset*k)+3*k>r.w/2) continue;
            const thick=offset===0||offset===82;
            p.line(x+offset*k,r.y+3*k,x+offset*k,r.y+r.h-3*k,(thick?5:1.7)*k,thick?major:minor);
        }
        for(const offset of [-81,-56,-24,8,31]) {
            if(offset*k < -.7*r.h+3*k || offset*k > .3*r.h-3*k) continue;
            p.line(r.x+3*k,y+offset*k,r.x+r.w-3*k,y+offset*k,(offset===-24?5:1.7)*k,offset===-24?major:minor);
        }
    }
    const turn=[[x,y],[x,y-16*k],[x+2*k,y-21*k],[x+8*k,y-24*k],[r.x+r.w-4.5*k,y-24*k]];
    p.path(turn,10*k,ink([10,60,168],route));
    p.path(turn,5*k,ink(night?[139,212,255]:[32,120,255],.35+.65*route));
    const yellow=ink([255,213,50],.4+.6*car);
    if(panel) {
        p.fill([[x,y-16*k],[x+15*k,y+15*k],[x,y+10*k],[x-15*k,y+15*k]],yellow);
        p.fill([[x,y-12*k],[x,y+8*k],[x-12*k,y+12*k]],'#fff29d');
    } else {
        p.round(x-7,y-11.7,14,23.4,4,ink([255,255,255],car));
        p.round(x-6,y-10.7,12,21.4,3,ink([7,15,32],car));
        p.round(x-5,y-9.7,10,19.4,2,yellow);
        p.rect(x-4,y-6,8,4,ink([20,34,46],.4+.6*car));
        p.rect(x-4,y+4,8,3,ink([20,34,46],.4+.6*car));
    }
}

function guidance(p, r, panel, mode) {
    const k=r.h/(panel?61.5:mode===0?43.5:66);
    const mid=r.y+r.h/2, left=r.x+12*k, arrowY=mid-(mode?5:0)*k;
    if(panel) {
        p.round(r.x,r.y,r.w,r.h,9*k,'#101722');
        p.frame(r.x,r.y,r.w,r.h,9*k,1.3*k,'#b7c8db');
    }
    if(!panel)p.round(r.x,r.y,r.w,r.h,4*k,'#020409c9');
    const white='#f6fbff';
    p.path([[left,arrowY+16*k],[left,arrowY-5*k],[left+5*k,arrowY-10*k],[left+23*k,arrowY-10*k]],7*k,white);
    p.fill([[left+20*k,arrowY-20*k],[left+34*k,arrowY-10*k],[left+20*k,arrowY]],white);
    const cut=r.x+(mode===2?r.w-89*k:r.w);
    const center=(left+37*k+cut)/2;
    p.text('350 м',center,mid+(mode?0:10)*k,(panel?27:31)*k,white);
    if(mode) p.text('ул. Тверская',center,mid+23*k,17*k,white);
    if(mode===2) {
        p.line(cut,mid-20*k,cut,mid+20*k,1.5*k,'#8596ad');
        p.text('11:41',cut+44*k,mid-2*k,22*k,white);
        p.text('18 мин',cut+44*k,mid+20*k,17*k,white);
    }
}

function draw(cv,box,device,state,editing) {
    const panel=device==='cluster', p=surface(cv,box);
    const areas=layout(panel,state);
    if(panel) instruments(p);
    else {
        windscreen(p,state.theme==='night');
        p.text('0 км/ч',state.mode?351:381,state.mode?351:289,28,'#051121');
        p.text('0 км/ч',state.mode?350:380,state.mode?349:287,28,'#edf5ff');
    }
    if(areas.map) streets(p,areas.map,panel,state);
    const a=areas[editing];
    if(a && editing==='map') p.frame(a.x-2,a.y-2,a.w+4,a.h+4,6,2,'#8bd4ff');
    if(areas.cue) guidance(p,areas.cue,panel,state.mode);
    if(a && editing==='cue') p.frame(a.x-2,a.y-2,a.w+4,a.h+4,6,2,'#dec08a');
    return {map:p.bounds(areas.map),cue:p.bounds(areas.cue)};
}

module.exports={draw};
