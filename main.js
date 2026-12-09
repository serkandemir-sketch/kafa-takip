// Kafa Takip - ana süreç
// iPhone/PC kamerasından gelen kafa açılarını opentrack'e (UDP 4242) iletir.
const { app, BrowserWindow, ipcMain, shell, session, globalShortcut } = require("electron");
const { spawn, execFile } = require("child_process");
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
const state = { clients: new Map(), pkts: 0, rate: 0, last: null, errors: [], opentrack: "kapalı" };
const sockets = new Set();   // bağlı takip sayfaları (ortala komutu için)

// ---------- ayarlar ----------
const AXES = ["yaw", "pitch", "roll", "x", "y", "z"];
const DEFAULTS = {
  mult: { yaw: 3, pitch: 2.5, roll: 1, x: 1, y: 1, z: 1 },
  centerKey: "F12",
  autoOpentrack: true,
};
const SETTINGS_FILE = () => path.join(app.getPath("userData"), "settings.json");
let settings = structuredClone(DEFAULTS);
function loadSettings() {
  try {
    const s = JSON.parse(fs.readFileSync(SETTINGS_FILE(), "utf8"));
    settings = { ...DEFAULTS, ...s, mult: { ...DEFAULTS.mult, ...(s.mult || {}) } };
  } catch {}
}
function saveSettings() {
  try { fs.writeFileSync(SETTINGS_FILE(), JSON.stringify(settings, null, 2)); } catch {}
}
const LIMIT = { yaw: 180, pitch: 90, roll: 180, x: 75, y: 75, z: 75 };
const clamp = (v, m) => Math.max(-m, Math.min(m, v));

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
    sockets.add(ws);
    pushStatus();
    ws.on("message", buf => forwardPose(buf, id));
    ws.on("close", () => { sockets.delete(ws); state.clients.delete(id); pushStatus(); });
  });
}

// Gelen JSON pozu hassasiyetle çarpıp opentrack'e (6 double) gönderir.
function forwardPose(buf, id) {
  let d;
  try { d = JSON.parse(buf.toString()); } catch { return false; }
  const out = {};
  for (const k of AXES) {
    const n = Number(d[k] ?? 0);
    if (!Number.isFinite(n)) return false;
    out[k] = clamp(n * (settings.mult[k] ?? 1), LIMIT[k]);
  }
  const b = Buffer.alloc(48);
  ["x", "y", "z", "yaw", "pitch", "roll"].forEach((k, i) => b.writeDoubleLE(out[k], i * 8));
  udp.send(b, OPENTRACK.port, OPENTRACK.host);
  state.pkts++; state.last = out;
  const c = state.clients.get(id); if (c) c.pkts++;
  return true;
}

