'use strict';
const fs=require('fs'),{Canvas}=require('../kit/runtime/canvas');
const c=new Canvas(140,140),w='#edf6ff',b='#59b8ff';
[36,104].forEach(y=>{
    c.line(28,y,112,y,6,w);
    [24,116].forEach(x=>c.roundRect(x-9,y-21,18,42,6,w));
    c.circle(70,y,10,b);
});
c.line(70,46,70,94,5,b);
[46,94].forEach(x=>{
    const p=[[x,47],[x,52],[x-8,57],[x+8,65],[x-8,73],[x+8,81],[x,87],[x,93]];
    c.polyline(p,4,b);
});
if(process.argv[2]) fs.writeFileSync(process.argv[2],c.png(9));
else console.log('Icon generator: pass an output path to write the PNG.');
