"use strict";
const record=value=>value!==null && typeof value==="object" && !Array.isArray(value);
const states=new Set(["active","blocked","error","disposed"]);

/** Accepts current-generation, known renderer identities and keeps detached snapshots. */
class RendererStatusStore {
    constructor() { this.frames = new Map(); }
    update(frameId, report, generation, definitions) {
        if(typeof frameId!=="string" || !frameId || !Number.isSafeInteger(generation) || generation<0 ||
            !record(report) || report.generation!==generation || !record(report.plugins))return false;
        const plugins=Object.create(null);
        for(const [id,plugin] of Object.entries(report.plugins)){
            const definition=definitions.get(id);
            if(!definition || !record(plugin) || !Array.isArray(plugin.components))continue;
            const allowed=new Set(definition.components.filter(item=>item.process==="renderer").map(item=>item.id));
            const seen=new Set(),components=[];
            for(const component of plugin.components){
                if(!record(component) || typeof component.id!=="string" || !allowed.has(component.id) || seen.has(component.id))continue;
                if(component.process!==undefined && component.process!=="renderer")continue;
                seen.add(component.id);
                components.push({id:component.id,process:"renderer",status:states.has(component.status)?component.status:"unknown",
                    error:typeof component.error==="string" && component.error ? component.error.slice(0,500) : null});
            }
            plugins[id]={components};
        }
        this.frames.set(frameId,{frameId,generation,plugins});return true;
    }
    remove(frameId) { this.frames.delete(frameId); }
    components(pluginId, componentId, generation) {
        return [...this.frames.values()].filter(frame=>frame.generation===generation)
            .flatMap(frame=>(frame.plugins[pluginId]?.components || []).filter(component=>component.id===componentId)
                .map(component=>({...component,frameId:frame.frameId})));
    }
    snapshot(generation) {
        return [...this.frames.values()].filter(frame=>frame.generation===generation).map(frame=>({
            frameId:frame.frameId,generation:frame.generation,
            plugins:Object.fromEntries(Object.entries(frame.plugins).map(([id,plugin])=>[id,{components:plugin.components.map(component=>({...component}))}]))
        }));
    }
}
module.exports = { RendererStatusStore };
