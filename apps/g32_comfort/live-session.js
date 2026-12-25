'use strict';
const parking=require('./parking');
const commands=require('./climate-control');
const {catalog}=require('./capabilities');
const {inspect}=require('./command-schema');

// Session local to the current live control page. Discard all selections on exit.
function create(signals,monitor,active,changed,onLog,load=catalog){
    let job=null, cached=null;
    const ctl=commands.create(signals,monitor,i=>!!job&&active(job.page)&&
        (i>=6?(job.page===0||job.page===4):(i%3===2?2:0)===job.page),undefined,onLog,changed);
    function close(){
        job=null;
        ctl.arm(null);
    }
    function open(page){
        if(job||!active(page))return;
        const snap=monitor.snapshot();
        if(snap.checking)return;
        const j=job={page,at:parking.time(),message:'Сверяем каталог BMW',programs:[null,null]};
        // Only the inspected schema survives tab changes. arm() resets rights
        // and results, each dispatch still checks the current proxy and data.
        if(cached&&cached.epoch===snap.epoch){
            j.message='';j.profile=cached.profile;ctl.arm(j.profile);
            changed();return;
        }
        cached=null;
        load((state,data)=>{
            if(job!==j||!active(page)||j.expired||parking.time()-j.at>8000)return;
            j.message=state==='ok'?'':'Не прочитан каталог MGU';
            if(state==='ok'){
                j.profile=data;ctl.arm(data);
                if(Number.isInteger(snap.epoch)&&snap.epoch===monitor.snapshot().epoch)
                    cached={epoch:snap.epoch,profile:data};
            }
            changed();
        },()=>job===j&&!j.expired,undefined,inspect);
    }
    function program(s,snap){
        const i=s*3+2, d=snap.rows[i].data;
        const shape=job&&job.profile&&job.profile[i];
        if(!shape)return null;
        const n=job.programs[s]||(!snap.rows[i].stale&&d&&d.program);
        return shape.programs.includes(n)?n:null;
    }
    function select(s,n){
        const i=s*3+2,snap=monitor.snapshot();
        if(!job||job.page!==2||!ctl.view(snap).allowed.includes(i))return;
        if(job.profile[i].programs.includes(n))job.programs[s]=n;
    }
    function request(i,n){
        if(!job||!job.profile)return;
        let choice;
        if(i===2||i===5){
            const snap=monitor.snapshot(),side=i===2?0:1,d=snap.rows[i].data;
            choice=!n&&d&&job.profile[i]&&job.profile[i].programs.includes(d.program)?d.program:program(side,snap);
            if(!choice)return;
        }
        ctl.request(i,n,choice);
    }
    function view(snap){
        if(!job)return {enabled:false,allowed:[],hints:[],programs:[],options:[]};
        const v=ctl.view(snap);
        if(!job.profile&&parking.time()-job.at>8000&&job.message==='Сверяем каталог BMW'){
            job.expired=true;job.message='Каталог не ответил';
        }
        const why=job.message;
        if(job.page===4)return Object.assign(v,{enabled:true,hints:[6,7].map(i=>why||v.reasons[i]||'')});
        return Object.assign(v,{enabled:true,programs:[0,1].map(s=>program(s,snap)),
            options:[2,5].map(i=>job.profile&&job.profile[i]?job.profile[i].programs:[]),
            hints:[0,1].map(s=>{
                const i=s*3+(job.page===2?2:0);
                return why||v.reasons[i]||(job.page!==2&&v.reasons[i+1])||
                    (job.page===2&&!program(s,snap)?'Выберите программу':'');
            })});
    }
    return {open,close,select,request,view,isOpen:()=>!!job};
}
module.exports={create};
