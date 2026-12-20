'use strict';
const labels = ['Studio','Profiles','Scene','Surround','Memory','Settings'];
function entries(audioType) {
    return audioType === 'stereo' ? ['Scene','Settings'] : labels.slice();
}
module.exports = { labels, entries };
