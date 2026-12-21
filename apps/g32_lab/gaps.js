'use strict';
// Optional extension of drive v2. The aggregate counters survive detail rotation.
const reasons = ['timeout','invalid','offline','missing','error'];
const labels = ['Пауза скорости','Значение не распознано','Источник отключён','Нет подписки','Ошибка связи'];
const MAX_ROWS = 256, MAX_CODES = 32;
const integer = (x,lo,hi) => Number.isSafeInteger(x) && x>=lo && x<=hi;
const unknown = code => integer(code,0,255) && ![0,1,2,4,8].includes(code);
function codeCount(codes,i,code) {
    if ((i!==9 && i!==10) || !unknown(code)) return;
    const item=codes.find(x=>x[0]===i && x[1]===code);
    if (item) item[2]=Math.min(2147483647,item[2]+1);
    else if (codes.length<MAX_CODES) codes.push([i,code,1]);
}
function valid(b) {
    if (b.gaps===undefined) return true;
    const g=b.gaps;
    if (!g || Object.keys(g).sort().join()!=='codes,rows' ||
        !Array.isArray(g.rows) || g.rows.length>MAX_ROWS ||
        !Array.isArray(g.codes) || g.codes.length>MAX_CODES) return false;
    const seen=new Set(), totals=b.counts.map(()=>0);
    return g.codes.every(r=>{
        if (!Array.isArray(r)||r.length!==3) return false;
        const [i,code,n]=r, id=i*256+code;
        if (!integer(i,9,10)||!unknown(code)||!integer(n,1,2147483647)||seen.has(id)) return false;
        seen.add(id);
        return true;
    }) && g.rows.every(r=>{
        if (!Array.isArray(r)||r.length!==6) return false;
        const [i,why,last,at,back,still]=r;
        if (!integer(i,0,b.counts.length-1)||!integer(why,0,4)||!integer(at,0,b.ms)||
            !integer(last,-1,at)||(back!==-1&&!integer(back,at,b.ms))||!integer(still,0,1)||
            ++totals[i]>b.counts[i][2]) return false;
        return why===0 ? i===0 && last>=0 && at-last>3000 && back===at : still===0;
    });
}
function add(b,i,why,last,at,still) {
    const rows=b.gaps.rows;
    const row=[i,why,last,at,why===0?at:-1,still?1:0];
    if (rows.length>=MAX_ROWS) rows.shift();
    rows.push(row);
    b.counts[i][2]++;
    b.ms=Math.max(b.ms,at);
    return row;
}
function overview(b) {
    if (!b.gaps) return {};
    const result={};
    for (let j=b.gaps.rows.length-1;j>=0;j--) {
        const [i,why,last,at,back,still]=b.gaps.rows[j];
        if (result[i]) continue;
        result[i]=still?'Пауза при скорости до 1 км/ч на обеих границах':labels[why];
        if (why===0) result[i]+=' · '+((at-last)/1000).toFixed(1)+' с';
        else result[i]+=back===-1?' · возврат не записан':' · приём возобновлён';
    }
    return result;
}
module.exports={valid,add,codeCount,reasons,overview};
