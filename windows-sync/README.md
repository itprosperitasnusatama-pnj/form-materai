# Sinkron Form Materai ke Windows Server

Menyalin data form (Google Sheet) ke folder di Windows Server secara otomatis.

## Pasang (sekali saja)
1. **Apps Script:** tempel `Code.gs` terbaru, lalu Deploy > Manage deployments > pensil > Version: New version > Deploy.
2. Di editor Apps Script pilih fungsi `buatTokenEkspor` > **Run**. Salin token dari Execution log.
3. Di server, salin folder ini ke misalnya `C:\Sinkron-Materai\`.
4. Salin `sinkron-materai.contoh.json` menjadi `sinkron-materai.json`, isi `token` dan `folder`.
5. Buka PowerShell **sebagai Administrator** di folder itu, jalankan:
   `powershell -ExecutionPolicy Bypass -File .\pasang-sinkron.ps1`

## Hasil
- `<folder>\Rekap-Materai.csv` selalu terbaru (buka di Excel).
- `<folder>\Arsip\` salinan harian (90 hari).
- `<folder>\Log\` catatan setiap sinkron.

Sinkron manual: `powershell -ExecutionPolicy Bypass -File .\sinkron-materai.ps1 -Verbose`
Hapus jadwal: `.\pasang-sinkron.ps1 -Hapus`
