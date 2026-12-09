// Kafa Takip - ana süreç
// iPhone/PC kamerasından gelen kafa açılarını opentrack'e (UDP 4242) iletir.
const { app, BrowserWindow, ipcMain, shell, session } = require("electron");
const { autoUpdater } = require("electron-updater");
const path = require("path");
const fs = require("fs");
const os = require("os");
const http = require("http");
const https = require("https");
const dgram = require("dgram");
const { WebSocketServer } = require("ws");
const QRCode = require("qrcode");

const HTTPS_PORT = 8443;   // iPhone buraya bağlanır
const HTTP_PORT = 8080;    // uygulamanın kendi penceresi (localhost)
const OPENTRACK = { host: "127.0.0.1", port: 4242 };

const WEB = path.join(__dirname, "web");
const MP = path.join(__dirname, "node_modules", "@mediapipe", "tasks-vision");

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

let win = null;
const udp = dgram.createSocket("udp4");
const state = { clients: new Map(), pkts: 0, rate: 0, last: null, errors: [] };

// ---------- ağ ----------
function localIPs() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== "IPv4" || a.internal || a.address.startsWith("169.254.")) continue;
      if (/vEthernet|VirtualBox|VMware|Hyper-V|WSL|Loopback/i.test(name)) continue;
      out.push(a.address);
    }
  }
  // ev ağları önce
  return out.sort((a, b) => (b.startsWith("192.168.") - a.startsWith("192.168.")));
}

function getCert(ips) {
  const file = path.join(app.getPath("userData"), "cert.json");
  try {
    const c = JSON.parse(fs.readFileSync(file, "utf8"));
    if (JSON.stringify(c.ips) === JSON.stringify(ips)) return c;
  } catch {}
  const selfsigned = require("selfsigned");
  const altNames = [{ type: 2, value: "localhost" }, { type: 7, ip: "127.0.0.1" }, ...ips.map(ip => ({ type: 7, ip }))];
  const p = selfsigned.generate([{ name: "commonName", value: "Kafa Takip" }], {
    days: 3650, keySize: 2048, algorithm: "sha256",
    extensions: [{ name: "subjectAltName", altNames }],
  });
  const c = { ips, key: p.private, cert: p.cert };
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(c)); } catch {}
  return c;
}

// ---------- statik dosyalar ----------
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript",
  ".wasm": "application/wasm", ".task": "application/octet-stream", ".css": "text/css", ".png": "image/png" };

function serve(req, res) {
  let url = decodeURIComponent((req.url || "/").split("?")[0]);
  let file;
  if (url === "/") file = path.join(WEB, "index.html");
  else if (url.startsWith("/mp/")) file = path.join(MP, url.slice(4));
  else file = path.join(WEB, url);
  const root = url.startsWith("/mp/") ? MP : WEB;
  if (!path.resolve(file).startsWith(path.resolve(root))) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end("bulunamadi"); }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(data);
  });
}

function attachWS(server, origin) {
  const wss = new WebSocketServer({ server, path: "/ws" });
  wss.on("connection", (ws, req) => {
    const id = `${origin}:${req.socket.remoteAddress}:${req.socket.remotePort}`;
    const ua = req.headers["user-agent"] || "";
    const label = origin === "pc" ? "Bu PC kamerası" : /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android telefon" : "Uzak cihaz";
    state.clients.set(id, { label, ip: req.socket.remoteAddress.replace("::ffff:", ""), pkts: 0 });
    pushStatus();
    ws.on("message", buf => {
      let d;
      try { d = JSON.parse(buf.toString()); } catch { return; }
      const b = Buffer.alloc(48);
      const v = [d.x, d.y, d.z, d.yaw, d.pitch, d.roll].map(Number);
      if (v.some(n => !Number.isFinite(n))) return;
      v.forEach((n, i) => b.writeDoubleLE(n, i * 8));
      udp.send(b, OPENTRACK.port, OPENTRACK.host);
      state.pkts++; state.last = d;
      const c = state.clients.get(id); if (c) c.pkts++;
    });
    ws.on("close", () => { state.clients.delete(id); pushStatus(); });
  });
}

async function startServers() {
  const ips = localIPs();
  const httpSrv = http.createServer(serve);
  httpSrv.on("error", e => state.errors.push(`Port ${HTTP_PORT} kullanılamadı: ${e.code}`));
  attachWS(httpSrv, "pc");
  await new Promise(r => httpSrv.listen(HTTP_PORT, "127.0.0.1", r));

  try {
    const c = getCert(ips);
    const httpsSrv = https.createServer({ key: c.key, cert: c.cert }, serve);
    httpsSrv.on("error", e => { state.errors.push(`Port ${HTTPS_PORT} kullanılamadı: ${e.code}`); pushStatus(); });
    attachWS(httpsSrv, "phone");
    httpsSrv.listen(HTTPS_PORT, "0.0.0.0");
  } catch (e) { state.errors.push("HTTPS başlatılamadı: " + e.message); }

  const urls = ips.map(ip => `https://${ip}:${HTTPS_PORT}`);
  const qrs = await Promise.all(urls.map(u => QRCode.toDataURL(u, { margin: 1, width: 220 })));
  state.phone = urls.map((u, i) => ({ url: u, qr: qrs[i] }));
}

// ---------- durum ----------
let lastPkts = 0;
setInterval(() => {
  state.rate = state.pkts - lastPkts; lastPkts = state.pkts;
  pushStatus();
}, 1000);

function pushStatus() {
  if (!win || win.isDestroyed()) return;
  win.webContents.send("status", {
    clients: [...state.clients.values()].map(({ label, ip }) => ({ label, ip })),
    rate: state.rate, last: state.last, phone: state.phone || [], errors: state.errors,
    version: app.getVersion(),
  });
}

// ---------- güncelleme ----------
function setupUpdater() {
  if (!app.isPackaged) return;
  const send = (s, extra = {}) => win && !win.isDestroyed() && win.webContents.send("update", { s, ...extra });
  autoUpdater.on("checking-for-update", () => send("checking"));
  autoUpdater.on("update-available", i => send("available", { v: i.version }));
  autoUpdater.on("update-not-available", () => send("none"));
  autoUpdater.on("download-progress", p => send("progress", { p: Math.round(p.percent) }));
  autoUpdater.on("update-downloaded", i => send("ready", { v: i.version }));
  autoUpdater.on("error", e => send("error", { m: String(e?.message || e).slice(0, 200) }));
  ipcMain.on("install-update", () => autoUpdater.quitAndInstall(false, true));
  ipcMain.on("check-update", () => autoUpdater.checkForUpdates().catch(() => {}));
  autoUpdater.checkForUpdates().catch(() => {});
  setInterval(() => autoUpdater.checkForUpdates().catch(() => {}), 6 * 60 * 60 * 1000);
}

ipcMain.on("open", (_e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); });

// ---------- pencere ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1000, height: 760, minWidth: 760, minHeight: 600,
    backgroundColor: "#0e1116", title: "Kafa Takip", autoHideMenuBar: true,
    icon: path.join(__dirname, "build", "icon.png"),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true },
  });
  win.loadURL(`http://127.0.0.1:${HTTP_PORT}/app.html`);
  win.webContents.on("did-finish-load", pushStatus);
  win.on("closed", () => { win = null; });
}

app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === "media" || perm === "wake-lock"));
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => perm === "media");
  await startServers();
  createWindow();
  setupUpdater();
});

app.on("window-all-closed", () => app.quit());