// ---------- AirPods (iPhone uygulaması, UDP) ----------
const AIRPODS_PORT = 4243;
const airPeers = new Map();   // "ip:port" -> { address, port, seen }
function startAirpodsServer() {
  const s = dgram.createSocket("udp4");
  s.on("error", e => { state.errors.push(`Port ${AIRPODS_PORT} (AirPods) kullanılamadı: ${e.code}`); pushStatus(); });
  s.on("message", (buf, r) => {
    const id = `airpods:${r.address}:${r.port}`;
    if (!airPeers.has(id)) {
      airPeers.set(id, { address: r.address, port: r.port, seen: Date.now() });
      state.clients.set(id, { label: "AirPods (iPhone)", ip: r.address, pkts: 0 });
      pushStatus();
    }
    airPeers.get(id).seen = Date.now();
    if (buf.toString().startsWith('{"hello"')) {          // bağlantı testi / canlı tutma
      s.send('{"ok":true}', r.port, r.address);
      return;
    }
    forwardPose(buf, id);
  });
  s.bind(AIRPODS_PORT, "0.0.0.0");
  setInterval(() => {   // 3 sn veri gelmeyen bağlantıları düşür
    for (const [id, p] of airPeers) if (Date.now() - p.seen > 3000) {
      airPeers.delete(id); state.clients.delete(id); pushStatus();
    }
  }, 1000);
  return s;
}
let airSock = null;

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

  airSock = startAirpodsServer();

  const urls = ips.map(ip => `https://${ip}:${HTTPS_PORT}`);
  const qrs = await Promise.all(urls.map(u => QRCode.toDataURL(u, { margin: 1, width: 220 })));
  state.phone = urls.map((u, i) => ({ url: u, qr: qrs[i] }));
  // iPhone kamerası bu QR'ı okuyunca AirPods uygulaması PC adresiyle açılır
  const aurls = ips.map(ip => `kafatakip://connect?host=${ip}&port=${AIRPODS_PORT}`);
  const aqrs = await Promise.all(aurls.map(u => QRCode.toDataURL(u, { margin: 1, width: 220 })));
  state.airpods = ips.map((ip, i) => ({ ip, port: AIRPODS_PORT, url: aurls[i], qr: aqrs[i] }));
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
    rate: state.rate, last: state.last, phone: state.phone || [], airpods: state.airpods || [], errors: state.errors,
    version: app.getVersion(), opentrack: state.opentrack, settings,
  });
}

// ---------- ortalama ----------
function centerAll() {
  for (const ws of sockets) { try { ws.send('{"cmd":"center"}'); } catch {} }
  if (airSock) for (const p of airPeers.values()) { try { airSock.send('{"cmd":"center"}', p.port, p.address); } catch {} }
}
function registerCenterKey() {
  globalShortcut.unregisterAll();
  if (!settings.centerKey) return;
  try {
    if (!globalShortcut.register(settings.centerKey, centerAll))
      state.errors.push(`${settings.centerKey} tuşu başka bir program tarafından kullanılıyor`);
  } catch (e) { state.errors.push("Kısayol hatası: " + e.message); }
}

// ---------- gömülü opentrack ----------
const OT_PROFILE = "KafaTakip.ini";
let otProc = null;

// Qt QSettings .ini kaçış kuralları (kontrol karakterleri \xNN, ardından gelen hex rakam da kaçırılır)
function qtEscape(str) {
  let out = "", escNext = false;
  for (const ch of str) {
    const c = ch.charCodeAt(0);
    if (c < 0x20 || (escNext && /[0-9a-fA-F]/.test(ch))) { out += "\\x" + c.toString(16); escNext = true; }
    else if (ch === "\\" || ch === '"') { out += "\\" + ch; escNext = false; }
    else { out += ch; escNext = false; }
  }
  return `"${out}"`;
}

// Dosya dosya kopyalar; hedefte aynı boyutta dosya varsa atlar (çalışan/kilitli dosyalar sorun çıkarmaz)
function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (e.name === ".version") continue;
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) { copyTree(s, d); continue; }
    try {
      const a = fs.statSync(s), b = fs.statSync(d, { throwIfNoEntry: false });
      if (b && b.size === a.size) continue;
      fs.copyFileSync(s, d);
    } catch (err) {
      if (!fs.existsSync(d)) throw err;   // eksik dosya kopyalanamadıysa gerçek hata
    }
  }
}

