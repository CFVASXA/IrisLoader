"use strict";
module.exports = class Preferences {
    async start(context) {
        const state = await context.storage.get();
        context.services.provide("greeting", Object.freeze({ text: state.greeting }));
        context.logger.info("数据组件已就绪");
    }
};
