"use strict";
const fs=require("node:fs"),path=require("node:path");

/** Resolves explicit extensions and the closest Node package scope for JS entries. */
class ModuleFormat {
    static resolve(entry) {
        const extension=path.extname(entry);
        if(extension===".mjs")return "module";
        if(extension===".cjs")return "commonjs";
        let directory=path.dirname(entry);
        while(true){
            // Node package scopes stop before traversing a node_modules boundary.
            if(path.basename(directory)==="node_modules")return "commonjs";
            const file=path.join(directory,"package.json");
            let text;
            try{text=fs.readFileSync(file,"utf8");}
            catch(error){if(error.code!=="ENOENT")throw error;}
            if(text!==undefined){
                let metadata;
                try{metadata=JSON.parse(text.replace(/^\uFEFF/,""));}
                catch(cause){const error=new Error("无效的模块包定义: "+file+": "+cause.message);error.code="ERR_INVALID_PACKAGE_CONFIG";throw error;}
                return metadata?.type==="module" ? "module" : "commonjs";
            }
            const parent=path.dirname(directory);if(parent===directory)return "commonjs";
            directory=parent;
        }
    }
}
module.exports={ModuleFormat};
