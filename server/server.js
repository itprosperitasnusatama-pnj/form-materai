#!/usr/bin/env node
/**
 * Form Pengambilan Materai - server penyimpanan di Windows Server.
 *
 * Menerima kiriman dari form (GitHub Pages) lewat Cloudflare Tunnel dan menyimpannya di:
 *   - database SQLite  (dataDir\materai.db)
 *   - file rekap CSV   (rekapCsv, selalu terbaru, siap dibuka di Excel)
 *   - log harian       (dataDir\logs\server-YYYY-MM-DD.log)
 *
 * Kontrak API sama dengan Google Apps Script versi sebelumnya, jadi form cukup ganti alamat.
 *   GET  /api/health                       cek hidup
 *   POST /api/pengambilan                  { aksi: 'baru'|'revisi', tanggal, nama, keperluan, jumlah, perangkat, kode?, kunci? }
 *   GET  /api/pengambilan.csv              ekspor semua data (header X-Admin-Token)
 *
 * Kebutuhan: Node.js 22.13+ (modul bawaan node:sqlite). Tanpa paket npm.
 * Jalankan: node server.js --config config.json [--verbose]
 */
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// ---------- argumen & konfigurasi ----------
const args = process.argv.slice(2);
const argVal = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
if (args.includes('--help') || args.includes('-h')) {
  console.log('Pemakaian: node server.js --config <file.json> [--verbose]');
  process.exit(0);
}
const VERBOSE = args.includes('--verbose');
const CONFIG_PATH = path.resolve(argVal('--config') || path.join(__dirname, 'config.json'));

const DEFAULTS = {
  host: '127.0.0.1',            // Cloudflare Tunnel menyambung dari mesin yang sama
  port: 8080,
  allowedOrigins: ['https://itprosperitasnusatama-pnj.github.io'],
  dataDir: './data',
  rekapCsv: '',                 // kosong = <dataDir>\Rekap-Materai.csv
  salinanCsv: [],               // salinan rekap ke folder lain, mis. ["D:\\HR PNJ\\Rekap Materai\\Rekap-Materai.csv"]
  csvSeparator: ';',            // Excel berbahasa Indonesia memakai ";"
  adminToken: '',
  rateLimitPerMenit: 30,
  trustCloudflare: true,        // pakai header CF-Connecting-IP untuk IP asli
  kodeSurat: 'PNJ-MTR',
  formUrl: 'https://itprosperitasnusatama-pnj.github.io/form-materai/',
  kodeQr: '',                   // isi = perangkat di luar kantor bisa masuk lewat scan QR (link ?k=<kodeQr>)
  ipKantor: ['auto'],           // IP publik kantor yang boleh buka form langsung lewat link. 'auto' = IP publik server ini
  hanyaKantor: true,            // true = di luar IP kantor wajib kode QR (tanpa kodeQr = tertutup untuk luar kantor)
  domainHanyaKantor: true,      // true = halaman form di domain server hanya terbuka untuk IP kantor (luar kantor pakai QR -> GitHub)
  zonaWaktu: 'Asia/Jakarta'
};

