'use strict';
// Mock the existing audio manager, including rejections and a delayed setter.
const assert=require('assert'),path=require('path');
const app=process.env.SOUND_STAGE || path.resolve(__dirname,'../dist/getproger_eq_config/source/javascript');
const B=require(path.join(app,'bmw')), C=require(path.join(app,'controls'));
const Audio=require(path.join(app,'audio')).Audio;
const raw={2:2,3:-2,4:0,5:0,6:4,7:3,8:0,9:0,10:-2,11:-4,12:-4,15:0,37:1,44:34};
const list=data=>Object.keys(data).map(k=>({type:Number(k),value:data[k]}));
const inspect=data=>B.inspect(C.index(list(data).map(p=>({kind:'sink',entity:1,key:p.type,value:p.value}))));
const base=inspect(raw);
assert.deepStrictEqual(B.names,['Студия','Концертный зал','Сцена','Кинотеатр','Лаундж']);
for(const n of [null,undefined,-1,5,0.5,false,'0'])assert(!B.valid(n));
assert.strictEqual(inspect(Object.assign({},raw,{14:0})),null);
assert.strictEqual(inspect(Object.assign({},raw,{37:5})),null);
async function run(mode) {
    const data=Object.assign({},raw),writes=[];
    let active=true,reads=0,late=false,failed=false;
    const history={last:mode==='retry'?{from:4,to:1}:null,previous:B.History.prototype.previous,
        save(p){if(mode==='disk')throw Error('io');this.last=p;}};
    const audio=new Audio({async call(proxy,key,args){
        assert.strictEqual(args.sinkID,1);
        if(key==='getListMainSinkSoundProperties'){
            reads++;
            if(mode==='concurrent'&&reads===2)data[37]=3;
            if(mode==='guard'&&reads===2)data[2]=3;
            if(mode==='focus'&&reads===2)active=false;
            if(mode==='absent')delete data[15];
            if(mode==='noise')data[44]++;
            const items=list(data);
            if(mode==='duplicate')items.push({type:37,value:0});
            if(mode==='invalid')return {amError:7};
            if(mode==='third'&&reads===4)data[37]=items.find(p=>p.type===37).value=4;
            if(mode==='blink'&&reads===4)data[37]=items.find(p=>p.type===37).value=1;
            return {amError:0,listSoundProperties:items};
        }
        assert.strictEqual(key,'setMainSinkSoundProperty');
        const p=args.soundProperty;assert.strictEqual(p.type,37);
        writes.push(p.value);
        if(mode==='reject'||mode==='retry')return {amError:7};
        if(mode==='late'){late=true;throw Error('timeout');}
        if(mode==='ignored')return {amError:0};
        data[37]=p.value;
        if(mode==='postfocus')active=false;
        if(mode==='coupled')data[15]=p.value===0?1:0;
        if(mode==='after'&&writes.length===1)throw Error('timeout');
        return {amError:0};
    }},{warn(){}});
    audio.command={};
    try { await B.change(audio,history,base,mode==='range'?5:0,()=>active); }
    catch(e){failed=e.message;}
    assert.strictEqual(audio.writing,false);
    if(mode==='noise'){
        assert.strictEqual(failed,false);assert.strictEqual(data[37],0);
    }else assert(failed,mode);
    if(['concurrent','guard','focus','absent','disk','duplicate','invalid','range'].includes(mode)){
        assert.deepStrictEqual(writes,[]);assert.strictEqual(history.last,null);
    }else if(mode==='retry'){
        assert.strictEqual(history.previous(1),4);assert.strictEqual(history.previous(0),1);
        assert.strictEqual(history.previous(3),null);assert.strictEqual(failed,'unconfirmed');
    }else if(mode==='coupled'||mode==='after'){
        assert.deepStrictEqual(writes,[0,1]);assert.strictEqual(failed,'original');
        assert.deepStrictEqual(data,raw);
    }else{
        assert.deepStrictEqual(writes,[0]);assert.deepStrictEqual(history.last,{from:1,to:0});
        if(mode!=='noise')assert.strictEqual(failed,'unconfirmed');
        if(late){data[37]=0;assert.strictEqual(B.History.prototype.previous.call(history,0),1);}
        if(mode==='third')assert.strictEqual(data[37],4);
    }
}
(async()=>{
    const modes=['noise','concurrent','guard','focus','absent','disk','duplicate','invalid','range',
        'coupled','after','postfocus','reject','retry','late','ignored','blink','third'];
    for(const mode of modes)await run(mode);
    console.log('BMW profile readback and recovery · '+modes.length+' simulated paths passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
