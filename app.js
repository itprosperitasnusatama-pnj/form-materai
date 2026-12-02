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
      const payload = revisi ? Object.assign({ aksi: 'revisi', kode: editing.kode, kunci: editing.kunci }, d) : Object.assign({ aksi: 'baru' }, d);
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
