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
const { AXES, DEFAULT_PROFILES, sanitizeProfile, migrateSettings, Pipeline, pickProfile } = require("./pose");
const DEFAULTS = {
  profiles: DEFAULT_PROFILES,
  centerKey: "F9",           // F12 Windows tarafından ayrılmıştır (RegisterHotKey alamaz)
  pauseKey: "Scrolllock",
  autoCenter: 1,             // 0 kapalı, 1 hafif, 2 orta, 3 güçlü
  pad: { center: null, pause: null },   // direksiyon/joystick tuşları {id, button}
  autoOpentrack: true,
};
const SETTINGS_FILE = () => path.join(app.getPath("userData"), "settings.json");
let settings = structuredClone(DEFAULTS);
function loadSettings() {
  try {
    const s = JSON.parse(fs.readFileSync(SETTINGS_FILE(), "utf8"));
    settings = migrateSettings({ ...structuredClone(DEFAULTS), ...s, pad: { ...DEFAULTS.pad, ...(s.pad || {}) } });
    if (settings.centerKey === "F12") settings.centerKey = "F9";      // eski sürümlerin çalışmayan varsayılanı
    if (settings.pauseKey === "Pause") settings.pauseKey = "Scrolllock";
  } catch {}
}
function saveSettings() {
  try { fs.writeFileSync(SETTINGS_FILE(), JSON.stringify(settings, null, 2)); } catch {}
}
const pipe = new Pipeline();
let activeProfile = "Varsayılan";
const profile = () => settings.profiles[activeProfile] || settings.profiles["Varsayılan"];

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
  const raw = {};
  for (const k of AXES) {
    const n = Number(d[k] ?? 0);
    if (!Number.isFinite(n)) return false;
    raw[k] = n;
  }
  const out = pipe.process(raw, profile(), settings.autoCenter);
  const b = Buffer.alloc(48);
  ["x", "y", "z", "yaw", "pitch", "roll"].forEach((k, i) => b.writeDoubleLE(out[k], i * 8));
  udp.send(b, OPENTRACK.port, OPENTRACK.host);
  state.pkts++; state.last = out; state.raw = raw;
  const c = state.clients.get(id); if (c) c.pkts++;
  pushPose();
  return true;
}

// 3B önizleme ve kalibrasyon için canlı poz (en fazla ~30/sn)
let lastPosePush = 0;
function pushPose() {
  const now = Date.now();
  if (now - lastPosePush < 33 || !win || win.isDestroyed()) return;
  lastPosePush = now;
  win.webContents.send("pose", { raw: state.raw, out: state.last, paused: pipe.paused });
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
    activeProfile, game: state.game || null, paused: pipe.paused,
  });
}

// ---------- ortalama / duraklatma ----------
function centerAll() {
  pipe.center();
  for (const ws of sockets) { try { ws.send('{"cmd":"center"}'); } catch {} }
  if (airSock) for (const p of airPeers.values()) { try { airSock.send('{"cmd":"center"}', p.port, p.address); } catch {} }
}
function togglePause() {
  pipe.paused = !pipe.paused;
  pushStatus();
}
function registerKeys() {
  globalShortcut.unregisterAll();
  for (const [key, fn] of [[settings.centerKey, centerAll], [settings.pauseKey, togglePause]]) {
    if (!key) continue;
    try {
      if (!globalShortcut.register(key, fn))
        state.errors.push(`${key} tuşu başka bir program tarafından kullanılıyor`);
    } catch (e) { state.errors.push("Kısayol hatası: " + e.message); }
  }
}