function prepareOpentrack() {
  const src = app.isPackaged ? path.join(process.resourcesPath, "opentrack") : path.join(__dirname, "vendor", "opentrack");
  const dst = path.join(app.getPath("userData"), "opentrack");
  const ver = f => { try { return fs.readFileSync(path.join(f, ".version"), "utf8"); } catch { return null; } };
  if (!ver(src)) return null;
  if (ver(dst) !== ver(src) || !fs.existsSync(path.join(dst, "opentrack.exe"))) {
    // ayar klasörünü (ini) koruyarak kopyala/güncelle; sürüm damgası en son yazılır
    fs.rmSync(path.join(dst, ".version"), { force: true });
    copyTree(src, dst);
    fs.copyFileSync(path.join(src, ".version"), path.join(dst, ".version"));
  }
  fs.writeFileSync(path.join(dst, "portable.txt"), "Kafa Takip tarafından yönetilir\n");
  const exeName = path.basename(process.execPath);
  fs.writeFileSync(path.join(dst, "globals.ini"),
    "[General]\n" +
    `settings-filename=${OT_PROFILE}\n` +
    "executable-detector-enabled=true\n" +
    `executable-list=${qtEscape(`\x1e${exeName}\x1f${OT_PROFILE}`)}\n`);
  const iniDir = path.join(dst, "ini");
  fs.mkdirSync(iniDir, { recursive: true });
  const prof = path.join(iniDir, OT_PROFILE);
  if (!fs.existsSync(prof)) {
    fs.writeFileSync(prof,
      "[modules]\ntracker-dll=udp\nfilter-dll=accela\nprotocol-dll=freetrack\n\n" +
      "[opentrack-ui]\napply-mapping-curves=false\nuse-system-tray=true\nstart-in-tray=true\ncenter-at-startup=false\n\n" +
      "[udp-tracker]\nport=4242\n\n" +
      "[proto-freetrack]\nused-interfaces=0\n");
  }
  return path.join(dst, "opentrack.exe");
}

function isProcessRunning(name) {
  return new Promise(res => execFile("tasklist", ["/FI", `IMAGENAME eq ${name}`, "/NH", "/FO", "CSV"],
    { windowsHide: true }, (err, out) => res(!err && out.toLowerCase().includes(name.toLowerCase()))));
}

async function startOpentrack() {
  if (otProc || !settings.autoOpentrack) return;
  try {
    const exe = prepareOpentrack();
    if (!exe) { state.opentrack = "paket yok"; return; }
    if (await isProcessRunning("opentrack.exe")) { state.opentrack = "zaten açık"; return; }
    otProc = spawn(exe, [], { cwd: path.dirname(exe), detached: false, stdio: "ignore", windowsHide: false });
    state.opentrack = "çalışıyor";
    otProc.on("exit", () => { otProc = null; state.opentrack = "kapalı"; pushStatus(); });
    otProc.on("error", e => { otProc = null; state.opentrack = "hata: " + e.message; pushStatus(); });
  } catch (e) {
    state.opentrack = "hata: " + e.message;
    try { fs.appendFileSync(path.join(app.getPath("userData"), "hata.log"), `${new Date().toISOString()} opentrack: ${e.stack}\n`); } catch {}
  }
  pushStatus();
}

function stopOpentrack() {
  if (!otProc) return;
  // alt süreçleriyle (sahte TrackIR.exe) birlikte kapat
  try { require("child_process").execFileSync("taskkill", ["/PID", String(otProc.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }); }
  catch { try { otProc.kill(); } catch {} }
  otProc = null;
}

ipcMain.on("set-settings", (_e, s) => {
  if (s.mult) for (const k of AXES) {
    const v = Number(s.mult[k]); if (Number.isFinite(v) && v >= 0 && v <= 10) settings.mult[k] = v;
  }
  if (typeof s.centerKey === "string") { settings.centerKey = s.centerKey; state.errors = []; registerCenterKey(); }
  if (typeof s.autoOpentrack === "boolean") {
    settings.autoOpentrack = s.autoOpentrack;
    s.autoOpentrack ? startOpentrack() : stopOpentrack();
  }
  saveSettings(); pushStatus();
});
ipcMain.on("center", centerAll);
ipcMain.on("reset-settings", () => { settings = structuredClone(DEFAULTS); saveSettings(); registerCenterKey(); pushStatus(); });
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
  loadSettings();
  await startServers();
  createWindow();
  registerCenterKey();
  startOpentrack();
  setupUpdater();
});

app.on("window-all-closed", () => app.quit());
app.on("will-quit", () => { globalShortcut.unregisterAll(); stopOpentrack(); });
