const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("kt", {
  onStatus: cb => ipcRenderer.on("status", (_e, d) => cb(d)),
  onUpdate: cb => ipcRenderer.on("update", (_e, d) => cb(d)),
  installUpdate: () => ipcRenderer.send("install-update"),
  checkUpdate: () => ipcRenderer.send("check-update"),
  open: url => ipcRenderer.send("open", url),
});
