<#
.SYNOPSIS
  Memasang jadwal sinkron Form Materai di Task Scheduler (jalankan sebagai Administrator).

.PARAMETER Menit
  Selang sinkron dalam menit (default 15).

.PARAMETER Hapus
  Menghapus jadwal yang sudah terpasang.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\pasang-sinkron.ps1
  powershell -ExecutionPolicy Bypass -File .\pasang-sinkron.ps1 -Menit 5
  powershell -ExecutionPolicy Bypass -File .\pasang-sinkron.ps1 -Hapus
#>
[CmdletBinding()]
param(
    [ValidateRange(1, 1440)][int]$Menit = 15,
    [string]$NamaTugas = 'Sinkron Form Materai',
    [switch]$Hapus
)
$ErrorActionPreference = 'Stop'

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Write-Host 'Jalankan PowerShell sebagai Administrator (klik kanan > Run as administrator).' -ForegroundColor Red; exit 1 }

if ($Hapus) {
    if (Get-ScheduledTask -TaskName $NamaTugas -ErrorAction SilentlyContinue) {
        Unregister-ScheduledTask -TaskName $NamaTugas -Confirm:$false
        Write-Host "Jadwal '$NamaTugas' dihapus." -ForegroundColor Green
    } else { Write-Host "Jadwal '$NamaTugas' tidak ditemukan." -ForegroundColor Yellow }
    exit 0
}

$skrip  = Join-Path $PSScriptRoot 'sinkron-materai.ps1'
$config = Join-Path $PSScriptRoot 'sinkron-materai.json'
if (-not (Test-Path -LiteralPath $skrip))  { Write-Host "Tidak menemukan $skrip" -ForegroundColor Red; exit 2 }
if (-not (Test-Path -LiteralPath $config)) {
    Write-Host "Belum ada $config. Salin sinkron-materai.contoh.json menjadi sinkron-materai.json lalu isi token-nya." -ForegroundColor Red; exit 2
}

# Uji sekali dulu supaya kesalahan konfigurasi ketahuan sekarang, bukan diam-diam di jadwal.
Write-Host 'Menguji sinkron pertama...' -ForegroundColor Cyan
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $skrip -Config $config
if ($LASTEXITCODE -ne 0) { Write-Host "Uji sinkron gagal (kode $LASTEXITCODE). Perbaiki dulu sebelum memasang jadwal." -ForegroundColor Red; exit 3 }

# File konfigurasi berisi token: batasi akses hanya untuk Administrators dan SYSTEM.
& icacls.exe $config /inheritance:r /grant:r 'Administrators:F' 'SYSTEM:F' | Out-Null

$aksi    = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$skrip`" -Config `"$config`"" -WorkingDirectory $PSScriptRoot
$pemicu  = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes $Menit)
$atur    = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -RestartCount 2 -RestartInterval (New-TimeSpan -Minutes 1)
$akun    = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
Register-ScheduledTask -TaskName $NamaTugas -Action $aksi -Trigger $pemicu -Settings $atur -Principal $akun -Description 'Menyalin data Form Pengambilan Materai dari Google Sheet ke server.' -Force | Out-Null

Write-Host "Jadwal '$NamaTugas' terpasang: tiap $Menit menit, berjalan sebagai SYSTEM." -ForegroundColor Green
