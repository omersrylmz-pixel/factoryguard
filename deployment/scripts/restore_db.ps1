<#
.SYNOPSIS
  FactoryGuard Lite PostgreSQL Veritabanı Geri Yükleme (Restore) Betiği
.EXAMPLE
  .\deployment\scripts\restore_db.ps1 -BackupFile .\backups\factoryguard_factoryguard_20261212_030000.sql
#>
param(
    [Parameter(Mandatory = $true)]
    [string]$BackupFile,
    [string]$ContainerName = "deployment-postgres-1",
    [string]$DbUser = "factoryguard",
    [string]$DbName = "factoryguard"
)

$ErrorActionPreference = "Stop"
if (-not (Test-Path $BackupFile)) {
    throw "Yedek dosyası bulunamadı: $BackupFile"
}

Write-Host "[FactoryGuard] Veritabanı geri yükleniyor: $BackupFile -> $DbName" -ForegroundColor Yellow

$running = docker ps --filter "name=$ContainerName" --format "{{.Names}}" 2>$null
if ($running -eq $ContainerName) {
    Get-Content -Raw $BackupFile | docker exec -i $ContainerName psql -v ON_ERROR_STOP=1 -U $DbUser -d $DbName
} elseif (Get-Command psql -ErrorAction SilentlyContinue) {
    psql -v ON_ERROR_STOP=1 -h 127.0.0.1 -U $DbUser -d $DbName -f $BackupFile
} else {
    throw "Ne çalışan '$ContainerName' Docker konteyneri ne de yerel 'psql' bulundu."
}

Write-Host "[FactoryGuard] Geri yükleme başarıyla tamamlandı." -ForegroundColor Green
