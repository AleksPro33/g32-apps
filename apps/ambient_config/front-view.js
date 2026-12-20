'use strict';
const V = require('./exterior');
const Studio = require('./studio');
const fonts = require('./kit/fonts');
const {withAlpha:alpha} = require('./kit/canvas');
const {SLOW} = require('./strobe-preview');
const sections = [['park','Габариты'],['low','Ближний'],['high','Дальний'],['fog','Противотуманки'],['turn','Поворотники']];
const family = 'g32front';

// Same single-channel texture on the MGU recorder and on the software canvas.
function register() {
    try {
        const pixels = require('zlib').inflateSync(Buffer.from(require('./g32-front'), 'base64'));
        if (pixels.length !== 520 * 192) return false;
        const atlas = {size:188, ascent:0, descent:188, atlasW:520, atlasH:192,
            glyphs:{70:[2,2,516,188,0,0,516]}, alpha:pixels, family, cacheKey:'g32-front-v1'};
        const get = fonts.get, has = fonts.has;
        fonts.get = (name,size,text) => name === family ? atlas : get(name,size,text);
        fonts.has = name => name === family || has(name);
        return true;
    } catch (e) {
        console.warn('G32 front view: ' + e.message);
        return false;
    }
}
const detailed = register();

function car(cv, frame, top) {
    // Camera faces the car. Driver's left appears on the right of the display.
    const cx = 330;
    if (detailed) cv.text('F',cx-258,top,188,'#ebf3ff',{font:family,literal:true});
    else {
        cv.roundRect(cx-246,top+29,492,143,45,'#222c38');
        cv.roundRect(cx-116,top+46,232,55,18,'#030508');
        cv.line(cx,top+46,cx,top+101,5,'#566779');
    }
    for (const sign of [-1,1]) {
        const side = sign > 0 ? 'left' : 'right';
        const lamp = frame.side === side || frame.side === 'both' ? frame.lamp : '';
        const x = dx => cx + sign*dx;
        const stroke = (points, width, colour) => cv.polyline(points.map(p=>[x(p[0]),top+p[1]]),width,colour);
        const glow = (dx,y,r,c) => {
            if (fonts.has('g32cabin')) cv.text('G',x(dx),top+y,380*r/128,c,{font:'g32cabin',literal:true});
            else cv.circle(x(dx),top+y,r/4,alpha(c,.25));
        };
        const lit = (pts,c,w) => {
            stroke(pts,w+13,alpha(c,.12)); stroke(pts,w+6,alpha(c,.36));
            stroke(pts,w,c); stroke(pts,1.4,'#ffffff');
        };
        // The near edge of each mirror sits just outside the cropped bonnet.
        // This is a visual component of the side indicator, never a new BDC output.
        const panel=(pts,c)=>cv.fill(pts.map(p=>[x(p[0]),top+p[1]]),c);
        panel([[203,9],[222,18],[246,14],[253,21],[239,28],[221,29],[210,25]],'#15191f');
        stroke([[210,17],[222,22],[242,18]],2,'#444a52');
        const shell=[[234,10],[238,6],[246,3],[258,2],[272,3],[283,6],[289,10],
            [291,15],[289,19],[285,23],[273,25],[250,25],[241,22],[236,17],[234,10]];
        panel(shell,'#242932');
        stroke(shell,1.1,'#646974');
        panel([[235,10],[242,6],[255,3],[271,4],[283,7],[288,11],[289,15],
            [278,17],[258,17],[245,15]],'#545b67');
        panel([[237,10],[247,5],[258,3],[274,5],[283,8],[287,11],[273,9],
            [256,9],[243,12]],'#828a97');
        stroke([[241,8],[248,5],[257,4],[269,5],[280,7]],1.3,'#c7cdd5');
        stroke([[248,22],[267,23],[281,21],[287,18]],1,'#454e5b');
        const repeater=[[246,15],[257,17],[272,17],[283,16],[289,14]];
        stroke(repeater,5,'#12171c');
        stroke(repeater,2,'#9099a3');
        const ice = '#a0daff';
        const drl = [[[137,68],[144,76],[165,76],[172,62],[168,54]],
            [[180,63],[188,74],[208,73],[215,58],[210,49]]];
        const brow = [[129,53],[178,48],[216,42]];
        const fog = [[163,130],[203,129]];
        if (!detailed) for (const line of drl.concat([brow,fog])) stroke(line,3,'#637587');
        if (lamp === 'unit' || lamp === 'park') for (const line of drl) lit(line,ice,3);
        if (lamp === 'turn') {
            lit(brow,'#ff9b0e',5);
            glow(270,16,56,'#ff9208');
            lit(repeater,'#ffa314',3.6);
        }
        if (lamp === 'fog') {
            glow(183,129,84,ice);
            lit(fog,'#e1f3ff',6);
        }
        const beam = (dx,y) => {
            glow(dx,y,124,ice);
            glow(dx,y,64,'#ffffff');
            cv.circle(x(dx),top+y,9,'#ffffff');
            stroke([[dx-48,y],[dx+48,y]],1,alpha(ice,.55));
        };
        if (lamp === 'high' || lamp === 'unit') beam(154,64);
        if (lamp === 'low' || lamp === 'unit') beam(196,61);
        if (lamp === 'corner') beam(226,60);
    }
}

function draw(cv, preview, frame, refresh) {
    const keys = Studio.keys(cv,V.ice);
    const again = preview.stopped || preview.sample;
    const toggle = () => { preview.toggle(); return refresh(); };
    keys.target('front-toggle',20,41,270,35,toggle);
    keys.target('front-car',35,78,590,188,toggle);
    if (again) cv.fill([[30,51],[30,69],[46,60]],V.ice);
    else cv.roundRect(31,53,14,14,2,V.ice);
    cv.text(again?'Смотреть мигание':'Предпросмотр',57,68,24,V.white,V.label);
    for (const speed of [1,SLOW]) {
        V.choice(cv,'front-speed-'+speed,speed===1?305:445,41,speed===1?132:188,35,
            speed===1?'Без замедления':'В 3 раза медленнее',()=>{
                preview.speed=speed; preview.reset(); return refresh();
            },!preview.sample && preview.speed===speed);
    }
    car(cv,frame,78);
    sections.forEach(([key,name],i)=>{
        V.choice(cv,'front-'+key,[26,137,239,342,503][i],270,[104,95,96,154,131][i],43,name,()=>{
            preview.inspect(key); return refresh();
        },preview.sample===key,false,key==='turn'?'#ffae43':V.ice);
    });
}
module.exports = {car,draw};
