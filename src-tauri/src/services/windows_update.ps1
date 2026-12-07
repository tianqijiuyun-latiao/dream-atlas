$ErrorActionPreference = 'Stop'

$Source = $env:DA_UPDATE_SOURCE
$Target = $env:DA_UPDATE_TARGET
$StagedDir = $env:DA_UPDATE_STAGED_DIR
$LogPath = $env:DA_UPDATE_LOG_PATH
$HostProcessId = 0
$TargetOld = $null
$BackupReady = $false
$ExtractDir = $null

function Write-UpdateLog {
    param([string]$Message)
    if ([string]::IsNullOrWhiteSpace($LogPath)) { return }
    try {
        $ts = Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff'
        Add-Content -LiteralPath $LogPath -Value "[$ts] $Message" -Encoding UTF8
    } catch {}
}

function Restore-OldExecutable {
    try {
        if ($BackupReady -and (Test-Path -LiteralPath $TargetOld -PathType Leaf)) {
            if (Test-Path -LiteralPath $Target -PathType Leaf) {
                Remove-Item -LiteralPath $Target -Force
            }
            Move-Item -LiteralPath $TargetOld -Destination $Target -Force
            Write-UpdateLog "rolled back previous executable to $Target"
        }
        return $true
    } catch {
        Write-UpdateLog ("rollback failed: " + $_.Exception.Message)
        return $false
    }
}

try {
    foreach ($req in @($Source, $Target)) {
        if ([string]::IsNullOrWhiteSpace($req)) {
            throw 'missing required DA_UPDATE_SOURCE or DA_UPDATE_TARGET env'
        }
    }
    if (-not [int]::TryParse($env:DA_UPDATE_PID, [ref]$HostProcessId) -or $HostProcessId -le 0) {
        throw 'invalid DA_UPDATE_PID'
    }
    if (-not (Test-Path -LiteralPath $Source -PathType Leaf)) {
        throw "staged update file not found: $Source"
    }

    $TargetDir = [IO.Path]::GetDirectoryName($Target)
    $TargetFileName = [IO.Path]::GetFileName($Target)
    $TargetOld = "$Target.old"

    Write-UpdateLog "updater starting; pid=$HostProcessId target=$Target source=$Source"

    # Wait up to 35s for host process to exit cleanly
    for ($i = 0; $i -lt 140; $i++) {
        $proc = Get-Process -Id $HostProcessId -ErrorAction SilentlyContinue
        if ($null -eq $proc) { break }
        Start-Sleep -Milliseconds 250
    }

    # Ensure target executable handle is unlocked by OS before swapping
    $unlocked = $false
    for ($j = 0; $j -lt 40; $j++) {
        try {
            $fs = [IO.File]::Open($Target, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
            $fs.Close()
            $fs.Dispose()
            $unlocked = $true
            break
        } catch {
            Start-Sleep -Milliseconds 250
        }
    }
    if (-not $unlocked -and (Test-Path -LiteralPath $Target -PathType Leaf)) {
        throw "target executable remained locked: $Target"
    }

    # Extract portable zip or locate raw exe
    $NewExePath = $null
    if ($Source.EndsWith('.zip', [StringComparison]::OrdinalIgnoreCase)) {
        $ExtractDir = Join-Path $env:TEMP ("da_unpack_" + $HostProcessId + "_" + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
        New-Item -ItemType Directory -Force -Path $ExtractDir | Out-Null
        Expand-Archive -LiteralPath $Source -DestinationPath $ExtractDir -Force
        $candidates = @(Get-ChildItem -LiteralPath $ExtractDir -Recurse -File | Where-Object { $_.Extension -ieq '.exe' })
        if ($candidates.Count -eq 0) {
            throw 'no .exe found inside portable zip'
        }
        $exact = @($candidates | Where-Object { [string]::Equals($_.Name, $TargetFileName, [StringComparison]::OrdinalIgnoreCase) })
        if ($exact.Count -eq 1) {
            $NewExePath = $exact[0].FullName
        } else {
            $named = @($candidates | Where-Object { $_.Name -match '^(Dream-Atlas|dream-atlas)' })
            if ($named.Count -ge 1) {
                $NewExePath = $named[0].FullName
            } else {
                $NewExePath = $candidates[0].FullName
            }
        }
    } else {
        $NewExePath = $Source
    }

    if (-not (Test-Path -LiteralPath $NewExePath -PathType Leaf)) {
        throw "resolved new executable missing: $NewExePath"
    }

    if (Test-Path -LiteralPath $TargetOld -PathType Leaf) {
        Remove-Item -LiteralPath $TargetOld -Force
    }
    if (Test-Path -LiteralPath $Target -PathType Leaf) {
        Move-Item -LiteralPath $Target -Destination $TargetOld -Force
        $BackupReady = $true
    }

    Copy-Item -LiteralPath $NewExePath -Destination $Target -Force
    if (-not (Test-Path -LiteralPath $Target -PathType Leaf)) {
        throw "failed to write replacement executable to $Target"
    }

    Write-UpdateLog "replaced executable cleanly at $Target; launching updated app"
    Start-Process -FilePath $Target -WorkingDirectory $TargetDir | Out-Null

    if ($ExtractDir -and (Test-Path -LiteralPath $ExtractDir)) {
        Remove-Item -LiteralPath $ExtractDir -Recurse -Force -ErrorAction SilentlyContinue
    }
    if ($StagedDir -and (Test-Path -LiteralPath $StagedDir)) {
        Remove-Item -LiteralPath $StagedDir -Recurse -Force -ErrorAction SilentlyContinue
    }
} catch {
    Write-UpdateLog ("update failed: " + $_.Exception.Message)
    $restored = Restore-OldExecutable
    if ($restored -and (Test-Path -LiteralPath $Target -PathType Leaf)) {
        try {
            Start-Process -FilePath $Target -WorkingDirectory ([IO.Path]::GetDirectoryName($Target)) | Out-Null
        } catch {}
    }
    if ($ExtractDir -and (Test-Path -LiteralPath $ExtractDir)) {
        Remove-Item -LiteralPath $ExtractDir -Recurse -Force -ErrorAction SilentlyContinue
    }
    exit 1
}
