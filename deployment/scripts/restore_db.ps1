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
if (-not (Test-Path -LiteralPath $BackupFile -PathType Leaf)) {
    throw "Yedek dosyası bulunamadı: $BackupFile"
}

Write-Host "[FactoryGuard] Veritabanı geri yükleniyor: $BackupFile -> $DbName" -ForegroundColor Yellow

$running = if (Get-Command docker -ErrorAction SilentlyContinue) {
    docker ps --filter "name=$ContainerName" --format "{{.Names}}" 2>$null
}
$psqlArgs = @("-X", "--single-transaction", "-v", "ON_ERROR_STOP=1", "-U", $DbUser, "-d", $DbName)
if ($running -eq $ContainerName) {
    $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
    Get-Content -LiteralPath $BackupFile -Raw -Encoding UTF8 | docker exec -i $ContainerName psql @psqlArgs
} elseif (Get-Command psql -ErrorAction SilentlyContinue) {
    psql -h 127.0.0.1 @psqlArgs -f $BackupFile
} else {
    throw "Ne çalışan '$ContainerName' Docker konteyneri ne de yerel 'psql' bulundu."
}
if ($LASTEXITCODE -ne 0) {
    throw "psql geri yüklemeyi tamamlayamadı (çıkış kodu $LASTEXITCODE): $DbName"
}

Write-Host "[FactoryGuard] Geri yükleme başarıyla tamamlandı." -ForegroundColor Green
