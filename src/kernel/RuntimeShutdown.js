"use strict";

/** Stops new work synchronously and schedules exactly one asynchronous cleanup. */
class RuntimeShutdown {
    constructor(app,shutdown,onError=()=>{},onClosing=()=>{}) {
        this.app=app;this.shutdown=shutdown;this.onError=onError;
        this.finished=false;this.job=null;
        this.listener=event=>{
            if(this.finished)return;
            event?.preventDefault?.();
            if(this.job)return;
            // Assign before invoking user hooks so a reentrant quit sees the active job.
            this.job=Promise.resolve().then(()=>this.shutdown()).catch(error=>this.report(error)).then(()=>{
                this.finished=true;
                try{this.app.quit();}catch(error){this.report(error);}
            });
            try{Promise.resolve(onClosing()).catch(error=>this.report(error));}
            catch(error){this.report(error);}
        };
        app.on("before-quit",this.listener);
    }
    report(error){try{Promise.resolve(this.onError(error)).catch(()=>{});}catch(_){} }
    dispose(){this.app.removeListener("before-quit",this.listener);}
}
module.exports={RuntimeShutdown};
