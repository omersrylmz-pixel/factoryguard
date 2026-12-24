<#
.SYNOPSIS
  FactoryGuard Lite PostgreSQL Veritabanı Yedekleme Betiği (Docker Compose veya Yerel pg_dump)
.EXAMPLE
  .\deployment\scripts\backup_db.ps1 -OutputDir .\backups
#>
param(
    [string]$OutputDir = ".\backups",
    [string]$ContainerName = "deployment-postgres-1",
    [string]$DbUser = "factoryguard",
    [string]$DbName = "factoryguard"
)

$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
$Timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$BackupFile = Join-Path $OutputDir "factoryguard_${DbName}_${Timestamp}.sql"
$PendingFile = "$BackupFile.$([guid]::NewGuid().ToString('N')).partial"

Write-Host "[FactoryGuard] Veritabanı yedeği başlatılıyor: $BackupFile" -ForegroundColor Cyan

try {
    $running = if (Get-Command docker -ErrorAction SilentlyContinue) {
        docker ps --filter "name=$ContainerName" --format "{{.Names}}" 2>$null
    }
    if ($running -eq $ContainerName) {
        docker exec $ContainerName pg_dump -U $DbUser -d $DbName --clean --if-exists --no-owner > $PendingFile
    } elseif (Get-Command pg_dump -ErrorAction SilentlyContinue) {
        pg_dump -h 127.0.0.1 -U $DbUser -d $DbName --clean --if-exists --no-owner -f $PendingFile
    } else {
        throw "Ne çalışan '$ContainerName' Docker konteyneri ne de yerel 'pg_dump' bulundu."
    }
    if ($LASTEXITCODE -ne 0) {
        throw "pg_dump başarısız (çıkış kodu $LASTEXITCODE): $BackupFile"
    }
    $SizeBytes = (Get-Item -LiteralPath $PendingFile).Length
    if ($SizeBytes -eq 0) {
        throw "Yedek dosyası boş üretildi: $BackupFile"
    }
    Move-Item -LiteralPath $PendingFile -Destination $BackupFile
} finally {
    if (Test-Path -LiteralPath $PendingFile) {
        Remove-Item -LiteralPath $PendingFile
    }
}
$SizeKb = [Math]::Round($SizeBytes / 1KB, 1)
Write-Host "[FactoryGuard] Yedek başarıyla tamamlandı ($SizeKb KB): $BackupFile" -ForegroundColor Green
