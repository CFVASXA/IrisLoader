"use strict";
const { formatStatus } = require("../tools/format.cjs");
module.exports = class Status {
    start(context) {
        const greeting = context.services.use("greeting");
        context.logger.info(formatStatus(greeting.text));
        context.events.on("app:ready", () => context.logger.info("宿主已就绪"));
    }
};
