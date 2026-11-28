"use strict";

/** Adapts both engines' existing reports to one explicit error/warning envelope. */
function collectRefreshIssues(engine, result) {
    const errors=[],warnings=[],seen=new Set();
    const append=(target,error,details={})=>{
        if(!error)return;
        const entry={engine,...details,error:String(error)},key=JSON.stringify(entry);
        if(!seen.has(key)){seen.add(key);target.push(entry);}
    };
    if(!result || typeof result!=="object")return {errors,warnings};
    append(errors,result.error);
    for(const item of Array.isArray(result.errors)?result.errors:[])append(errors,item.error,{...(item.slug?{id:item.slug}:{})});
    for(const item of Array.isArray(result.issues)?result.issues:[])append(errors,item.error,{...(item.root?{root:item.root}:{})});
    for(const [id,plugin] of Object.entries(result.plugins || {})) {
        if(plugin.status==="restart-required")append(warnings,plugin.error || "需要重启宿主",{id,restartRequired:true});
        else if(["error","degraded","update-error"].includes(plugin.status)) {
            const message=plugin.error || (plugin.components || []).filter(component=>["error","blocked"].includes(component.status)).map(component=>component.id+": "+component.error).join("; ") || "插件更新未成功";
            append(errors,message,{id});
        }
    }
    for(const id of Array.isArray(result.restartRequired)?result.restartRequired:[])append(warnings,"需要重启宿主",{id,restartRequired:true});
    return {errors,warnings};
}
module.exports={collectRefreshIssues};
