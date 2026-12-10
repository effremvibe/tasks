const { contextBridge, ipcRenderer } = require("electron");

// Узкий мост: страница сообщает статус и режим, приложение — переключение режима и «тик».
contextBridge.exposeInMainWorld("pultNative", {
  platform: "mac",
  setStatus: (s) => ipcRenderer.send("pult:status", s),
  setMini: (on) => ipcRenderer.send("pult:mini", !!on),
  onMini: (cb) => ipcRenderer.on("pult:mini", (_e, on) => cb(!!on)),
  onTick: (cb) => ipcRenderer.on("pult:tick", () => cb()),
});
