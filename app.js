// Form Pengambilan Materai - versi GitHub Pages.
// Data dikirim ke Google Apps Script (Google Sheet). Nomor surat dibuat di server script.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const cfg = window.MATERAI_CONFIG || {};
  const HARGA = 10000;
  let sending = false;
  let editing = null;    // { kode, kunci, nomorSurat } saat merevisi
  let lastEntry = null;  // entri terakhir di layar selesai (termasuk kunci revisi)

  const rupiah = (n) => 'Rp' + Number(n || 0).toLocaleString('id-ID');
  const angka = (n) => Number(n || 0).toLocaleString('id-ID');
  function todayLocal() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  function fmtTanggal(ymd) { if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd || '')) return '-'; const [y, m, d] = ymd.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }); }
  function fmtWaktu(iso) { const d = new Date(iso); return isNaN(d) ? '-' : d.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  function note(el, kind, text) { if (!text) { el.hidden = true; return; } el.className = 'note' + (kind ? ' ' + kind : ''); el.textContent = text; el.hidden = false; }
  function store() { try { return window.localStorage; } catch { return null; } }

  // ---------- info perangkat ----------
  // Model HP Android diambil dari User-Agent Client Hints (Chrome/Edge/Samsung Internet).
  // iPhone/iPad tidak memberi tahu model persisnya, jadi yang tercatat "iPhone" + versi iOS.
  const MEREK = [[/^SM-|^GT-|^Galaxy/i, 'Samsung'], [/^CPH|^OPPO/i, 'OPPO'], [/^RMX/i, 'realme'], [/^V2\d{3}|^vivo/i, 'vivo'],
    [/^Pixel/i, 'Google'], [/^Redmi|^POCO|^Mi |^M2\d{3}|^2\d{3}[A-Z0-9]{4,}/i, 'Xiaomi'], [/^Infinix|^X6\d{2}/i, 'Infinix'],
    [/^TECNO/i, 'Tecno'], [/^ASUS|^ZS\d/i, 'ASUS'], [/^moto/i, 'Motorola'], [/^Nokia|^TA-/i, 'Nokia'], [/^LM-/i, 'LG'], [/^ELS-|^VOG-|^ANA-/i, 'Huawei']];
  // iPhone tidak menyebut model, jadi ditebak dari ukuran layar (lebar x tinggi dalam titik).
  const IPHONE = { '320x568': 'SE 1st/5s', '375x667': 'SE/6/7/8', '414x736': '6/7/8 Plus', '375x812': 'X/XS/11 Pro/12 mini/13 mini',
    '414x896': 'XR/XS Max/11/11 Pro Max', '390x844': '12/13/14', '393x852': '14 Pro/15/15 Pro/16', '428x926': '12/13 Pro Max/14 Plus',
    '430x932': '14 Pro Max/15 Plus/15 Pro Max/16 Plus', '402x874': '16 Pro', '440x956': '16 Pro Max' };
  // Kode model Samsung -> nama pasaran (mis. SM-A556E -> Galaxy A55 5G).
  function namaSamsung(kode) {
    let x;
    if ((x = kode.match(/^SM-([AM])(\d)(\d)(\d)/))) return `Galaxy ${x[1]}${x[2]}${x[3]}${x[4] === '7' ? 's' : ''}${x[4] === '6' ? ' 5G' : ''}`;
    if ((x = kode.match(/^SM-S9([0-3])(\d)/))) return `Galaxy S${22 + Number(x[1])}${{ 6: '+', 7: '+', 8: ' Ultra' }[x[2]] || ''}`;
    if ((x = kode.match(/^SM-S7([1-3])1/))) return `Galaxy S${22 + Number(x[1])} FE`;
    if ((x = kode.match(/^SM-F9([2-6])6/))) return `Galaxy Z Fold${Number(x[1]) + 1}`;
    if ((x = kode.match(/^SM-F7([1-4])1/))) return `Galaxy Z Flip${Number(x[1]) + 2}`;
    if ((x = kode.match(/^SM-X(\d)/))) return 'Galaxy Tab';
    return '';
  }
  function merek(model) { for (const [re, m] of MEREK) if (re.test(model)) return m; return ''; }
  async function infoPerangkat() {
    const ua = navigator.userAgent || '';
    let os = 'Tidak diketahui', model = '', browser = 'Browser lain';
    const m = (re) => (ua.match(re) || [])[1];
    // Sejak iOS 26, versi di User-Agent dibekukan di 18.x; versi asli ada di "Version/26.x" (Safari).
    const versiApple = () => {
      const osv = (m(/OS (\d+[_\d]*) like Mac/) || '').replace(/_/g, '.');
      const ver = m(/Version\/(\d+(?:\.\d+)?)/);
      if (ver && Number(ver.split('.')[0]) >= 26) return ver;
      return osv || ver || '';
    };
    if (/iPhone/.test(ua)) { const w = Math.min(screen.width, screen.height), h = Math.max(screen.width, screen.height); model = IPHONE[w + 'x' + h] ? 'iPhone ' + IPHONE[w + 'x' + h] : 'iPhone'; os = 'iOS ' + versiApple(); }
    else if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) { model = 'iPad'; os = 'iPadOS ' + versiApple(); }
    else if (/Android/.test(ua)) { os = 'Android ' + (m(/Android ([\d.]+)/) || ''); const raw = m(/Android [\d.]+; ([^;)]+?)(?: Build|\))/); if (raw && raw !== 'K') model = raw.trim(); }
    else if (/Windows NT/.test(ua)) { os = 'Windows'; model = 'Komputer'; }
    else if (/Mac OS X/.test(ua)) { os = 'macOS'; model = 'Mac'; }
    else if (/CrOS/.test(ua)) { os = 'ChromeOS'; model = 'Chromebook'; }
    else if (/Linux/.test(ua)) { os = 'Linux'; model = 'Komputer'; }
    if (/EdgA?\//.test(ua)) browser = 'Edge';
    else if (/SamsungBrowser/.test(ua)) browser = 'Samsung Internet';
    else if (/OPR\//.test(ua)) browser = 'Opera';
    else if (/FxiOS|Firefox\//.test(ua)) browser = 'Firefox';
    else if (/CriOS|Chrome\//.test(ua)) browser = 'Chrome';
    else if (/Safari\//.test(ua)) browser = 'Safari';
    if (/FBAN|FBAV|Instagram|Line\//.test(ua)) browser += ' (dalam aplikasi)';
    try {
      if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
        const h = await navigator.userAgentData.getHighEntropyValues(['model', 'platformVersion']);
        if (h.model) model = h.model;
        if (h.platformVersion && /Android/.test(os)) os = 'Android ' + h.platformVersion.split('.')[0];
        if (h.platformVersion && os === 'Windows') os = Number(h.platformVersion.split('.')[0]) >= 13 ? 'Windows 11' : 'Windows 10';
      }
    } catch { /* tidak didukung */ }
    if (/Android/.test(os) && !model) model = 'HP Android';
    const b = merek(model);
    let namaModel = b && !model.toLowerCase().startsWith(b.toLowerCase()) ? `${b} ${model}` : model;
    const sam = b === 'Samsung' ? namaSamsung(model) : '';
    if (sam) namaModel = `Samsung ${sam} (${model})`;
    const layar = `${screen.width}x${screen.height}`;
    return { perangkat: [namaModel, os.trim(), browser].filter(Boolean).join(' · '), layar, ua: ua.slice(0, 400) };
  }

  async function kirim(payload) {
    if (!cfg.scriptUrl) throw new Error('Alamat penyimpanan belum diatur. Hubungi Help Desk IT.');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs || 30000);
    let res;
    try {
      // text/plain agar tidak memicu preflight CORS di Apps Script
      res = await fetch(cfg.scriptUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(payload), signal: ctrl.signal, redirect: 'follow' });
    } catch (e) {
      throw new Error(e.name === 'AbortError' ? 'Server tidak merespons. Coba lagi.' : 'Tidak bisa terhubung. Periksa koneksi internet lalu coba lagi.');
    } finally { clearTimeout(timer); }
    let data = null;
    try { data = await res.json(); } catch { /* bukan JSON */ }
    if (!res.ok || !data) throw new Error('Server membalas tidak terduga. Coba lagi.');
    if (!data.ok) { const e = new Error(data.pesan || 'Gagal menyimpan.'); e.details = data.kesalahan; throw e; }
    return data;
  }

  // ---------- form ----------
  $('tanggal').value = todayLocal();
  $('tanggal').max = todayLocal();
  try { const n = store() && store().getItem('materai.nama'); if (n) $('nama').value = n; } catch { /* abaikan */ }

  function syncJumlah() {
    const v = Number($('jumlah').value);
    $('nilai').textContent = Number.isInteger(v) && v > 0 ? `${angka(v)} lembar × Rp10.000 = ${rupiah(v * HARGA)}` : 'Materai Rp10.000 per lembar';
  }
  $('jumlah').addEventListener('input', syncJumlah);

  function showErr(name, msg) { const f = document.querySelector(`[data-field="${name}"]`); if (!f) return; f.classList.add('invalid'); f.querySelector('.error-text').textContent = msg; }
  function clearErr(name) { const f = document.querySelector(`[data-field="${name}"]`); if (!f) return; f.classList.remove('invalid'); f.querySelector('.error-text').textContent = ''; }
  const FIELDS = ['tanggal', 'nama', 'keperluan', 'jumlah'];
  FIELDS.forEach((id) => $(id).addEventListener('input', () => clearErr(id)));

  function resetForm(keepNama) {
    const nama = $('nama').value;
    $('form').reset();
    $('tanggal').value = todayLocal();
    if (keepNama) $('nama').value = nama;
    syncJumlah();
    FIELDS.forEach(clearErr);
  }
  function showForm() { $('donePane').hidden = true; $('formPane').hidden = false; window.scrollTo({ top: 0 }); }
  function showDone(e, revisi) {
    lastEntry = e;
    $('dNomor').textContent = e.nomorSurat;
    $('dWaktu').textContent = fmtWaktu(e.waktu) + ' WIB';
    $('dNama').textContent = e.nama;
    $('dTanggal').textContent = fmtTanggal(e.tanggal);
    $('dJumlah').textContent = `${angka(e.jumlah)} lembar · ${rupiah(e.jumlah * HARGA)}`;
    $('dKeperluan').textContent = e.keperluan;
    $('doneBadge').textContent = revisi ? 'Revisi tersimpan' : 'Data tersimpan';
    $('doneTitle').textContent = revisi ? 'Perubahan Berhasil Disimpan!' : 'Terima Kasih Telah Mengisi Formulir!';
    $('formPane').hidden = true; $('donePane').hidden = false;
    window.scrollTo({ top: 0 });
  }
  function setEditing(e) {
    editing = e ? { kode: e.kode, kunci: e.kunci, nomorSurat: e.nomorSurat } : null;
    $('editBanner').hidden = !e;
    $('editNomor').textContent = e ? e.nomorSurat : '';
    $('submitBtn').textContent = e ? 'Simpan Perubahan' : 'Kirim';
  }

  $('reviseBtn').addEventListener('click', () => {
    if (!lastEntry) return;
    $('tanggal').value = lastEntry.tanggal; $('nama').value = lastEntry.nama;
    $('keperluan').value = lastEntry.keperluan; $('jumlah').value = lastEntry.jumlah;
    syncJumlah(); setEditing(lastEntry); note($('formNote'), '', ''); showForm();
    $('keperluan').focus();
  });
  $('newBtn').addEventListener('click', () => { setEditing(null); resetForm(true); note($('formNote'), '', ''); showForm(); });
  $('cancelEdit').addEventListener('click', () => { setEditing(null); resetForm(true); if (lastEntry) showDone(lastEntry, false); });
  function selectText(el) { try { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } catch { /* abaikan */ } }
  $('copyNomor').addEventListener('click', () => {
    const t = $('dNomor').textContent;
    const ok = () => { $('copyNomor').style.color = 'var(--ok)'; $('copyNomor').setAttribute('aria-label', 'Tersalin'); setTimeout(() => { $('copyNomor').style.color = ''; $('copyNomor').setAttribute('aria-label', 'Salin nomor surat'); }, 1500); };
    try { navigator.clipboard.writeText(t).then(ok, () => selectText($('dNomor'))); } catch { selectText($('dNomor')); }
  });

  function validate(d) {
    const e = {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.tanggal)) e.tanggal = 'Tanggal pengambilan wajib diisi';
    else if (d.tanggal > todayLocal()) e.tanggal = 'Tanggal tidak boleh di masa depan';
    if (d.nama.length < 2) e.nama = 'Nama wajib diisi';
    if (d.keperluan.length < 3) e.keperluan = 'Keperluan wajib diisi';
    if (!Number.isInteger(d.jumlah) || d.jumlah < 1 || d.jumlah > 1000) e.jumlah = 'Isi jumlah materai (angka 1 sampai 1000)';
    return e;
  }

  $('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (sending) return;
    FIELDS.forEach(clearErr);
    const d = { tanggal: $('tanggal').value, nama: $('nama').value.trim(), keperluan: $('keperluan').value.trim(), jumlah: Number($('jumlah').value) };
    const errs = validate(d);
    if (Object.keys(errs).length) {
      Object.entries(errs).forEach(([k, v]) => showErr(k, v));
      const first = document.querySelector('.field.invalid input, .field.invalid textarea'); if (first) first.focus();
      return;
    }
    sending = true;
    const btn = $('submitBtn'); btn.disabled = true; btn.textContent = 'Menyimpan...';
    const revisi = !!editing;
    try {
      const perangkat = await infoPerangkat();
      const payload = revisi ? Object.assign({ aksi: 'revisi', kode: editing.kode, kunci: editing.kunci }, d) : Object.assign({ aksi: 'baru' }, d);
      payload.perangkat = perangkat;
      const res = await kirim(payload);
      try { store() && store().setItem('materai.nama', d.nama); } catch { /* abaikan */ }
      note($('formNote'), '', '');
      setEditing(null);
      resetForm(true);
      showDone(res.data, revisi);
    } catch (e) {
      if (e.details) Object.entries(e.details).forEach(([k, v]) => showErr(k, v));
      note($('formNote'), 'err', e.message);
    } finally {
      sending = false; btn.disabled = false; btn.textContent = editing ? 'Simpan Perubahan' : 'Kirim';
    }
  });

  if (!cfg.scriptUrl) note($('formNote'), '', 'Mode uji: alamat penyimpanan belum diatur, form belum bisa mengirim.');
  syncJumlah();
})();
