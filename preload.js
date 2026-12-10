const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("kt", {
  onStatus: cb => ipcRenderer.on("status", (_e, d) => cb(d)),
  onUpdate: cb => ipcRenderer.on("update", (_e, d) => cb(d)),
  installUpdate: () => ipcRenderer.send("install-update"),
  downloadUpdate: () => ipcRenderer.send("download-update"),
  dismissUpdate: () => ipcRenderer.send("dismiss-update"),
  checkUpdate: () => ipcRenderer.send("check-update"),
  open: url => ipcRenderer.send("open", url),
  setSettings: s => ipcRenderer.send("set-settings", s),
  onPose: cb => ipcRenderer.on("pose", (_e, d) => cb(d)),
  resetSettings: name => ipcRenderer.send("reset-settings", name),
  center: () => ipcRenderer.send("center"),
  togglePause: () => ipcRenderer.send("toggle-pause"),
});
