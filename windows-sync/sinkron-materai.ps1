<#
.SYNOPSIS
  Menyalin data Form Pengambilan Materai dari Google Sheet ke Windows Server.

.DESCRIPTION
  Mengambil CSV dari Apps Script (aksi=ekspor), memvalidasinya, lalu menyimpan:
    <Folder>\Rekap-Materai.csv                 (selalu versi terbaru, siap dibuka di Excel)
    <Folder>\Arsip\Rekap-Materai-yyyyMMdd.csv   (salinan harian, disimpan sesuai SimpanHari)
    <Folder>\Log\sinkron-yyyyMM.log             (catatan setiap sinkron)
  File lama hanya diganti bila unduhan valid, jadi data di server tidak pernah tertimpa data rusak.

.PARAMETER Config
  Lokasi file konfigurasi JSON. Default: sinkron-materai.json di folder skrip ini.

.PARAMETER Url / Token / Folder / SimpanHari
  Menimpa nilai dari file konfigurasi.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\sinkron-materai.ps1 -Verbose
#>
[CmdletBinding()]
param(
    [string]$Config = (Join-Path $PSScriptRoot 'sinkron-materai.json'),
    [string]$Url,
    [string]$Token,
    [string]$Folder,
    [int]$SimpanHari = -1,
    [int]$TimeoutDetik = 60,
    [int]$Ulang = 3
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$HeaderWajib = 'Nomor Surat'
$script:LogFile = $null

function Tulis-Log {
    param([string]$Pesan, [ValidateSet('INFO', 'WARN', 'ERROR')][string]$Level = 'INFO')
    $baris = '{0} [{1}] {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Pesan
    if ($script:LogFile) { Add-Content -LiteralPath $script:LogFile -Value $baris -Encoding UTF8 }
    switch ($Level) {
        'ERROR' { Write-Host $baris -ForegroundColor Red }
        'WARN'  { Write-Host $baris -ForegroundColor Yellow }
        default { Write-Verbose $baris }
    }
}

# ---------- konfigurasi ----------
$cfg = @{}
if (Test-Path -LiteralPath $Config) {
    try {
        $json = Get-Content -LiteralPath $Config -Raw -Encoding UTF8 | ConvertFrom-Json
        foreach ($p in $json.PSObject.Properties) { $cfg[$p.Name] = $p.Value }
    } catch {
        Write-Host "Konfigurasi tidak bisa dibaca ($Config): $($_.Exception.Message)" -ForegroundColor Red
        exit 2
    }
}
if (-not $Url)    { $Url    = $cfg['url'] }
if (-not $Token)  { $Token  = $cfg['token'] }
if (-not $Folder) { $Folder = if ($cfg['folder']) { $cfg['folder'] } else { 'C:\DataMaterai' } }
if ($SimpanHari -lt 0) { $SimpanHari = if ($cfg['simpanHari']) { [int]$cfg['simpanHari'] } else { 90 } }

$kurang = @()
if (-not $Url)   { $kurang += 'url' }
if (-not $Token) { $kurang += 'token' }
if ($kurang.Count) {
    Write-Host "Konfigurasi belum lengkap: $($kurang -join ', '). Isi di $Config" -ForegroundColor Red
    exit 2
}
if ($Url -notmatch '^https://script\.google\.com/macros/s/[\w-]+/exec$') {
    Write-Host "Alamat url tidak dikenali sebagai Web App Apps Script: $Url" -ForegroundColor Red
    exit 2
}

# ---------- folder ----------
try {
    $dirArsip = Join-Path $Folder 'Arsip'
    $dirLog   = Join-Path $Folder 'Log'
    foreach ($d in @($Folder, $dirArsip, $dirLog)) {
        if (-not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Path $d -Force | Out-Null }
    }
    $script:LogFile = Join-Path $dirLog ('sinkron-{0}.log' -f (Get-Date -Format 'yyyyMM'))
} catch {
    Write-Host "Folder data tidak bisa dibuat ($Folder): $($_.Exception.Message)" -ForegroundColor Red
    exit 3
}

# ---------- unduh ----------
$alamat = '{0}?aksi=ekspor&token={1}' -f $Url, [Uri]::EscapeDataString($Token)
$isi = $null
for ($i = 1; $i -le $Ulang; $i++) {
    try {
        Tulis-Log "Mengunduh data (percobaan $i dari $Ulang)"
        $resp = Invoke-WebRequest -Uri $alamat -UseBasicParsing -TimeoutSec $TimeoutDetik -MaximumRedirection 5
        $bytes = $resp.RawContentStream.ToArray()
        $isi = [Text.Encoding]::UTF8.GetString($bytes).TrimStart([char]0xFEFF)
        break
    } catch {
        Tulis-Log "Gagal mengunduh: $($_.Exception.Message)" 'WARN'
        if ($i -lt $Ulang) { Start-Sleep -Seconds ([math]::Pow(2, $i) * 5) }
    }
}
if ($null -eq $isi) { Tulis-Log 'Sinkron gagal: server Google tidak bisa dihubungi.' 'ERROR'; exit 4 }

# ---------- validasi ----------
if ($isi.TrimStart().StartsWith('{')) {
    $pesan = try { ($isi | ConvertFrom-Json).pesan } catch { $isi.Substring(0, [math]::Min(200, $isi.Length)) }
    Tulis-Log "Sinkron ditolak Apps Script: $pesan" 'ERROR'; exit 5
}
if (-not $isi.StartsWith($HeaderWajib)) {
    Tulis-Log ('Isi unduhan bukan data materai (awal: {0})' -f $isi.Substring(0, [math]::Min(80, $isi.Length))) 'ERROR'; exit 5
}
try { $baris = @($isi | ConvertFrom-Csv) } catch { Tulis-Log "CSV tidak valid: $($_.Exception.Message)" 'ERROR'; exit 5 }
$jumlahBaru = $baris.Count

$target = Join-Path $Folder 'Rekap-Materai.csv'
if (Test-Path -LiteralPath $target) {
    try {
        $jumlahLama = @(Import-Csv -LiteralPath $target -Encoding UTF8 -UseCulture).Count
        if ($jumlahBaru -lt $jumlahLama) {
            Tulis-Log "Perhatian: jumlah data turun dari $jumlahLama ke $jumlahBaru (mungkin ada baris dihapus di Sheet). Versi lama tetap ada di Arsip." 'WARN'
        }
    } catch { Tulis-Log "File lama tidak bisa dibaca untuk perbandingan: $($_.Exception.Message)" 'WARN' }
}

# ---------- simpan (tulis ke file sementara lalu ganti, supaya tidak setengah jadi) ----------
$utf8Bom = New-Object System.Text.UTF8Encoding($true)
$sementara = "$target.tmp"
try {
    # Simpan memakai pemisah daftar Windows (Indonesia biasanya ";") supaya kolom langsung rapi di Excel.
    if ($jumlahBaru -gt 0) {
        $baris | Export-Csv -LiteralPath $sementara -NoTypeInformation -Encoding UTF8 -UseCulture
    } else {
        $sep = (Get-Culture).TextInfo.ListSeparator
        $judul = ($isi -split "`r?`n")[0] -split ','
        [IO.File]::WriteAllText($sementara, ((($judul | ForEach-Object { '"' + $_ + '"' }) -join $sep) + "`r`n"), $utf8Bom)
    }
    Move-Item -LiteralPath $sementara -Destination $target -Force
    $arsip = Join-Path $dirArsip ('Rekap-Materai-{0}.csv' -f (Get-Date -Format 'yyyyMMdd'))
    Copy-Item -LiteralPath $target -Destination $arsip -Force
} catch {
    Tulis-Log "Gagal menyimpan file (mungkin sedang dibuka di Excel): $($_.Exception.Message)" 'ERROR'
    if (Test-Path -LiteralPath $sementara) { Remove-Item -LiteralPath $sementara -Force -ErrorAction SilentlyContinue }
    exit 6
}

# ---------- bersihkan arsip lama ----------
if ($SimpanHari -gt 0) {
    $batas = (Get-Date).AddDays(-$SimpanHari)
    Get-ChildItem -LiteralPath $dirArsip -Filter 'Rekap-Materai-*.csv' |
        Where-Object { $_.LastWriteTime -lt $batas } |
        ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force; Tulis-Log "Arsip lama dihapus: $($_.Name)" }
}

Tulis-Log "Sinkron berhasil: $jumlahBaru data tersimpan di $target"
Write-Host "Sinkron berhasil: $jumlahBaru data -> $target" -ForegroundColor Green
exit 0