// ---------- oyuna göre otomatik profil ----------
function watchGames() {
  const check = () => execFile("tasklist", ["/NH", "/FO", "CSV"], { windowsHide: true, maxBuffer: 4 << 20 }, (err, out) => {
    if (err) return;
    const running = new Set(out.split(/\r?\n/).map(l => (l.match(/^"([^"]+)"/) || [])[1]).filter(Boolean));
    const name = pickProfile(settings.profiles, running);
    if (name !== activeProfile) {
      activeProfile = name;
      const p = settings.profiles[name];
      state.game = name === "Varsayılan" ? null : (p.exes.find(e => [...running].some(r => r.toLowerCase() === e.toLowerCase())) || null);
      pushStatus();
    }
  });
  check();
  setInterval(check, 4000);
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

const KEY_RE = /^((Ctrl|Shift|Alt)\+){0,3}[A-Za-z0-9]{1,12}$/;
ipcMain.on("set-settings", (_e, s) => {
  if (!s || typeof s !== "object") return;
  // tek profil güncelle / ekle: { profile: { name, data } }  —  sil: { deleteProfile: name }
  if (s.profile && typeof s.profile.name === "string") {
    const name = s.profile.name.trim().slice(0, 40);
    if (name) settings.profiles[name] = sanitizeProfile(s.profile.data);
  }
  if (typeof s.deleteProfile === "string" && s.deleteProfile !== "Varsayılan") {
    delete settings.profiles[s.deleteProfile];
    if (activeProfile === s.deleteProfile) activeProfile = "Varsayılan";
  }
  let keys = false;
  if (typeof s.centerKey === "string" && (s.centerKey === "" || KEY_RE.test(s.centerKey))) { settings.centerKey = s.centerKey; keys = true; }
  if (typeof s.pauseKey === "string" && (s.pauseKey === "" || KEY_RE.test(s.pauseKey))) { settings.pauseKey = s.pauseKey; keys = true; }
  if (keys) { state.errors = []; registerKeys(); }
  if (Number.isInteger(s.autoCenter) && s.autoCenter >= 0 && s.autoCenter <= 3) settings.autoCenter = s.autoCenter;
  if (s.pad && typeof s.pad === "object") for (const k of ["center", "pause"]) {
    if (!(k in s.pad)) continue;
    const v = s.pad[k];
    settings.pad[k] = v && typeof v.id === "string" && Number.isInteger(v.button) ? { id: v.id.slice(0, 200), button: v.button } : null;
  }
  if (typeof s.autoOpentrack === "boolean") {
    settings.autoOpentrack = s.autoOpentrack;
    s.autoOpentrack ? startOpentrack() : stopOpentrack();
  }
  saveSettings(); pushStatus();
});
ipcMain.on("center", centerAll);
ipcMain.on("toggle-pause", togglePause);
ipcMain.on("reset-settings", (_e, name) => {
  // tek profili fabrika ayarına döndür (hazır profilse kendi ayarına, değilse varsayılana)
  if (typeof name === "string" && settings.profiles[name]) {
    const exes = settings.profiles[name].exes;
    settings.profiles[name] = structuredClone(DEFAULT_PROFILES[name] || { ...DEFAULT_PROFILES["Varsayılan"], exes });
  }
  saveSettings(); pushStatus();
});
// ---------- güncelleme ----------
// Akış: yeni sürüm bulunur → kullanıcıya sorulur → kabul edince arka planda iner →
// program kapanınca sessizce kurulur (veya "Şimdi yeniden başlat" ile hemen).
let upd = { s: "idle" };   // son durum (pencere sonradan yüklenirse tekrar gönderilir)
function sendUpdate(s, extra = {}) {
  upd = { s, ...extra };
  if (win && !win.isDestroyed()) win.webContents.send("update", upd);
}
const plainNotes = n => String(Array.isArray(n) ? n.map(x => x.note).join("\n") : n || "")
  .replace(/<li[^>]*>/gi, "• ").replace(/<\/(p|li|h\d)>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/\**Full Changelog\**:?.*$/is, "").replace(/\n\s*\n+/g, "\n").trim().slice(0, 1200);

function setupUpdater() {
  // KT_TEST_UPDATE=1: geliştirirken paketlenmemiş uygulamada güncellemeyi denemek için
  const test = !app.isPackaged && process.env.KT_TEST_UPDATE === "1";
  if (!app.isPackaged && !test) return;
  if (test) autoUpdater.forceDevUpdateConfig = true;
  autoUpdater.autoDownload = false;          // önce kullanıcıya sor
  autoUpdater.autoInstallOnAppQuit = true;   // indirildiyse kapanışta sessizce kur
  let downloading = false;
  autoUpdater.on("update-available", i => {
    if (downloading || upd.s === "ready") return;
    sendUpdate("ask", { v: i.version, notes: plainNotes(i.releaseNotes) });
    if (win && !win.isDestroyed() && !win.isFocused()) win.flashFrame(true);   // görev çubuğunda yanıp sönsün
  });
  autoUpdater.on("download-progress", p => sendUpdate("progress", { v: upd.v, p: Math.round(p.percent) }));
  autoUpdater.on("update-downloaded", i => { downloading = false; sendUpdate("ready", { v: i.version }); });
  autoUpdater.on("error", e => {
    if (!downloading) return;                // arka plan kontrol hataları (internet yok vb.) kullanıcıyı rahatsız etmesin
    downloading = false;
    sendUpdate("error", { v: upd.v, m: String(e?.message || e).slice(0, 200) });
  });
  ipcMain.on("download-update", () => {
    if (downloading) return;
    downloading = true;
    sendUpdate("progress", { v: upd.v, p: 0 });
    autoUpdater.downloadUpdate().catch(() => {});
  });
  ipcMain.on("dismiss-update", () => sendUpdate("later", { v: upd.v }));
  ipcMain.on("install-update", () => setImmediate(() => autoUpdater.quitAndInstall(true, true)));
  ipcMain.on("check-update", () => autoUpdater.checkForUpdates().catch(() => {}));
  ipcMain.on("get-update", () => sendUpdate(upd.s, upd));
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
    // backgroundThrottling kapalı: oyun öndeyken de direksiyon/joystick tuşları okunabilsin
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, backgroundThrottling: false },
  });
  win.loadURL(`http://127.0.0.1:${HTTP_PORT}/app.html`);
  win.webContents.on("did-finish-load", () => { pushStatus(); if (upd.s !== "idle") sendUpdate(upd.s, upd); });
  win.on("focus", () => win.flashFrame(false));
  win.on("closed", () => { win = null; });
}

app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === "media" || perm === "wake-lock"));
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => perm === "media");
  loadSettings();
  await startServers();
  createWindow();
  registerKeys();
  watchGames();
  startOpentrack();
  setupUpdater();
});

app.on("window-all-closed", () => app.quit());
app.on("will-quit", () => { globalShortcut.unregisterAll(); stopOpentrack(); });
