'use strict';
const labels = ['Studio','Tone','Cabin','Health'];
const parent = {Profiles:'Tone',Scene:'Cabin',Surround:'Cabin',Memory:'Studio',Settings:'Health'};
function entries(audioType) {
    return audioType === 'stereo' ? ['Scene','Settings'] : labels.slice();
}
function index(type,tab) {
    const list=entries(type);
    return list.indexOf(list.includes(tab)?tab:parent[tab]);
}
module.exports = { labels, entries, index, parent };
