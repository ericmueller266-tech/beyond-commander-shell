'use strict';
// 右键菜单小窗口：只能收菜单内容、报告大小、回传选了哪一项
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('menuApi', {
  on: fn => ipcRenderer.on('menu', (_e, v) => fn(v)),
  size: (w, h) => ipcRenderer.send('menu:size', { w, h }),
  pick: id => ipcRenderer.send('menu:pick', id == null ? null : String(id)),
});
