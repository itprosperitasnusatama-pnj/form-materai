# Form Pengambilan Materai (GitHub Pages, testing)

Form internal PT Prosperitas Nusatama Jaya. Halaman di GitHub Pages, data tersimpan di Google Sheet lewat Google Apps Script.

## Pasang penyimpanan (sekali saja)

1. Buat Google Sheet baru, misalnya **Rekap Pengambilan Materai**.
2. Buka **Extensions > Apps Script**, hapus isi `Code.gs`, tempel isi `apps-script/Code.gs`, lalu simpan.
3. Klik **Deploy > New deployment**, pilih jenis **Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**
4. Klik **Deploy**, izinkan akses, lalu salin **Web app URL** (berakhiran `/exec`).
5. Tempel URL itu ke `scriptUrl` di `config.js`, lalu commit.

Sheet **Pengambilan** dibuat otomatis saat kiriman pertama. Kolom **Kunci Revisi** disembunyikan; jangan dihapus karena dipakai untuk fitur Revisi Data.

## Format nomor surat

`001/PNJ-MTR/XII/2026`: nomor urut per tahun, kode perusahaan, bulan Romawi, tahun dari tanggal pengambilan. Urutan disimpan di Script Properties (`urut_2026`, dst.).

## Catatan

- Versi ini untuk uji coba. Siapa pun yang punya link bisa mengirim isian.
- Versi produksi (Windows Server + jaringan internal) ada di folder `server/` proyek.
