'use strict';
const fs=require('fs');
const run=`
(async()=>{
    function assert(t,k){if(!t)throw Error(k);}
    function result(v){document.body.setAttribute('data-test',v);}
    const wait=async()=>{await new Promise(r=>setTimeout(r,50));await render();};
    try {
        await wait();await wait();
        async function tap(k){const t=frame.targets.find(x=>x.key===k);assert(t,k);await t.run();await wait();}
        for(let i=0;i<6;i++)await tap('tab'+i);
        await tap('tab0');assert(bitmaps.size===8,'textures');
        await tap('scene-5');await tap('tab1');await tap('profile-1');await tap('tab2');await tap('seat-1');
        assert(!frame.targets.some(x=>x.key==='apply'),'one-touch');
        await tap('tab4');await tap('save-1');await tap('tab0');
        assert(level[6]===3&&level[4]===-2&&level[5]===-2&&level[15]===2,'mix');
        byId('beat').click();await wait();
        assert(source&&buffer&&buffer.getChannelData(0).some(v=>v>.1)&&filters.length===9,'audio');
        byId('ab').click();await wait();assert(bypass,'bypass');
        byId('ab').click();byId('beat').click();assert(!source,'stop');
        await tap('hk-1');assert(level[2]===3&&level[6]===4&&level[15]===1,'Club Bass');
        await tap('hk-2');assert(level[14]===0&&level[15]===1&&level[4]===1,'Studio Hi-Fi');
        await tap('hk-0');assert(level[2]===2&&level[5]===-2&&level[14]===1&&level[15]===0,'Premium Sound');
        result('PASS');
    }catch(e){result(String(e));}
})();
`;
fs.writeFileSync('dist/test.html',fs.readFileSync(process.argv[2],'utf8').replace('</script>',()=>run+'</script>'));
