'use strict';
const {Diag}=require('./kit/diag');
const {clock}=require('./steering');

// Keep the kit's sleep guard and transaction broker. Only retry failed
// initialization, never duplicate the existing availability subscription.
class Channel extends Diag {
    constructor(signals,log) {
        super(signals,log);
        this.source=signals;
        this.retryAt=0;
        this.failures=0;
    }
    retry() {
        if(!this.connecting && !this.bound) this.failures=this.retryAt=0;
    }
    async connect(now) {
        if(this.connecting || this.bound || this.failures>=4 || now<this.retryAt) return;
        this.connecting=true;
        const source=this.source;
        const adapter=Object.create(source);
        // Diag.init also installs two permanent power watchers on this
        // instance. Their callbacks stay valid after a TASU setup error.
        if(this.watching) adapter.watch=()=>Promise.resolve(null);
        this.watching=true;
        let valid=true;
        adapter.on=async(p,name,receive,log)=>{
            const ok=await source.on(p,name,v=>{if(valid) receive(v);},log);
            if(ok===false) throw Error('TASU subscribe');
        };
        adapter.onAvailable=async(p,fn)=>{
            const ok=await source.onAvailable(p,on=>{if(valid) fn(on);});
            if(ok===false) throw Error('TASU availability');
        };
        this.signals=adapter;
        this.error=null;
        try {
            await super.init();
            if(!this.error && this.p) {
                this.bound=true;
                return;
            }
            valid=false;
            this.available=false;
            // A failed attempt invalidates both callbacks above. Newer kits
            // cache the unfinished proxy and its response subscription.
            const old=this.p || this.connectingProxy;
            this.p=null;
            this.connectingProxy=null;
            this.responseSubscribed=false;
            this.failures++;
            this.retryAt=Date.now()+[1000,2000,4000,0][this.failures-1];
            if(old && old.shutdown) {
                try { await old.shutdown(); } catch(e) { this.log.warn('TASU shutdown'); }
            }
        } finally {
            this.connecting=false;
        }
    }
    // Called after the shared queue grants the transaction. This separates
    // wait time from the remainder (native dispatch and response included).
    send(target,sid,data,opts) {
        if(opts && opts.timing) opts.timing.granted=clock();
        return super.send(target,sid,data,opts);
    }
}
module.exports=Channel;
