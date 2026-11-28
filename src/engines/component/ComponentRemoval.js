"use strict";
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const safe=require("../../paths-safe.js");
const {ComponentManifest}=require("./ComponentManifest.js");
const {PluginRouter}=require("../../kernel/PluginRouter.js");

/** Removes only an identified component directory by moving it into a recoverable area. */
class ComponentRemoval {
    constructor(pluginsRoot) {this.root=path.resolve(pluginsRoot);this.trash=path.join(this.root,".iris-trash");}
    location(root) {
        if(typeof root!=="string" || !path.isAbsolute(root))throw new Error("组件目标必须为绝对目录");
        const target=path.resolve(root),relative=path.relative(this.root,target),parts=relative.split(path.sep);
        const direct=parts.length===1 && !parts[0].startsWith(".");
        const managed=parts.length===2 && parts[0]===".iris-components" && !parts[1].startsWith(".");
        if(!relative || path.isAbsolute(relative) || relative.startsWith("..") || (!direct && !managed))throw new Error("组件卸载目标不是宿主管理的插件目录");
        safe.assertAllowed(target,[this.root]);
        const parent=path.dirname(target);
        if(managed && fs.existsSync(parent) && fs.lstatSync(parent).isSymbolicLink())throw new Error("组件卸载拒绝目录联接");
        return target;
    }
    inspect(plugin) {
        if(!plugin || !ComponentManifest.isId(plugin.id))throw new Error("无效的组件卸载 ID");
        const target=this.location(plugin.root);
        if(fs.lstatSync(target).isSymbolicLink() || !fs.lstatSync(target).isDirectory())throw new Error("组件卸载拒绝目录联接");
        if(PluginRouter.classify(target)!=="component")throw new Error("卸载目录已不属于组件体系");
        const manifest=JSON.parse(fs.readFileSync(path.join(target,"iris.plugin.json"),"utf8").replace(/^\uFEFF/,""));
        if(manifest.id!==plugin.id)throw new Error("组件卸载目录的 ID 已变化");
        this.assertUnique(plugin.id,target);
        return {id:plugin.id,root:target};
    }
    assertUnique(id,target) {
        // Include packages whose entry files are currently invalid.
        for(const base of [this.root,path.join(this.root,".iris-components")]) {
            let entries;try{entries=fs.readdirSync(base,{withFileTypes:true});}catch(error){if(error.code==="ENOENT")continue;throw error;}
            for(const entry of entries) {
                if(!entry.isDirectory() || entry.name.startsWith("."))continue;
                const candidate=path.join(base,entry.name);if(path.relative(candidate,target)==="")continue;
                let raw;
                try{raw=JSON.parse(fs.readFileSync(path.join(candidate,"iris.plugin.json"),"utf8").replace(/^\uFEFF/,""));}
                catch(error){if(error.code==="ENOENT" || error instanceof SyntaxError)continue;throw error;}
                if(raw?.id===id)throw new Error("多个目录具有相同组件 ID，未卸载");
            }
        }
    }
    remove(plugin) {
        const target=this.inspect(plugin);
        safe.assertAllowed(this.trash,[this.root]);
        if(fs.existsSync(this.trash) && fs.lstatSync(this.trash).isSymbolicLink())throw new Error("组件回收目录不能为联接");
        fs.mkdirSync(this.trash,{recursive:true});
        const recovery=path.join(this.trash,crypto.randomUUID());fs.mkdirSync(recovery);
        const destination=path.join(recovery,"plugin"),receiptFile=path.join(recovery,"receipt.json");
        safe.assertAllowed(destination,[this.trash]);
        const receipt={engine:"component",id:target.id,originalRoot:target.root,recoveryRoot:destination,dataPreserved:true,status:"prepared",createdAt:new Date().toISOString()};
        fs.writeFileSync(receiptFile,JSON.stringify(receipt,null,2),{encoding:"utf8",flag:"wx"});
        try {fs.renameSync(target.root,destination);}
        catch(error) {
            receipt.status="move-failed";receipt.error=error.message;
            try{fs.writeFileSync(receiptFile,JSON.stringify(receipt,null,2),"utf8");}catch(_){}
            throw error;
        }
        receipt.status="removed";let warning;
        try{fs.writeFileSync(receiptFile,JSON.stringify(receipt,null,2),"utf8");}catch(error){warning="目录已回收，收据状态更新失败: "+error.message;}
        return {ok:true,engine:"component",id:target.id,dataPreserved:true,recoveryId:path.basename(recovery),recoveryPath:destination,receipt:receiptFile,...(warning?{warning}:{})};
    }
}
module.exports={ComponentRemoval};
