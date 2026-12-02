/**
 * Form Pengambilan Materai - penyimpanan ke Google Sheet.
 * Deploy sebagai Web App: Execute as = Me, Who has access = Anyone.
 * Sheet "Pengambilan" dibuat otomatis pada kiriman pertama.
 */
var SHEET_NAME = 'Pengambilan';
var HEADER = ['Nomor Surat', 'Tanggal Pengambilan', 'Nama', 'Keperluan', 'Jumlah', 'Waktu Kirim', 'Perangkat', 'User Agent'];
// Kolom lama yang dibuang dari sheet. Kode & kunci revisi kini disimpan di Script Properties.
var KOLOM_LAMA = ['Nilai (Rp)', 'Waktu Revisi', 'Kode', 'Kunci Revisi', 'Ukuran Layar'];
var ROMAWI = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
var TZ = 'Asia/Jakarta';

function doGet(e) {
  var q = (e && e.parameter) || {};
  if (q.aksi === 'ekspor') return ekspor_(q.token);
  if (q.aksi === 'cek') return json_(cekQr_(q.k));
  return json_({ ok: true, layanan: 'form-materai', waktu: new Date().toISOString() });
}

var FORM_URL = 'https://itprosperitasnusatama-pnj.github.io/form-materai/';

/**
 * Wajib scan QR. Jalankan dari editor (pilih buatKodeQr lalu Run).
 * Execution log menampilkan link poster QR untuk dicetak. Menjalankan lagi = kode lama (QR lama) tidak berlaku.
 */
function buatKodeQr() {
  var abjad = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', kode = '';
  var acak = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Date.now());
  for (var i = 0; i < 12; i++) kode += abjad.charAt((acak[i] + 256) % abjad.length);
  PropertiesService.getScriptProperties().setProperty('KODE_QR', kode);
  console.log('Kode QR baru: ' + kode);
  console.log('Link form di dalam QR: ' + FORM_URL + '?k=' + kode);
  console.log('Buka untuk cetak poster QR: ' + FORM_URL + 'qr.html#k=' + kode);
  return kode;
}
/** Mematikan kewajiban scan QR (form bisa dibuka tanpa QR lagi). */
function matikanKodeQr() {
  PropertiesService.getScriptProperties().deleteProperty('KODE_QR');
  console.log('Wajib scan QR dimatikan.');
}
function cekQr_(k) {
  var benar = PropertiesService.getScriptProperties().getProperty('KODE_QR');
  if (!benar) return { ok: true, wajib: false, valid: true };
  return { ok: true, wajib: true, valid: String(k || '').toUpperCase() === benar };
}

/**
 * Jalankan SEKALI dari editor (pilih buatTokenEkspor lalu Run).
 * Token muncul di Execution log; salin ke sinkron-materai.json di Windows Server.
 */
function buatTokenEkspor() {
  var token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('TOKEN_EKSPOR', token);
  console.log('Token ekspor baru: ' + token);
  return token;
}

