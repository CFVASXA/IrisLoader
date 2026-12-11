"use strict";
const mounted = new WeakMap();

/** A view snapshot is committed only if its asynchronous request is still current. */
class ComponentSettings {
    constructor(view, bridge, {document=view.ownerDocument || globalThis.document,alert=message=>globalThis.alert(message)}={}) {
        this.view=view;this.bridge=bridge;this.document=document;this.alert=alert;
        this.list=view.querySelector(".iris-component-list");this.recoveries=view.querySelector(".iris-recovery-list");
        this.hotReload=view.querySelector(".iris-hot-reload");this.refresh=view.querySelector(".iris-refresh");
        this.sequence=0;this.closed=false;this.busy=new Set();this.listeners=[];this.hotReloadEnabled=false;
    }
    static mount(view,bridge,options) {
        mounted.get(view)?.dispose();
        const panel=new ComponentSettings(view,bridge,options);mounted.set(view,panel);panel.mount();return panel;
    }
    mount() {
        if(!this.list || !this.bridge)return Promise.resolve(false);
        this.listen(this.hotReload,()=>this.action("hot-reload",()=>this.bridge.hotReload(!this.hotReloadEnabled),"自动热加载设置失败"));
        this.listen(this.refresh,()=>this.action("refresh",()=>this.bridge.refresh(),"刷新失败",result=>{
            if(result?.errors?.length)this.alert("部分刷新未完成："+result.errors.map(item=>item.error).join("; "));
        }));
        return this.render();
    }
    listen(button,handler) {
        if(!button)return;
        button.addEventListener("click",handler);this.listeners.push(()=>button.removeEventListener("click",handler));
    }
    node(tag,text) {const node=this.document.createElement(tag);if(text!==undefined)node.textContent=String(text);return node;}
    text(message,className) {
        const text=this.node("setting-text",message);
        if(className)text.className=className;
        return text;
    }
    button(label,key,operation,error,feedback,className) {
        const button=this.node("setting-button",label);
        if(className)button.className=className;
        button.setAttribute("data-type","secondary");
        button.addEventListener("click",()=>this.action(key,operation,error,feedback));return button;
    }
    async action(key,operation,errorLabel,feedback) {
        if(this.closed || this.busy.has(key))return;
        this.busy.add(key);this.sequence++;
        try{
            const result=await operation();
            if(this.closed)return;
            if(feedback)feedback(result);
            await this.render();
        }catch(error){if(!this.closed)this.alert(errorLabel+"："+(error.message || error));}
        finally{this.busy.delete(key);}
    }
    pluginNode(plugin) {
        const item=this.node("setting-item");item.className="iris-plugin-card";
        const body=this.node("div");body.className="iris-plugin-body";
        const heading=this.node("div");heading.className="iris-plugin-heading";
        const name=this.text(plugin.name,"iris-plugin-name");
        const mainStatus=plugin.mainStatus || plugin.status || "unknown";
        const badge=this.node("span","主进程 · "+mainStatus);badge.className="iris-status-badge iris-status-"+mainStatus.replace(/[^a-z0-9-]/gi,"-");
        heading.append(name,badge);
        const versions=this.node("div");versions.className="iris-plugin-meta";
        const runningVersion=plugin.runningVersion===undefined?plugin.version:plugin.runningVersion || "未运行";
        versions.append(this.text("ID · "+plugin.id,"iris-plugin-id"),this.text("已安装 "+plugin.version,"iris-meta-chip"),this.text("运行 "+runningVersion,"iris-meta-chip"));
        const components=this.node("div");components.className="iris-component-chips";
        for(const component of plugin.components || []){
            const status=component.status || "unknown";
            const label=component.id+" · "+(component.type || "service")+" · "+component.process+" · "+status;
            const chip=this.node("span",label);chip.className="iris-component-chip iris-component-"+status.replace(/[^a-z0-9-]/gi,"-");
            if(component.formats?.length)chip.title="文件格式："+component.formats.join(", ");
            components.append(chip);
        }
        if(!(plugin.components || []).length)components.append(this.text("暂无组件信息","iris-muted"));
        body.append(heading,versions,components);
        if(plugin.error){const error=this.text(plugin.error,"iris-plugin-error");error.title=plugin.error;body.append(error);}
        const actions=this.node("div");actions.className="iris-plugin-actions";
        const key="plugin:"+plugin.id;
        const enable=this.button(plugin.disabled?"启用":"停用",key,()=>this.bridge.setEnabled("component",plugin.id,!!plugin.disabled),"组件启停失败",null,"iris-action-primary");
        const reload=this.button("重载",key,()=>this.bridge.reloadComponent(plugin.id),"组件重载失败",result=>{
            if(!result.ok)this.alert(result.restartRequired?"此插件需要重启宿主才能重新加载":"插件未重新加载："+(result.plugin?.error || result.plugin?.status || result.error || "未知错误"));
        });
        const uninstall=this.button("卸载并保留数据",key,()=>this.bridge.uninstallComponent(plugin.id),"组件卸载失败",result=>{
            if(!result.ok)this.alert(result.error || "卸载未完成");
            else this.alert("插件已移入回收目录，数据已保留。\n"+result.recoveryPath+(result.warning?"\n"+result.warning:""));
        });
        actions.append(enable,reload,uninstall);item.append(body,actions);return item;
    }
    recoveryNode(record) {
        const item=this.node("setting-item");item.className="iris-recovery-card";
        const details=this.node("div");details.className="iris-recovery-details";
        details.append(this.text(record.name,"iris-plugin-name"),this.text("版本 "+record.version+" · 已卸载，数据保留","iris-muted"),this.text("ID · "+record.id,"iris-plugin-id"));
        item.append(details,this.button("恢复为停用","recovery:"+record.recoveryId,()=>this.bridge.restoreComponent(record.recoveryId),"组件恢复失败",result=>{
            if(result.ok===false)this.alert(result.error || "恢复未完成");else if(result.warning)this.alert(result.warning);
        }));
        return item;
    }
    async render() {
        if(this.closed || !this.list)return false;
        const request=++this.sequence;
        const infoRequest=Promise.resolve().then(()=>this.bridge.info());
        const recoveryRequest=this.recoveries ? Promise.resolve().then(()=>this.bridge.recoveries()).then(value=>({value}),error=>({error})) : Promise.resolve(null);
        try{
            const [info,recovered]=await Promise.all([infoRequest,recoveryRequest]);
            if(this.closed || request!==this.sequence)return false;
            const engine=info.engines?.component,plugins=Object.values(engine?.plugins || {});
            const nodes=plugins.map(plugin=>this.pluginNode(plugin));
            if(!nodes.length){
                const empty=this.node("div");empty.className="iris-empty-state";
                empty.append(this.text("还没有组件插件","iris-empty-title"),this.text("导入包含 iris.plugin.json 的组件包后，会显示运行状态、版本和各独立组件。","iris-empty-copy"));
                nodes.push(empty);
            }
            for(const issue of engine?.issues || []){const notice=this.text(issue.error,"iris-plugin-error");notice.title=issue.root || issue.error;nodes.push(notice);}
            const recoveryNodes=[];
            if(recovered?.error)recoveryNodes.push(this.text("恢复记录读取失败："+(recovered.error.message || recovered.error)));
            else if(recovered){
                for(const record of recovered.value.records || [])recoveryNodes.push(this.recoveryNode(record));
                if(!recoveryNodes.length){
                    const empty=this.node("div");empty.className="iris-empty-state iris-empty-compact";
                    empty.append(this.text("暂无可恢复插件","iris-empty-title"),this.text("卸载的组件会保留在这里，可随时恢复为停用状态。","iris-empty-copy"));
                    recoveryNodes.push(empty);
                }
                for(const issue of recovered.value.issues || [])recoveryNodes.push(this.text("回收记录无效："+issue.error));
            }
            this.list.replaceChildren(...nodes);this.recoveries?.replaceChildren(...recoveryNodes);
            this.hotReloadEnabled=info.hotReload?.enabled===true;
            if(this.hotReload){this.hotReload.textContent=this.hotReloadEnabled?"关闭自动热加载":"开启自动热加载";this.hotReload.title=info.hotReload?.error || "仅监听 Component 新插件";}
            return true;
        }catch(error){
            if(!this.closed && request===this.sequence)this.list.replaceChildren(this.text("组件状态读取失败："+(error.message || error)));
            return false;
        }
    }
    dispose() {
        this.closed=true;this.sequence++;
        for(const remove of this.listeners.splice(0))remove();
        if(mounted.get(this.view)===this)mounted.delete(this.view);
    }
}
module.exports={ComponentSettings};
