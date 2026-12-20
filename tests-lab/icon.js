'use strict';
const fs = require('fs'), path = require('path');
const { Canvas } = require('../kit/runtime/canvas');
const cv = new Canvas(140,140);
cv.strokeRoundRect(11,20,118,100,23,5,'#c7e4ff');
[38,56,74,92,110].forEach(x=>[44,70,96].forEach(y=>cv.circle(x,y,1.8,'#709dbc')));
cv.polyline([[21,73],[41,73],[49,45],[63,97],[76,57],[86,73],[119,73]],6,'#55e4d5');
cv.circle(107,73,8,'#ffffff');
fs.writeFileSync(path.join(__dirname,'../apps/g32_lab/icon.png'),cv.png());