// Ekspor seluruh sheet sebagai CSV untuk disalin ke Windows Server.
function ekspor_(token) {
  var benar = PropertiesService.getScriptProperties().getProperty('TOKEN_EKSPOR');
  if (!benar || String(token || '') !== benar) return json_({ ok: false, pesan: 'Token ekspor salah atau belum dibuat.' });
  var sh = sheet_();
  var rows = sh.getLastRow() > 0 ? sh.getRange(1, 1, sh.getLastRow(), HEADER.length).getDisplayValues() : [HEADER];
  var csv = rows.map(function (r) {
    return r.map(function (v) { v = String(v); return /[",\r\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',');
  }).join('\r\n');
  return ContentService.createTextOutput(csv).setMimeType(ContentService.MimeType.CSV);
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var body;
    try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
    catch (err) { return json_({ ok: false, pesan: 'Data tidak valid' }); }

    if (!cekQr_(body.k).valid) return json_({ ok: false, perluScan: true, pesan: 'Akses form harus lewat scan QR code di meja pengambilan materai.' });

    var v = validate_(body);
    if (v.errors) return json_({ ok: false, pesan: 'Periksa kembali isian form', kesalahan: v.errors });

    if (!lock.tryLock(15000)) return json_({ ok: false, pesan: 'Server sibuk, coba lagi beberapa detik lagi.' });
    var sheet = sheet_();

    var dev = perangkat_(body.perangkat);
    if (body.aksi === 'revisi') return json_(revisi_(sheet, body, v.data, dev));
    return json_(baru_(sheet, v.data, dev));
  } catch (err) {
    console.error(err && err.stack || err);
    return json_({ ok: false, pesan: 'Terjadi kesalahan di server. Coba lagi.' });
  } finally {
    try { lock.releaseLock(); } catch (ignore) { /* belum terkunci */ }
  }
}

function baru_(sheet, d, dev) {
  var tahun = d.tanggal.slice(0, 4);
  var bulan = Number(d.tanggal.slice(5, 7));
  var props = PropertiesService.getScriptProperties();
  var key = 'urut_' + tahun;
  var n = Number(props.getProperty(key) || 0) + 1;
  props.setProperty(key, String(n));

  var nomor = pad3_(n) + '/PNJ-MTR/' + ROMAWI[bulan - 1] + '/' + tahun;
  var now = new Date();
  var kode = 'MT-' + Utilities.formatDate(now, TZ, 'yyyyMMdd') + '-' + Utilities.getUuid().slice(0, 6).toUpperCase();
  var kunci = Utilities.getUuid();
  props.setProperty('rev_' + kode, JSON.stringify({ nomor: nomor, kunci: kunci }));
  sheet.appendRow([nomor, d.tanggal, safe_(d.nama), safe_(d.keperluan), d.jumlah, now, dev.perangkat, dev.ua]);
  return { ok: true, data: entri_(nomor, d, now.toISOString(), kode, kunci) };
}

function revisi_(sheet, body, d, dev) {
  var kode = String(body.kode || ''), kunci = String(body.kunci || '');
  if (!kode || !kunci) return { ok: false, pesan: 'Data revisi tidak lengkap.' };
  var simpan = PropertiesService.getScriptProperties().getProperty('rev_' + kode);
  if (!simpan) return { ok: false, pesan: 'Data yang direvisi tidak ditemukan.' };
  simpan = JSON.parse(simpan);
  if (simpan.kunci !== kunci) return { ok: false, pesan: 'Revisi ditolak: kunci tidak cocok.' };
  var last = sheet.getLastRow();
  if (last < 2) return { ok: false, pesan: 'Data yang direvisi tidak ditemukan.' };
  var nomor = sheet.getRange(2, 1, last - 1, 1).getDisplayValues();
  for (var i = 0; i < nomor.length; i++) {
    if (nomor[i][0] === simpan.nomor) {
      var r = i + 2;
      sheet.getRange(r, 2, 1, 4).setValues([[d.tanggal, safe_(d.nama), safe_(d.keperluan), d.jumlah]]);
      sheet.getRange(r, 7, 1, 2).setValues([[dev.perangkat, dev.ua]]);
      return { ok: true, data: entri_(simpan.nomor, d, new Date().toISOString(), kode, kunci) };
    }
  }
  return { ok: false, pesan: 'Data yang direvisi tidak ditemukan. Mungkin sudah dihapus admin.' };
}

function validate_(b) {
  var errors = {}, d = {};
  var t = String(b.tanggal || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || isNaN(new Date(t + 'T00:00:00Z'))) errors.tanggal = 'Tanggal pengambilan wajib diisi';
  else {
    var today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
    if (t > today) errors.tanggal = 'Tanggal tidak boleh di masa depan'; else d.tanggal = t;
  }
  var nama = String(b.nama || '').trim();
  if (nama.length < 2 || nama.length > 100) errors.nama = 'Nama wajib diisi (maks. 100 karakter)'; else d.nama = nama;
  var kep = String(b.keperluan || '').trim();
  if (kep.length < 3 || kep.length > 500) errors.keperluan = 'Keperluan wajib diisi (maks. 500 karakter)'; else d.keperluan = kep;
  var j = Number(b.jumlah);
  if (!(j % 1 === 0) || j < 1 || j > 1000) errors.jumlah = 'Jumlah materai harus 1 sampai 1000'; else d.jumlah = j;
  return Object.keys(errors).length ? { errors: errors } : { data: d };
}

function perangkat_(p) {
  p = p || {};
  var clip = function (v, n) { return safe_(String(v == null ? '' : v).replace(/[\u0000-\u001F]/g, ' ').slice(0, n)); };
  return { perangkat: clip(p.perangkat, 150) || 'Tidak diketahui', layar: clip(p.layar, 20), ua: clip(p.ua, 400) };
}

function sheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.appendRow(HEADER);
    sh.setFrozenRows(1);
    gayaHeader_(sh);
    return sh;
  }
  rapikan_(sh);
  return sh;
}

// Sheet versi lama: pindahkan kode/kunci revisi ke Script Properties, lalu hapus kolom yang tidak dipakai.
function rapikan_(sh) {
  var lastCol = sh.getLastColumn();
  if (lastCol < 1) return;
  var judul = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  var buang = KOLOM_LAMA.some(function (k) { return judul.indexOf(k) >= 0; });
  var kurang = HEADER.some(function (k) { return judul.indexOf(k) < 0; });
  if (!buang && !kurang) return;

  var iKode = judul.indexOf('Kode'), iKunci = judul.indexOf('Kunci Revisi'), last = sh.getLastRow();
  if (iKode >= 0 && iKunci >= 0 && last >= 2) {
    var rows = sh.getRange(2, 1, last - 1, lastCol).getDisplayValues(), simpan = {};
    rows.forEach(function (r) {
      if (r[iKode] && r[iKunci]) simpan['rev_' + r[iKode]] = JSON.stringify({ nomor: r[0], kunci: r[iKunci] });
    });
    if (Object.keys(simpan).length) PropertiesService.getScriptProperties().setProperties(simpan);
  }
  for (var c = judul.length - 1; c >= 0; c--) {
    if (KOLOM_LAMA.indexOf(judul[c]) >= 0) sh.deleteColumn(c + 1);
  }
  if (sh.getLastColumn() < HEADER.length) {
    sh.getRange(1, sh.getLastColumn() + 1, 1, HEADER.length - sh.getLastColumn())
      .setValues([HEADER.slice(sh.getLastColumn())]);
  }
  sh.showColumns(1, sh.getMaxColumns());
  gayaHeader_(sh);
}

function gayaHeader_(sh) {
  sh.getRange(1, 1, 1, HEADER.length).setValues([HEADER])
    .setFontWeight('bold').setBackground('#10638F').setFontColor('#FFFFFF');
  sh.getRange('B:B').setNumberFormat('@');
  sh.getRange('F:F').setNumberFormat('dd/mm/yyyy hh:mm');
  sh.hideColumns(8); // User Agent (detail teknis)
}

function entri_(nomor, d, waktu, kode, kunci) {
  return { nomorSurat: nomor, tanggal: d.tanggal, nama: d.nama, keperluan: d.keperluan, jumlah: d.jumlah, waktu: waktu, kode: kode, kunci: kunci };
}
// Cegah isian dibaca sebagai rumus di Sheet
function safe_(s) { return /^[=+\-@]/.test(s) ? "'" + s : s; }
function pad3_(n) { return ('00' + n).slice(-3); }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
