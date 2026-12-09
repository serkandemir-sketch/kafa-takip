// opentrack'in taşınabilir sürümünü indirir, doğrular ve sadece gereken
// parçaları vendor/opentrack klasörüne koyar. Derlemeden önce çalışır.
// opentrack: https://github.com/opentrack/opentrack (ISC lisansı)
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const { path7za } = require("7zip-bin");

const VERSION = "opentrack-2026.1.0";
const FILE = `${VERSION}-win32-portable.7z`;
const URL = `https://github.com/opentrack/opentrack/releases/download/${VERSION}/${FILE}`;
const SHA256 = "92ed738f863d5a46c0a4518bc81ceb71c778804cb66b2108eee34c9962d71813";

const ROOT = path.join(__dirname, "..");
const CACHE = path.join(ROOT, ".cache");
const OUT = path.join(ROOT, "vendor", "opentrack");

// modules/ içinden alınacaklar: UDP girişi, freetrack/TrackIR çıkışı, filtre, fare çıkışı
const KEEP_MODULES = [
  "opentrack-tracker-udp.dll",
  "opentrack-proto-freetrack.dll",
  "opentrack-proto-win32-mouse.dll",
  "opentrack-filter-accela.dll",
  "opentrack-filter-ewma.dll",
  "NPClient.dll", "NPClient64.dll",
  "freetrackclient.dll", "freetrackclient64.dll",
  "TrackIR.exe",
];
const KEEP_DOCS = ["README.md", path.join("contrib", "npclient", "README-CREDIT.txt")];

function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

async function main() {
  const stamp = path.join(OUT, ".version");
  if (fs.existsSync(stamp) && fs.readFileSync(stamp, "utf8") === VERSION) {
    console.log(`opentrack zaten hazır (${VERSION})`);
    return;
  }

  fs.mkdirSync(CACHE, { recursive: true });
  const archive = path.join(CACHE, FILE);
  if (!fs.existsSync(archive) || sha256(archive) !== SHA256) {
    console.log("indiriliyor:", URL);
    const res = await fetch(URL);
    if (!res.ok) throw new Error(`indirme hatası ${res.status}`);
    fs.writeFileSync(archive, Buffer.from(await res.arrayBuffer()));
  }
  const got = sha256(archive);
  if (got !== SHA256) throw new Error(`SHA256 uyuşmuyor: ${got}`);

  const tmp = path.join(CACHE, "extract");
  fs.rmSync(tmp, { recursive: true, force: true });
  execFileSync(path7za, ["x", "-y", `-o${tmp}`, archive], { stdio: "ignore" });
  const src = path.join(tmp, "install");

  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, "modules"), { recursive: true });

  // kök: tüm dosyalar (Qt, çekirdek opentrack DLL'leri, MSVC çalışma zamanı) + platforms + i18n
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (e.isFile()) fs.copyFileSync(path.join(src, e.name), path.join(OUT, e.name));
  }
  for (const dir of ["platforms", "i18n"]) {
    fs.cpSync(path.join(src, dir), path.join(OUT, dir), { recursive: true });
  }
  for (const m of KEEP_MODULES) {
    fs.copyFileSync(path.join(src, "modules", m), path.join(OUT, "modules", m));
  }
  for (const d of KEEP_DOCS) {
    const to = path.join(OUT, "doc", d);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(src, "doc", d), to);
  }
  fs.writeFileSync(path.join(OUT, "LICENSE-opentrack.txt"),
`opentrack - https://github.com/opentrack/opentrack
Copyright (c) Stanislaw Halik and opentrack contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
`);
  fs.writeFileSync(stamp, VERSION);
  fs.rmSync(tmp, { recursive: true, force: true });

  let size = 0;
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e =>
    e.isDirectory() ? walk(path.join(d, e.name)) : (size += fs.statSync(path.join(d, e.name)).size));
  walk(OUT);
  console.log(`opentrack hazır: ${OUT} (${(size / 1048576).toFixed(1)} MB)`);
}

main().catch(e => { console.error(e); process.exit(1); });
