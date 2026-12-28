'use strict';
// Generate an offline browser stand from the app's actual entry point and view.
const fs=require('fs'), path=require('path');
const root=path.resolve(__dirname,'../apps/getproger_eq_config');
const html=fs.readFileSync(path.join(__dirname,'demo.html'),'utf8');
const sources=['controls','model','profile-model','profile-store','presets','preset-data','observed-controls',
    'bmw','debug','storage','studio','tabs','cockpit','view','audio','remote','main'].map(name=>
    "modules['./"+name+"']=function(module,require){\n"+fs.readFileSync(path.join(root,name+'.js'),'utf8')+"\n};").join('\n');
const images=require(path.join(root,'art-data')).concat(require(path.join(root,'cockpit-art'))).map(({w,h,data})=>
    [w,h,require('zlib').inflateSync(Buffer.from(data,'base64')).toString('base64')]);
const icon=fs.readFileSync(path.join(root,'icon.png')).toString('base64');
fs.writeFileSync(process.argv[2],html.replace('/* APP */',()=>sources)
    .replace('/* PICTURES */',()=>JSON.stringify(images)).replace(/ICON_DATA/g,icon));
