'use strict';
// Run after build.py ambient_config --language ru --preview-only.
// Check both rendering paths in the staged app without the old standalone JSON.
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.resolve(__dirname, '../..');
const stage = path.join(root, 'dist/ambient_config/source/javascript');
const load = name => require(path.join(stage, name));
const fonts = load('kit/fonts');
const {Recorder, atlasById, play} = load('kit/record');
const {Canvas} = load('kit/canvas');
const label = fonts.get('label', 24, 'A');
assert(!fs.existsSync(path.join(stage,'kit/fonts/g32cabin.json')));
assert(!fonts.has('g32cabin'));
load('studio');
assert(fonts.has('g32cabin'));
assert.strictEqual(fonts.get('label',24,'A'),label);
const original = require(path.join(root,'apps/ambient_config/g32-runtime/fonts/g32cabin.json'));
assert.deepStrictEqual(load('g32-model'), original);
const model = fonts.get('g32cabin',380,'C');
assert.strictEqual(model.alpha.length,952*384);
const draw = cv => load('exterior').car(cv,16,84,.78,new Set(['parkL','parkR','brake']));
const rec = new Recorder(1600,520);
draw(rec);
assert(Array.from(rec.atlases).some(id=>atlasById(id)===model));
const frame = new Canvas(1600,520);
play(rec.words(),frame);
const direct = new Canvas(1600,520);
draw(direct);
for(const f of [direct, frame])assert(f.png().length>50000);
// Test the actual cabin plate and overlay in both display paths. Coordinates
// are measured on the 700x390 art, independent of the dashboard translation.
const studio = load('studio');
const off = {rgb:[0,0,0],bright:0}, blue = {rgb:[20,90,255],bright:95};
const amber = {rgb:[255,143,20],bright:95};
function render(options, recorded) {
    const cv = new Canvas(700,390);
    const dst = recorded ? new Recorder(700,390) : cv;
    studio.cabinHero(dst,0,0,700,390,options);
    if (recorded) play(dst.words(),cv);
    return cv.d;
}
function delta(a,b,x,y,r) {
    let n=0;
    for(let j=y-r;j<=y+r;j++) for(let i=x-r;i<=x+r;i++) {
        const k=(j*700+i)*4;
        for(let l=k;l<k+3;l++) n=Math.max(n,Math.abs(a[l]-b[l]));
    }
    return n;
}
for(const recorded of [false,true]) {
    const base=render({upper:off,lower:off},recorded);
    const dark=render({upper:off,lower:off,night:true},recorded);
    const lit=render({upper:blue,lower:amber,night:true},recorded);
    const seat=(280*700+450)*4;
    assert(base[seat]>100 && Math.abs(dark[seat]-(base[seat]*79+2*176)/255)<2,'night cabin shade');
    assert(delta(lit,dark,267,128,1)>120 && delta(lit,dark,510,141,1)>80,'guides drawn above shade');
    const top=render({upper:blue,lower:off},recorded);
    const bottom=render({upper:off,lower:amber},recorded);
    for(const [x,y] of [[178,194],[267,128],[301,108],[382,92],[506,126]]) {
        assert(delta(top,base,x,y,2)>50,'upper guide '+[x,y]);
        assert(delta(bottom,base,x,y,1)<8,'zone bleed '+[x,y]);
    }
    for(const [x,y] of [[381,103],[522,143],[355,133],[478,174],[212,244],[320,151],[357,309],[432,212]]) {
        assert(delta(bottom,base,x,y,2)>12,'lower guide, bin or carpet '+[x,y]);
    }
    for(const [x,y] of [[247,179],[261,119],[81,236],[438,103],[361,116]]) {
        assert.strictEqual(delta(top,base,x,y,2),0,'light across wheel, screen, pillar or armrest '+[x,y]);
    }
    // The thin guide stops at the panel gap. The indirect light starts
    // below the chrome and fades down the glove box and both door cards.
    assert(delta(top,base,332,82,0)<20,'dashboard / door gap');
    for(const [x,y] of [[312,121],[379,103],[510,141]]) {
        const edge=delta(bottom,base,x,y,1);
        const mid=delta(bottom,base,x,y+3,0);
        const far=delta(bottom,base,x,y+9,0);
        assert(edge>70 && edge>mid && mid>far && mid>10,'downward spill '+[x,y]);
    }
    for(const [x,y] of [[312,116],[274,143],[472,127],[496,132]]) {
        assert.strictEqual(delta(bottom,base,x,y,1),0,'light on trim, vents or handle '+[x,y]);
    }
    const test={upper:off,lower:off,flashSide:1,flashRgb:amber.rgb,frontOnly:true};
    const right=render(test,recorded);
    assert(delta(right,base,382,92,2)>60 && !delta(right,base,506,126,2));
    const warning=render(Object.assign({},test,{warningBoth:true,flashSide:'both'}),recorded);
    assert(delta(warning,right,381,103,2)>30);
    for(const night of [true,false]) {
        const profile={upper:blue,lower:blue,night,blinkBoth:true,flashRgb:amber.rgb};
        const steady=render(profile,recorded);
        for(const phase of [{flashSide:1},{darkSide:1},{flashSide:'both'},{darkSide:'both'}]) {
            const turn=render(Object.assign({},profile,phase),recorded);
            for(const [x,y] of [[382,92],[506,126]]) assert(delta(turn,steady,x,y,2)>50,'upper flashes');
            for(const [x,y] of [[381,103],[522,143],[355,133],[478,174],[301,108],[212,244],[320,151],[357,309],[432,212]]) {
                assert.strictEqual(delta(turn,steady,x,y,2),0,'only upper door strip changes '+[x,y]);
            }
        }
    }
}
console.log('PASS G32 cabin: upper/lower strips, occlusion, door bins, 4 footwells and front-only flash');
console.log('PASS G32 model: no JSON in package, embedded asset matches source, Canvas and Recorder, standard fonts');
