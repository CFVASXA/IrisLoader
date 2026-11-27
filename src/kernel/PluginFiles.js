"use strict";
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");

/** Shared content policy for watcher snapshots and component reload decisions. */
class PluginFiles {
    static ignored(name) { return name.startsWith(".") || ["logs","data"].includes(name) || /(?:\.tmp|~)$/.test(name); }
    static frame(hash,type,name,size) { hash.update(JSON.stringify([type,name,size])+"\n"); }
    static digest(root,metadata=null) {
        const hash=crypto.createHash("sha256");
        PluginFiles.frame(hash,"metadata",JSON.stringify(metadata),0);
        PluginFiles.update(root,hash);
        return hash.digest("hex");
    }
    static update(root,hash) {
        const directory=path.resolve(root);
        const stat=fs.lstatSync(directory);
        if(!stat.isDirectory() || stat.isSymbolicLink())throw new Error("插件指纹根必须为实际目录: "+directory);
        const buffer=Buffer.allocUnsafe(64*1024);
        const visit=current=>{
            const entries=fs.readdirSync(current,{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
            for(const entry of entries){
                if(PluginFiles.ignored(entry.name) || entry.isSymbolicLink())continue;
                const file=path.join(current,entry.name),relative=path.relative(directory,file).split(path.sep).join("/");
                if(entry.isDirectory()) {PluginFiles.frame(hash,"directory",relative,0);visit(file);}
                else if(entry.isFile()) {
                    const fd=fs.openSync(file,"r");
                    try{
                        const before=fs.fstatSync(fd);PluginFiles.frame(hash,"file",relative,before.size);
                        let bytes=0,count;
                        while((count=fs.readSync(fd,buffer,0,buffer.length,null))>0){hash.update(buffer.subarray(0,count));bytes+=count;}
                        const after=fs.fstatSync(fd);
                        if(bytes!==before.size || after.size!==before.size || after.mtimeMs!==before.mtimeMs || after.ctimeMs!==before.ctimeMs){
                            const error=new Error("插件文件仍在写入，请稍后重试: "+file);error.code="EBUSY";throw error;
                        }
                    }finally{fs.closeSync(fd);}
                }
            }
        };
        visit(directory);
    }
}
module.exports={PluginFiles};
