"use strict";
module.exports = class ImportRecords {
    async start(context) {
        const defaults = await context.storage.get({ fileName: "records.csv" });
        const files = await context.files.list();
        const input = files.find(file => file.name === defaults.fileName);
        if (!input) {
            context.logger.info("导入器已就绪；把 records.csv 写入此组件的私有数据目录即可导入");
            return;
        }
        const rows = await context.files.read(defaults.fileName);
        await context.storage.set({ ...defaults, importedRows: rows.length, lastImportedAt: new Date().toISOString() });
        context.services.provide("imported-records", Object.freeze(rows));
        context.events.emit("records:imported", { count: rows.length, source: defaults.fileName });
        context.logger.info("已导入记录", rows.length);
    }
};
