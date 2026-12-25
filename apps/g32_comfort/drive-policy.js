'use strict';
// Same positive button bindings as iteriodev_seats 1.6.7 and 1.6.8.
// This is the service convention, not a measured Hall sensor polarity.
const axes=Object.freeze({SLV:1,SHV:1,LNV:1,LKV:1,SNV:1,KHV:1,STV:1,LBV:1});
module.exports=Object.freeze({driver:axes,passenger:axes});
