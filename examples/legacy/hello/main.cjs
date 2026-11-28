"use strict";
module.exports = {
    onReady() { console.log("Legacy 插件：onReady 仍沿用原接口"); },
    onBrowserWindowCreated(window) { console.log("Legacy 窗口钩子", window.webContents?.id); }
};
