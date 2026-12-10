// Пульт для macOS: окно с приложением, мини-виджет поверх окон,
// значок в строке меню, уведомления и автозапуск.
const { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, Notification, shell } = require("electron");
const path = require("path");
const fs = require("fs");

const URL = "https://effremvibe.github.io/tasks/";
const settingsFile = () => path.join(app.getPath("userData"), "settings.json");
let settings = { mini: false, onTop: true, full: { width: 1180, height: 860 }, miniBounds: null };
try { Object.assign(settings, JSON.parse(fs.readFileSync(settingsFile(), "utf8"))); } catch (e) {}
const saveSettings = () => { try { fs.writeFileSync(settingsFile(), JSON.stringify(settings)); } catch (e) {} };

let win = null, tray = null, quitting = false;
let status = { red: 0, items: [], next: "" };
let seen = new Set(), firstStatus = true;

if (!app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", () => showWin());

function createWindow() {
  win = new BrowserWindow({
    width: settings.full.width, height: settings.full.height, minWidth: 320, minHeight: 420,
    title: "Пульт", backgroundColor: "#101011", show: false,
    titleBarStyle: "hiddenInset", trafficLightPosition: { x: 14, y: 16 },
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true },
  });
  win.loadURL(URL);
  win.once("ready-to-show", () => { win.show(); if (settings.mini) applyMini(true, false); });
  // ссылки наружу — в браузер
  win.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith("https://")) shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e, url) => { if (!url.startsWith(URL)) { e.preventDefault(); if (url.startsWith("https://")) shell.openExternal(url); } });
  // нет сети при запуске — повторяем
  win.webContents.on("did-fail-load", () => setTimeout(() => win && win.loadURL(URL), 5000));
  win.on("close", (e) => { if (!quitting) { e.preventDefault(); win.hide(); } });
  win.on("resize", () => { if (!win.isVisible()) return; const b = win.getBounds(); if (settings.mini) settings.miniBounds = b; else settings.full = { width: b.width, height: b.height }; saveSettings(); });
}
function showWin() { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }

function applyMini(on, tellPage = true) {
  settings.mini = on; saveSettings();
  if (!win) return;
  if (on) {
    const b = settings.miniBounds;
    win.setBounds(b || { width: 360, height: 560 });
    if (!b) { const { screen } = require("electron"); const wa = screen.getPrimaryDisplay().workArea; win.setPosition(wa.x + wa.width - 376, wa.y + 16); }
    win.setAlwaysOnTop(settings.onTop, "floating");
    win.setVisibleOnAllWorkspaces(settings.onTop, { visibleOnFullScreen: true });
  } else {
    win.setAlwaysOnTop(false); win.setVisibleOnAllWorkspaces(false);
    win.setSize(settings.full.width, settings.full.height); win.center();
  }
  if (tellPage) win.webContents.send("pult:mini", on);
  updateTray();
}

function trayIcon() {
  // чёрный контур по прозрачному: macOS сам перекрасит под тему строки меню
  const img = nativeImage.createFromPath(path.join(__dirname, "trayTemplate.png"));
  img.setTemplateImage(true); return img;
}
function updateTray() {
  if (!tray) return;
  tray.setTitle(status.red ? " " + status.red : "");
  tray.setToolTip(status.next || "Пульт");
  const items = status.items.slice(0, 8).map((x) => ({ label: (x.s === 3 ? "● " : "○ ") + x.t.slice(0, 80), enabled: false }));
  tray.setContextMenu(Menu.buildFromTemplate([
    ...(items.length ? items : [{ label: "Ничего не горит", enabled: false }]),
    { type: "separator" },
    { label: "Открыть Пульт", click: () => showWin() },
    { label: "Мини-виджет", type: "checkbox", checked: settings.mini, click: (m) => { applyMini(m.checked); showWin(); } },
    { label: "Виджет поверх окон", type: "checkbox", checked: settings.onTop, click: (m) => { settings.onTop = m.checked; saveSettings(); if (settings.mini) applyMini(true, false); } },
    { label: "Запускать при входе", type: "checkbox", checked: app.getLoginItemSettings().openAtLogin, click: (m) => app.setLoginItemSettings({ openAtLogin: m.checked, openAsHidden: true }) },
    { type: "separator" },
    { label: "Обновить", click: () => win && win.webContents.reloadIgnoringCache() },
    { label: "Выйти", click: () => { quitting = true; app.quit(); } },
  ]));
}

// статус от страницы: число горящих и список
ipcMain.on("pult:status", (_e, s) => {
  if (!s || typeof s !== "object") return;
  status = { red: Number(s.red) || 0, items: Array.isArray(s.items) ? s.items.filter((x) => x && typeof x.t === "string").slice(0, 20) : [], next: String(s.next || "").slice(0, 100) };
  app.dock && app.dock.setBadge(status.red ? String(status.red) : "");
  updateTray();
  // уведомляем только о новых красных пунктах; при первом запуске — сводкой
  const reds = status.items.filter((x) => x.s === 3).map((x) => x.t);
  const fresh = reds.filter((t) => !seen.has(t));
  if (Notification.isSupported()) {
    if (firstStatus && reds.length) new Notification({ title: "Пульт: горит " + reds.length, body: reds.slice(0, 3).join("\n") }).show();
    else if (!firstStatus) fresh.slice(0, 3).forEach((t) => new Notification({ title: "Пульт: горит", body: t }).show());
  }
  seen = new Set(reds); firstStatus = false;
});
ipcMain.on("pult:mini", (_e, on) => applyMini(!!on, false));

app.whenReady().then(() => {
  app.setName("Пульт");
  createWindow();
  tray = new Tray(trayIcon());
  tray.on("click", () => tray.popUpContextMenu());
  updateTray();
  // раз в 30 минут перечитываем данные, чтобы радар и уведомления не засыпали
  setInterval(() => win && win.webContents.send("pult:tick"), 30 * 60 * 1000);
});
app.on("activate", () => showWin());
app.on("before-quit", () => { quitting = true; });