function loadConfig() {
  let raw = {};
  if (fs.existsSync(CONFIG_PATH)) {
    try { raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8').replace(/^\uFEFF/, '')); }
    catch (e) { fatal(`Konfigurasi ${CONFIG_PATH} tidak valid: ${e.message}`); }
  } else if (argVal('--config')) {
    fatal(`File konfigurasi tidak ditemukan: ${CONFIG_PATH}`);
  }
  const c = { ...DEFAULTS, ...raw };
  const base = path.dirname(CONFIG_PATH);
  c.dataDir = path.resolve(base, c.dataDir);
  c.rekapCsv = c.rekapCsv ? path.resolve(base, c.rekapCsv) : path.join(c.dataDir, 'Rekap-Materai.csv');
  if (!Array.isArray(c.salinanCsv)) fatal('salinanCsv harus berupa daftar alamat file');
  c.salinanCsv = c.salinanCsv.map((f) => path.resolve(base, String(f)));
  if (!Number.isInteger(c.port) || c.port < 1 || c.port > 65535) fatal('port harus angka 1-65535');
  if (!Array.isArray(c.allowedOrigins) || !c.allowedOrigins.length) fatal('allowedOrigins wajib berisi minimal satu alamat');
  if (![',', ';', '\t'].includes(c.csvSeparator)) fatal('csvSeparator harus "," ";" atau "\\t"');
  if (!Array.isArray(c.ipKantor)) fatal('ipKantor harus berupa daftar, contoh ["auto"] atau ["103.10.20.30"]');
  if (c.adminToken && String(c.adminToken).length < 16) fatal('adminToken minimal 16 karakter (atau kosongkan untuk mematikan ekspor lewat web)');
  return c;
}
function fatal(msg) { console.error(`[FATAL] ${msg}`); process.exit(1); }

const cfg = loadConfig();
fs.mkdirSync(cfg.dataDir, { recursive: true });
fs.mkdirSync(path.join(cfg.dataDir, 'logs'), { recursive: true });
fs.mkdirSync(path.dirname(cfg.rekapCsv), { recursive: true });
for (const f of cfg.salinanCsv) { try { fs.mkdirSync(path.dirname(f), { recursive: true }); } catch (e) { console.error(`[WARN] Folder salinan tidak bisa dibuat (${f}): ${e.message}`); } }

// ---------- log ----------
function log(level, msg, extra) {
  if (level === 'DEBUG' && !VERBOSE) return;
  const now = new Date();
  const line = JSON.stringify({ t: now.toISOString(), level, msg, ...(extra || {}) });
  (level === 'ERROR' ? console.error : console.log)(line);
  try { fs.appendFileSync(path.join(cfg.dataDir, 'logs', `server-${tglLokal(now)}.log`), line + '\n'); } catch { /* disk penuh / terkunci */ }
}
function tglLokal(d) { return new Intl.DateTimeFormat('en-CA', { timeZone: cfg.zonaWaktu, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); }
function waktuLokal(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: cfg.zonaWaktu, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}:${p.second}`;
}

// ---------- database ----------
let DatabaseSync;
try { ({ DatabaseSync } = require('node:sqlite')); }
catch { fatal(`Modul node:sqlite tidak ada di Node ${process.version}. Pasang Node.js 22.13 LTS atau lebih baru.`); }

const db = new DatabaseSync(path.join(cfg.dataDir, 'materai.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS pengambilan (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    nomor_surat TEXT NOT NULL UNIQUE,
    tahun       INTEGER NOT NULL,
    urut        INTEGER NOT NULL,
    tanggal     TEXT NOT NULL,
    nama        TEXT NOT NULL,
    keperluan   TEXT NOT NULL,
    jumlah      INTEGER NOT NULL,
    waktu_kirim TEXT NOT NULL,
    waktu_revisi TEXT,
    perangkat   TEXT,
    user_agent  TEXT,
    ip          TEXT,
    kode        TEXT NOT NULL UNIQUE,
    kunci_hash  TEXT NOT NULL,
    UNIQUE (tahun, urut)
  );
`);
// Kolom tambahan untuk database versi lama
const kolom = db.prepare('PRAGMA table_info(pengambilan)').all().map((c) => c.name);
if (!kolom.includes('akses')) db.exec('ALTER TABLE pengambilan ADD COLUMN akses TEXT');

const q = {
  maxUrut: db.prepare('SELECT COALESCE(MAX(urut), 0) AS n FROM pengambilan WHERE tahun = ?'),
  insert: db.prepare(`INSERT INTO pengambilan (nomor_surat, tahun, urut, tanggal, nama, keperluan, jumlah, waktu_kirim, perangkat, user_agent, ip, kode, kunci_hash, akses)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
  byKode: db.prepare('SELECT * FROM pengambilan WHERE kode = ?'),
  update: db.prepare(`UPDATE pengambilan SET tanggal = ?, nama = ?, keperluan = ?, jumlah = ?, waktu_revisi = ?, perangkat = ?, user_agent = ?, ip = ?, akses = ? WHERE id = ?`),
  semua: db.prepare('SELECT * FROM pengambilan ORDER BY id')
};
const ROMAWI = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// ---------- validasi ----------
function validate(b) {
  const errors = {}, d = {};
  const t = String(b.tanggal || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || Number.isNaN(Date.parse(t + 'T00:00:00Z'))) errors.tanggal = 'Tanggal pengambilan wajib diisi';
  else if (t > tglLokal(new Date())) errors.tanggal = 'Tanggal tidak boleh di masa depan';
  else d.tanggal = t;
  const nama = String(b.nama || '').trim();
  if (nama.length < 2 || nama.length > 100) errors.nama = 'Nama wajib diisi (maks. 100 karakter)'; else d.nama = nama;
  const kep = String(b.keperluan || '').trim();
  if (kep.length < 3 || kep.length > 500) errors.keperluan = 'Keperluan wajib diisi (maks. 500 karakter)'; else d.keperluan = kep;
  const j = Number(b.jumlah);
  if (!Number.isInteger(j) || j < 1 || j > 1000) errors.jumlah = 'Jumlah materai harus 1 sampai 1000'; else d.jumlah = j;
  return Object.keys(errors).length ? { errors } : { data: d };
}
function perangkat(p) {
  p = p && typeof p === 'object' ? p : {};
  const clip = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001F\u007F]/g, ' ').slice(0, n);
  return { perangkat: clip(p.perangkat, 150) || 'Tidak diketahui', ua: clip(p.ua, 400) };
}

// ---------- simpan ----------
function baru(d, dev, ip) {
  const now = new Date();
  const tahun = Number(d.tanggal.slice(0, 4)), bulan = Number(d.tanggal.slice(5, 7));
  const kode = `MT-${tglLokal(now).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const kunci = crypto.randomUUID();
  let nomor;
  db.exec('BEGIN IMMEDIATE');
  try {
    const urut = q.maxUrut.get(tahun).n + 1;
    nomor = `${String(urut).padStart(3, '0')}/${cfg.kodeSurat}/${ROMAWI[bulan - 1]}/${tahun}`;
    q.insert.run(nomor, tahun, urut, d.tanggal, d.nama, d.keperluan, d.jumlah, now.toISOString(), dev.perangkat, dev.ua, ip, kode, sha256(kunci), dev.akses);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  log('INFO', 'Data baru', { nomor, kode, ip });
  return { ok: true, data: entri(nomor, d, now.toISOString(), kode, kunci) };
}
function revisi(body, d, dev, ip) {
  const kode = String(body.kode || ''), kunci = String(body.kunci || '');
  if (!kode || !kunci) return { status: 400, body: { ok: false, pesan: 'Data revisi tidak lengkap.' } };
  const row = q.byKode.get(kode);
  if (!row) return { status: 404, body: { ok: false, pesan: 'Data yang direvisi tidak ditemukan. Mungkin sudah dihapus admin.' } };
  const a = Buffer.from(row.kunci_hash), b = Buffer.from(sha256(kunci));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    log('WARN', 'Revisi ditolak: kunci salah', { kode, ip });
    return { status: 403, body: { ok: false, pesan: 'Revisi ditolak: kunci tidak cocok.' } };
  }
  const now = new Date();
  q.update.run(d.tanggal, d.nama, d.keperluan, d.jumlah, now.toISOString(), dev.perangkat, dev.ua, ip, dev.akses, row.id);
  log('INFO', 'Data direvisi', { nomor: row.nomor_surat, kode, ip });
  return { status: 200, body: { ok: true, data: entri(row.nomor_surat, d, now.toISOString(), kode, kunci) } };
}
function entri(nomor, d, waktu, kode, kunci) {
  return { nomorSurat: nomor, tanggal: d.tanggal, nama: d.nama, keperluan: d.keperluan, jumlah: d.jumlah, waktu, kode, kunci };
}

// ---------- akses: IP kantor atau kode QR ----------
const https = require('node:https');
const ipKantor = new Set(cfg.ipKantor.filter((x) => x !== 'auto').map((x) => String(x).trim()));
let ipPublikServer = '';
function ambilTeks(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 8000, headers: { 'User-Agent': 'form-materai-server' } }, (r) => {
      if (r.statusCode !== 200) { r.resume(); return reject(new Error(`HTTP ${r.statusCode}`)); }
      let d = ''; r.setEncoding('utf8'); r.on('data', (c) => { d += c; if (d.length > 4096) req.destroy(); }); r.on('end', () => resolve(d));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}
async function deteksiIpPublik() {
  const sumber = [
    ['https://cloudflare.com/cdn-cgi/trace', (t) => (t.match(/^ip=(.+)$/m) || [])[1]],
    ['https://api.ipify.org', (t) => t.trim()]
  ];
  for (const [url, ambil] of sumber) {
    try {
      const ip = (ambil(await ambilTeks(url)) || '').trim();
      if (/^[\d.]+$|^[\da-f:]+$/i.test(ip)) {
        if (ip !== ipPublikServer) log('INFO', 'IP publik kantor terdeteksi', { ip });
        ipPublikServer = ip; return;
      }
    } catch (e) { log('DEBUG', 'Gagal cek IP publik', { url, error: e.message }); }
  }
  log('WARN', 'IP publik server tidak terdeteksi; akses langsung dari kantor bergantung pada ipKantor manual');
}
if (cfg.ipKantor.includes('auto')) { deteksiIpPublik(); setInterval(deteksiIpPublik, 10 * 60000).unref(); }

const normalIp = (ip) => String(ip || '').replace(/^::ffff:/, '');
function ipPrivat(ip) {
  return /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(ip) || ip === '::1' || /^f[cd]/i.test(ip);
}
function dariKantor(req, ip) {
  ip = normalIp(ip);
  const lewatCloudflare = cfg.trustCloudflare && !!req.headers['cf-connecting-ip'];
  if (!lewatCloudflare && ipPrivat(ip)) return true;              // langsung dari jaringan lokal
  return ipKantor.has(ip) || (!!ipPublikServer && ip === ipPublikServer);
}
function cekQr(k, req, ip) {
  if (dariKantor(req, ip)) return { ok: true, wajib: false, valid: true, kantor: true };
  if (!cfg.hanyaKantor && !cfg.kodeQr) return { ok: true, wajib: false, valid: true };
  if (!cfg.kodeQr) return { ok: true, wajib: true, valid: false, pesan: 'Form ini hanya bisa dibuka dari jaringan kantor PT Prosperitas Nusatama Jaya.' };
  const a = Buffer.from(String(k || '').toUpperCase()), b = Buffer.from(String(cfg.kodeQr).toUpperCase());
  const valid = a.length === b.length && crypto.timingSafeEqual(a, b);
  return { ok: true, wajib: true, valid, pesan: valid ? undefined : 'Dari luar jaringan kantor, form hanya bisa dibuka dengan scan QR code di meja pengambilan materai.' };
}

// Lewat mana pengisi membuka form: dari halaman (sumber) + hasil cek IP kantor
function labelAkses(sumber, akses) {
  const nama = { qr: 'Scan QR', domain: 'Link domain', github: 'Link GitHub' }[String(sumber || '')] || 'Tidak diketahui';
  return akses.kantor ? `${nama} · jaringan kantor` : `${nama} · luar kantor`;
}

// ---------- CSV ----------
const HEADER = ['Nomor Surat', 'Tanggal Pengambilan', 'Nama', 'Keperluan', 'Jumlah', 'Waktu Kirim', 'Akses Lewat', 'Perangkat', 'User Agent'];
function csvCell(v, sep) {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;                       // cegah dibaca sebagai rumus Excel
  return s.includes(sep) || /["\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function buatCsv(sep) {
  const rows = q.semua.all().map((r) => [r.nomor_surat, r.tanggal, r.nama, r.keperluan, r.jumlah,
    waktuLokal(new Date(r.waktu_kirim)), r.akses || '', r.perangkat, r.user_agent]);
  return '\uFEFF' + [HEADER, ...rows].map((r) => r.map((v) => csvCell(v, sep)).join(sep)).join('\r\n') + '\r\n';
}
let csvTimer = null;
let csvUlang = null;
const csvGagal = new Set();
function tulisFile(target, isi) {
  const tmp = target + '.tmp';
  try {
    fs.writeFileSync(tmp, isi);
    try {
      fs.renameSync(tmp, target);
    } catch (eRename) {
      // folder bersama (mis. HR) sering tidak mengizinkan ganti nama/hapus, tapi boleh menimpa isi
      fs.writeFileSync(target, isi);
      try { fs.unlinkSync(tmp); } catch { /* biarkan */ }
      log('DEBUG', 'Rekap CSV ditimpa langsung (rename ditolak)', { file: target, error: eRename.message });
    }
    return true;
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* tidak ada */ }
    const sebab = /EBUSY|EPERM|EACCES/.test(e.code || '') ? 'file sedang dibuka (Excel) atau folder tidak boleh ditulis' : 'galat lain';
    log('WARN', 'Rekap CSV belum bisa ditulis, dicoba lagi 30 detik', { file: target, sebab, error: e.message });
    return false;
  }
}
function tulisRekap() {
  // digabung (debounce) supaya kiriman beruntun tidak menulis file berkali-kali
  clearTimeout(csvTimer);
  clearTimeout(csvUlang);
  csvTimer = setTimeout(() => {
    const isi = buatCsv(cfg.csvSeparator);
    let gagal = false;
    for (const target of [cfg.rekapCsv, ...cfg.salinanCsv]) {
      if (tulisFile(target, isi)) { csvGagal.delete(target); log('DEBUG', 'Rekap CSV diperbarui', { file: target }); }
      else { csvGagal.add(target); gagal = true; }
    }
    if (gagal) csvUlang = setTimeout(tulisRekap, 30000);
  }, 500);
}

// ---------- halaman form (diteruskan dari GitHub Pages) ----------
const cacheHalaman = new Map();   // path -> { t, status, type, body }
const CACHE_MS = 60 * 1000;
function ambilHalaman(pathname) {
  return new Promise((resolve, reject) => {
    const target = new URL(pathname.replace(/^\/+/, ''), cfg.formUrl);
    const req = (target.protocol === 'http:' ? http : https).get(target, { timeout: 10000, headers: { 'User-Agent': 'form-materai-server' } }, (r) => {
      const chunks = []; let size = 0;
      r.on('data', (c) => { size += c.length; if (size > 5 * 1024 * 1024) req.destroy(new Error('terlalu besar')); else chunks.push(c); });
      r.on('end', () => resolve({ t: Date.now(), status: r.statusCode, type: r.headers['content-type'] || 'application/octet-stream', body: Buffer.concat(chunks) }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}
const HALAMAN_BLOKIR = `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Akses Ditolak</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#fff;font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#1f2937;padding:16px}
.k{max-width:420px;text-align:center;border:1px solid #e5e7eb;border-top:4px solid #10638F;border-radius:14px;padding:32px 24px}
h1{font-size:22px;margin:0 0 10px;color:#10638F}p{margin:0;line-height:1.5;color:#4b5563}</style></head>
<body><div class="k"><h1>Akses Ditolak</h1><p>Halaman ini hanya bisa dibuka dari jaringan kantor PT Prosperitas Nusatama Jaya.</p></div></body></html>`;
async function halamanForm(pathname, res) {
  // hanya nama file sederhana; tolak path aneh
  if (pathname.includes('..') || !/^\/[\w\-./]*$/.test(pathname)) return send(res, 404, { ok: false, pesan: 'Alamat tidak ditemukan.' });
  const kunci = pathname === '/' ? '/index.html' : pathname;
  let item = cacheHalaman.get(kunci);
  if (!item || Date.now() - item.t > CACHE_MS) {
    try {
      const baru = await ambilHalaman(kunci === '/index.html' ? '/' : kunci);
      if (baru.status === 200 || !item) { item = baru; if (cacheHalaman.size > 50) cacheHalaman.clear(); cacheHalaman.set(kunci, item); }
    } catch (e) {
      log('WARN', 'Gagal mengambil halaman form dari GitHub', { path: kunci, error: e.message });
      if (!item) { res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Halaman form sedang tidak bisa dimuat. Coba lagi sebentar.'); }
    }
  }
  if (item.status !== 200) return send(res, 404, { ok: false, pesan: 'Alamat tidak ditemukan.' });
  res.writeHead(200, { 'Content-Type': item.type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
  res.end(item.body);
}

// ---------- HTTP ----------
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now(), list = (hits.get(ip) || []).filter((t) => now - t < 60000);
  list.push(now); hits.set(ip, list);
  return list.length > cfg.rateLimitPerMenit;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (!v.some((t) => now - t < 60000)) hits.delete(k); }, 300000).unref();

function clientIp(req) {
  if (cfg.trustCloudflare && req.headers['cf-connecting-ip']) return String(req.headers['cf-connecting-ip']).slice(0, 64);
  return req.socket.remoteAddress || '';
}
function cors(req, res) {
  const origin = req.headers.origin;
  // Halaman yang dibuka lewat domain server sendiri (mis. form-materai.prosperitasnusatama.com) selalu diizinkan
  const asalSendiri = !!origin && !!req.headers.host && (origin === `https://${req.headers.host}` || origin === `http://${req.headers.host}`);
  const boleh = !origin || asalSendiri || cfg.allowedOrigins.includes(origin);
  if (origin && boleh) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Admin-Token');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  return boleh;
}
function send(res, status, body) {
  const s = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(s);
}
function readBody(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(Object.assign(new Error('Data terlalu besar'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
function adminOk(req) {
  if (!cfg.adminToken) return false;
  const a = Buffer.from(String(req.headers['x-admin-token'] || '')), b = Buffer.from(cfg.adminToken);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  const ip = clientIp(req);
  let url;
  try { url = new URL(req.url, 'http://x'); } catch { return send(res, 400, { ok: false, pesan: 'Alamat tidak valid.' }); }
  res.on('finish', () => log('DEBUG', 'Permintaan', { m: req.method, p: url.pathname, s: res.statusCode, ms: Date.now() - started, ip }));
  try {
    if (!cors(req, res)) { log('WARN', 'Origin ditolak', { origin: req.headers.origin, ip }); return send(res, 403, { ok: false, pesan: 'Asal permintaan tidak diizinkan.' }); }
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    // Halaman form ditampilkan langsung di domain server (isinya diambil dari GitHub Pages, jadi selalu versi terbaru)
    if (req.method === 'GET' && !url.pathname.startsWith('/api/')) {
      if (cfg.domainHanyaKantor && !dariKantor(req, ip)) {
        log('INFO', 'Halaman domain diblokir: bukan IP kantor', { ip, p: url.pathname });
        res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(HALAMAN_BLOKIR);
      }
      return halamanForm(url.pathname, res);
    }

    if (req.method === 'GET' && url.pathname === '/api/health') {
      return send(res, 200, { ok: true, layanan: 'form-materai', waktu: new Date().toISOString(), jumlahData: q.semua.all().length });
    }

    if (req.method === 'GET' && url.pathname === '/api/pengambilan' && url.searchParams.get('aksi') === 'cek') {
      return send(res, 200, cekQr(url.searchParams.get('k'), req, ip));
    }

    if (req.method === 'POST' && url.pathname === '/api/pengambilan') {
      if (rateLimited(ip)) return send(res, 429, { ok: false, pesan: 'Terlalu banyak kiriman. Tunggu sebentar lalu coba lagi.' });
      let body;
      try { body = JSON.parse(await readBody(req) || '{}'); }
      catch (e) { return send(res, e.status || 400, { ok: false, pesan: e.status === 413 ? 'Data terlalu besar.' : 'Data tidak valid.' }); }
      if (!body || typeof body !== 'object') return send(res, 400, { ok: false, pesan: 'Data tidak valid.' });
      const akses = cekQr(body.k, req, ip);
      if (!akses.valid) { log('WARN', 'Kiriman ditolak: bukan IP kantor dan kode QR salah', { ip }); return send(res, 403, { ok: false, perluScan: true, pesan: akses.pesan }); }
      const v = validate(body);
      if (v.errors) return send(res, 422, { ok: false, pesan: 'Periksa kembali isian form', kesalahan: v.errors });
      const dev = perangkat(body.perangkat);
      dev.akses = labelAkses(body.sumber, akses);
      if (body.aksi === 'revisi') { const r = revisi(body, v.data, dev, ip); if (r.body.ok) tulisRekap(); return send(res, r.status, r.body); }
      const r = baru(v.data, dev, ip); tulisRekap(); return send(res, 200, r);
    }

    if (req.method === 'GET' && url.pathname === '/api/pengambilan.csv') {
      if (!adminOk(req)) { log('WARN', 'Ekspor ditolak', { ip }); return send(res, 401, { ok: false, pesan: 'Token admin salah.' }); }
      res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="Rekap-Materai-${tglLokal(new Date())}.csv"`, 'Cache-Control': 'no-store' });
      return res.end(buatCsv(cfg.csvSeparator));
    }

    return send(res, 404, { ok: false, pesan: 'Alamat tidak ditemukan.' });
  } catch (e) {
    log('ERROR', 'Kesalahan server', { error: e.stack || String(e), path: url.pathname, ip });
    if (!res.headersSent) send(res, 500, { ok: false, pesan: 'Terjadi kesalahan di server. Coba lagi.' });
  }
});
server.requestTimeout = 15000;
server.headersTimeout = 10000;

server.on('error', (e) => fatal(e.code === 'EADDRINUSE' ? `Port ${cfg.port} sudah dipakai program lain. Ganti "port" di konfigurasi.` : e.message));
server.listen(cfg.port, cfg.host, () => {
  log('INFO', 'Server berjalan', { alamat: `http://${cfg.host}:${cfg.port}`, data: cfg.dataDir, rekap: cfg.rekapCsv, salinan: cfg.salinanCsv, origins: cfg.allowedOrigins,
    ipKantor: cfg.ipKantor, hanyaKantor: cfg.hanyaKantor, wajibQrLuarKantor: !!cfg.kodeQr });
  tulisRekap();
});

function stop(sig) {
  log('INFO', `Berhenti (${sig})`);
  server.close(() => { try { db.close(); } catch { /* sudah ditutup */ } process.exit(0); });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('uncaughtException', (e) => { log('ERROR', 'uncaughtException', { error: e.stack || String(e) }); });
