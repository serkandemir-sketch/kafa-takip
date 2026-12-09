// Kafa Takip - poz işleme hattı ve profiller (Electron'dan bağımsız, test edilebilir)
//
// ham poz (kaynakta ortalanmış) → otomatik ortalama → ölü bölge → tepki eğrisi → hassasiyet → sınır → yumuşatma
"use strict";

const AXES = ["yaw", "pitch", "roll", "x", "y", "z"];
const ROT = ["yaw", "pitch", "roll"];
const LIMIT = { yaw: 180, pitch: 90, roll: 180, x: 75, y: 75, z: 75 };
// eğrinin tanım aralığı: rahat bakış sınırı (kalibrasyonla değişir)
const DEF_RANGE = { yaw: 40, pitch: 25, roll: 30, x: 15, y: 15, z: 15 };
// otomatik ortalamanın çalıştığı bölge (bunun dışındaki bilinçli bakışlara dokunulmaz)
const AC_ZONE = { yaw: 20, pitch: 12, roll: 15, x: 4, y: 4, z: 4 };
const AC_RATE = [0, 0.04, 0.12, 0.35];   // kapalı / hafif / orta / güçlü (1/sn)

const axisMap = (f) => Object.fromEntries(AXES.map(k => [k, f(k)]));

function makeProfile(o = {}) {
  return {
    exes: o.exes || [],
    mult: { yaw: 3, pitch: 2.5, roll: 1, x: 1, y: 1, z: 1, ...(o.mult || {}) },
    curve: { ...axisMap(() => 0.3), ...(o.curve || {}) },
    dz: { yaw: 0.5, pitch: 0.5, roll: 0.5, x: 0.2, y: 0.2, z: 0.2, ...(o.dz || {}) },
    range: { ...DEF_RANGE, ...(o.range || {}) },
    smooth: o.smooth ?? 0.2,
  };
}

const DEFAULT_PROFILES = {
  "Varsayılan": makeProfile(),
  "MSFS 2024 / 2020": makeProfile({ exes: ["FlightSimulator2024.exe", "FlightSimulator.exe"], mult: { yaw: 3.5, pitch: 3 } }),
  "Assetto Corsa": makeProfile({ exes: ["acs.exe", "acs_x86.exe"], mult: { yaw: 2, pitch: 1.5 }, curve: { yaw: 0.6, pitch: 0.6 } }),
  "Assetto Corsa Competizione": makeProfile({ exes: ["AC2-Win64-Shipping.exe"], mult: { yaw: 2, pitch: 1.5 }, curve: { yaw: 0.6, pitch: 0.6 } }),
  "DCS World": makeProfile({ exes: ["DCS.exe"], mult: { yaw: 4, pitch: 3 } }),
  "Euro Truck / American Truck": makeProfile({ exes: ["eurotrucks2.exe", "amtrucks.exe"], mult: { yaw: 3, pitch: 2 } }),
};

const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };

// Dışarıdan gelen profili doğrular (bozuk/kötü veri ayar dosyasına yazılmasın)
function sanitizeProfile(p) {
  const b = makeProfile();
  if (!p || typeof p !== "object") return b;
  return {
    exes: Array.isArray(p.exes) ? p.exes.map(String).map(s => s.trim()).filter(s => /^[^\\/:*?"<>|]{1,80}$/.test(s)).slice(0, 10) : [],
    mult: axisMap(k => num(p.mult?.[k], 0, 10, b.mult[k])),
    curve: axisMap(k => num(p.curve?.[k], 0, 1, b.curve[k])),
    dz: axisMap(k => num(p.dz?.[k], 0, 10, b.dz[k])),
    range: axisMap(k => num(p.range?.[k], 3, LIMIT[k], b.range[k])),
    smooth: num(p.smooth, 0, 1, b.smooth),
  };
}

// Eski (v1.2) ayarları yeni yapıya taşır
function migrateSettings(s) {
  const out = { ...s };
  if (!out.profiles || typeof out.profiles !== "object") {
    out.profiles = structuredClone(DEFAULT_PROFILES);
    if (s.mult) out.profiles["Varsayılan"].mult = { ...out.profiles["Varsayılan"].mult, ...s.mult };
  }
  for (const [n, p] of Object.entries(out.profiles)) out.profiles[n] = sanitizeProfile(p);
  if (!out.profiles["Varsayılan"]) out.profiles["Varsayılan"] = makeProfile();
  delete out.mult;
  return out;
}

// Tek eksen: ölü bölge + eğri. c=0 doğrusal; c=1 merkezde çok hassas, kenarda hızlı.
function shape(v, dz, c, R) {
  const a = Math.max(0, Math.abs(v) - dz);
  if (a === 0) return 0;
  const t = a / R;
  const g = t <= 1 ? (1 - c) * t + c * Math.pow(t, 2.5) : t;   // t=1'de iki yol da 1 → sürekli
  return Math.sign(v) * g * R;
}

class Pipeline {
  constructor() { this.reset(); }
  reset() {
    this.ac = axisMap(() => 0);      // otomatik ortalama ofseti
    this.sm = null;                  // yumuşatılmış çıktı
    this.lastT = 0;
    this.out = axisMap(() => 0);
    this.paused = false;
  }
  center() { this.ac = axisMap(() => 0); }

  // raw: {yaw,pitch,...}; prof: profil; autoCenter: 0..3; now: ms
  process(raw, prof, autoCenter = 0, now = Date.now()) {
    const dt = this.lastT ? Math.min(0.1, Math.max(0, (now - this.lastT) / 1000)) : 0;
    this.lastT = now;
    if (this.paused) return this.out;

    const target = {};
    for (const k of AXES) {
      let v = raw[k] - this.ac[k];
      const rate = AC_RATE[autoCenter] || 0;
      if (rate && Math.abs(v) < AC_ZONE[k]) { this.ac[k] += v * Math.min(1, rate * dt); v = raw[k] - this.ac[k]; }
      const s = shape(v, prof.dz[k], prof.curve[k], prof.range[k]);
      target[k] = Math.max(-LIMIT[k], Math.min(LIMIT[k], s * prof.mult[k]));
    }

    // zamana bağlı üstel yumuşatma (paket hızından bağımsız)
    const tau = prof.smooth * 0.25;
    if (!this.sm || tau <= 0 || dt === 0) this.sm = { ...target };
    else {
      const a = 1 - Math.exp(-dt / tau);
      for (const k of AXES) this.sm[k] += (target[k] - this.sm[k]) * a;
    }
    this.out = { ...this.sm };
    return this.out;
  }
}

// Çalışan programlara göre profil seç (ilk eşleşen); yoksa Varsayılan
function pickProfile(profiles, running) {
  const set = new Set([...running].map(s => s.toLowerCase()));
  for (const [name, p] of Object.entries(profiles)) {
    if (p.exes.some(e => set.has(e.toLowerCase()))) return name;
  }
  return "Varsayılan";
}

module.exports = { AXES, ROT, LIMIT, DEF_RANGE, DEFAULT_PROFILES, makeProfile, sanitizeProfile, migrateSettings, shape, Pipeline, pickProfile };
