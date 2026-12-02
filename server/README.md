# Server Form Materai di Windows Server

Form (GitHub Pages) mengirim data langsung ke Windows Server lewat Cloudflare Tunnel:

```
HP / laptop  ->  https://api-materai.prosperitasnusatama.com  ->  Cloudflare Tunnel  ->  Windows Server (localhost:8080)  ->  D:\DataMaterai
```

Tidak ada port router yang dibuka. Server hanya mendengar di `127.0.0.1`, jadi tidak bisa diakses langsung dari luar.

## A. Pasang server (sekitar 10 menit)

1. Pasang **Node.js LTS** (22.13 atau lebih baru) dari https://nodejs.org di Windows Server.
2. Salin folder `server` ini ke server, misalnya `C:\FormMaterai\server\`.
3. Buka PowerShell **sebagai Administrator** di folder itu, jalankan:
   ```
   powershell -ExecutionPolicy Bypass -File .\pasang-server.ps1
   ```
   Skrip membuat `config.json` (folder data default `D:\DataMaterai`), memasang tugas otomatis
   yang jalan setiap server menyala, lalu menguji `http://localhost:8080/api/health`.
   Catat **token admin** yang muncul.

## B. Cloudflare Tunnel (sekali saja)

> **Penting sebelum langkah 1:** memindahkan domain ke Cloudflare berarti DNS `prosperitasnusatama.com`
> dikelola Cloudflare. Pastikan semua record lama (website, email/MX, dll.) ikut tersalin,
> supaya website dan email kantor tidak putus.

1. Daftar/login di https://dash.cloudflare.com > **Add a domain** > `prosperitasnusatama.com` > paket **Free**.
   Periksa daftar record DNS hasil pindaian, samakan dengan DNS yang sekarang, lalu ganti
   nameserver di tempat beli domain ke dua nameserver yang diberikan Cloudflare. Tunggu status **Active**.
2. Menu **Zero Trust** > **Networks** > **Tunnels** > **Create a tunnel** > pilih **Cloudflared** > nama `server-materai`.
3. Pilih **Windows**, unduh dan pasang `cloudflared` di Windows Server, lalu jalankan perintah yang
   ditampilkan di PowerShell Administrator:
   ```
   cloudflared.exe service install <token-dari-halaman-itu>
   ```
   Ini memasang tunnel sebagai Windows Service. Tidak ada login akun Cloudflare di server.
4. Tab **Public Hostname** > **Add**:
   - Subdomain: `api-materai`
   - Domain: `prosperitasnusatama.com`
   - Service: `HTTP` + `localhost:8080`
5. Uji dari HP: buka `https://api-materai.prosperitasnusatama.com/api/health`. Harus muncul `"ok":true`.

## Uji cepat tanpa domain (sementara)

1. Unduh `cloudflared-windows-amd64.exe` dari https://github.com/cloudflare/cloudflared/releases/latest
2. Di PowerShell (folder tempat file itu): `.\cloudflared-windows-amd64.exe tunnel --url http://localhost:8080`
3. Salin alamat `https://....trycloudflare.com` yang muncul, kirim ke Help Desk IT untuk dipasang di `config.js`.
   Jendela harus tetap terbuka. Alamat berganti setiap dijalankan ulang, jadi ini hanya untuk uji.

## Siapa yang boleh mengisi

| Dari mana | Hasil |
|---|---|
| Jaringan kantor (IP publik sama dengan server, termasuk HP di WiFi kantor) | Form langsung terbuka lewat link |
| Luar kantor, scan QR dengan `kodeQr` yang benar | Form terbuka |
| Luar kantor tanpa QR / link disalin | Ditolak |

Atur di `config.json`: `ipKantor` (default `["auto"]` = IP publik server terdeteksi otomatis, bisa ditambah IP kantor lain),
`kodeQr` (kosong = luar kantor tidak bisa sama sekali), `hanyaKantor` (`false` = semua orang boleh).

## C. Arahkan form ke server

Di `config.js` repo `form-materai`, isi:
```js
apiUrl: 'https://api-materai.prosperitasnusatama.com/api/pengambilan',
```
Selama `apiUrl` kosong, form tetap mengirim ke Google Sheet.

## Data di server

| Lokasi | Isi |
|---|---|
| `D:\DataMaterai\Rekap-Materai.csv` | Rekap terbaru, diperbarui setiap ada kiriman. Buka di Excel |
| `D:\DataMaterai\materai.db` | Database utama (SQLite) |
| `D:\DataMaterai\logs\` | Log harian |

Kolom rekap: Nomor Surat, Tanggal Pengambilan, Nama, Keperluan, Jumlah, Waktu Kirim, Perangkat, User Agent.

Unduh rekap lewat web (butuh token admin):
```
Invoke-WebRequest https://api-materai.prosperitasnusatama.com/api/pengambilan.csv -Headers @{ 'X-Admin-Token' = '<token>' } -OutFile rekap.csv
```

Nomor surat lanjut per tahun mulai `001/PNJ-MTR/<bulan>/<tahun>`. Kalau perlu melanjutkan
nomor dari Google Sheet, kabari Help Desk IT sebelum `apiUrl` diisi.

## Perawatan

- Hentikan/hapus tugas otomatis: `.\pasang-server.ps1 -Hapus` (data tidak terhapus).
- Jalankan manual untuk cek masalah: `node server.js --config config.json --verbose`.
- Backup cukup salin folder `D:\DataMaterai` (sebaiknya saat server dihentikan, atau salin `materai.db` beserta file `-wal`).
