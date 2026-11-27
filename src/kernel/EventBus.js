"use strict";

/** Every registration owns a distinct listener slot, even when callbacks are shared. */
class EventBus {
    constructor(onError=()=>{}) {this.handlers=new Map();this.onError=onError;}
    on(name,handler) {
        if(typeof name!=="string" || typeof handler!=="function")throw new TypeError("Invalid event subscription");
        if(!this.handlers.has(name))this.handlers.set(name,new Set());
        const listeners=this.handlers.get(name),subscription={handler};listeners.add(subscription);
        return ()=>{
            listeners.delete(subscription);
            if(!listeners.size && this.handlers.get(name)===listeners)this.handlers.delete(name);
        };
    }
    report(error) {
        try{Promise.resolve(this.onError(error)).catch(()=>{});}
        catch(_){} // Diagnostic failures must never become a new dispatch failure.
    }
    emit(name,...args) {
        for(const subscription of [...(this.handlers.get(name) || [])]) {
            const handler=subscription.handler;
            try{Promise.resolve(handler(...args)).catch(error=>this.report(error));}
            catch(error){this.report(error);}
        }
    }
}
module.exports={EventBus};
