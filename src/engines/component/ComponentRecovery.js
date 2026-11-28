"use strict";
const fs=require("node:fs"),path=require("node:path");
const safe=require("../../paths-safe.js");
const {ComponentManifest}=require("./ComponentManifest.js");
const {ComponentGraph}=require("./ComponentGraph.js");
const {PluginRouter}=require("../../kernel/PluginRouter.js");

/** Restores identified recycled directories without executing them or overwriting paths. */
class ComponentRecovery {
    constructor(removal){this.removal=removal;}
    inspect(recoveryId){
        if(typeof recoveryId!=="string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(recoveryId))throw new Error("无效的组件回收记录 ID");
        const trash=this.removal.trash,directory=path.join(trash,recoveryId),source=path.join(directory,"plugin"),file=path.join(directory,"receipt.json");
        safe.assertAllowed(directory,[this.removal.root]);
        for(const item of [trash,directory,source]){
            const stat=fs.lstatSync(item);
            if(stat.isSymbolicLink() || !stat.isDirectory())throw new Error("恢复目录不能为联接或普通文件");
        }
        const stat=fs.lstatSync(file);if(stat.isSymbolicLink() || !stat.isFile())throw new Error("恢复收据必须为普通文件");
        const receipt=JSON.parse(fs.readFileSync(file,"utf8").replace(/^\uFEFF/,""));
        if(receipt.engine!=="component" || !ComponentManifest.isId(receipt.id) || !["removed","prepared"].includes(receipt.status) || receipt.dataPreserved!==true)throw new Error("组件恢复收据无效或已处理");
        if(typeof receipt.recoveryRoot!=="string" || !path.isAbsolute(receipt.recoveryRoot) || path.relative(source,path.resolve(receipt.recoveryRoot))!=="")throw new Error("收据回收路径不匹配");
        const target=this.removal.location(receipt.originalRoot);
        if(PluginRouter.classify(source)!=="component")throw new Error("回收副本清单类型冲突");
        const plugin=ComponentManifest.read(source);if(plugin.id!==receipt.id)throw new Error("回收副本 ID 与收据不匹配");
        const issues=ComponentGraph.validate(plugin.components);if(issues.length)throw new Error("回收副本依赖无效: "+issues.map(i=>i.error).join("; "));
        return {recoveryId,source,target,file,receipt,plugin};
    }
    available(){
        const records=[],issues=[];let entries;
        try{
            if(fs.lstatSync(this.removal.trash).isSymbolicLink())throw new Error("恢复回收根目录不能为联接");
            entries=fs.readdirSync(this.removal.trash,{withFileTypes:true});
        }
        catch(error){if(error.code==="ENOENT")return {records,issues};throw error;}
        for(const entry of entries){
            if(!entry.isDirectory())continue;
            try{
                const record=this.inspect(entry.name);
                records.push({recoveryId:record.recoveryId,id:record.plugin.id,name:record.plugin.name,version:record.plugin.version,originalRoot:record.target,createdAt:record.receipt.createdAt});
            }catch(error){
                // A completed restore leaves its receipt but no plugin copy.
                const source=path.join(this.removal.trash,entry.name,"plugin");
                if(fs.existsSync(source))issues.push({recoveryId:entry.name,error:error.message});
            }
        }
        return {records,issues};
    }
    restore(recoveryId,beforeMove){
        const record=this.inspect(recoveryId);
        try{fs.lstatSync(record.target);throw new Error("原组件目录已被占用，未覆盖");}
        catch(error){if(error.code!=="ENOENT")throw error;}
        this.removal.assertUnique(record.plugin.id,record.target);
        beforeMove(record.plugin.id);
        fs.mkdirSync(path.dirname(record.target),{recursive:true});
        this.removal.location(record.target);
        // Recheck after configuration and parent-directory writes.
        try{fs.lstatSync(record.target);throw new Error("恢复目标在操作期间出现，未覆盖");}
        catch(error){if(error.code!=="ENOENT")throw error;}
        fs.renameSync(record.source,record.target);
        let warning;
        const receipt={...record.receipt,status:"restored",restoredAt:new Date().toISOString()};
        try{fs.writeFileSync(record.file,JSON.stringify(receipt,null,2),"utf8");}catch(error){warning="恢复成功，收据更新失败: "+error.message;}
        return {ok:true,engine:"component",id:record.plugin.id,recoveryId,root:record.target,disabled:true,dataPreserved:true,...(warning?{warning}:{})};
    }
}
module.exports={ComponentRecovery};
