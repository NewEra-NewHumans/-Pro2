# 视频工作台 Pro (v26.11.02) — AI Agent Unified Window Launcher (WinSta0\Default Single-Instance)
$ErrorActionPreference = "SilentlyContinue"
$h3Dir = $PSScriptRoot
$exePath = Join-Path $h3Dir "H3 Studio Pro.exe"

if (Test-Path -LiteralPath $exePath) {
    $extraArgs = if ($args.Count -gt 0) { " " + ($args -join " ") } else { "" }
    $proc = Get-Process -Name "H3 Studio Pro" -ErrorAction SilentlyContinue
    if (-not $proc) {
        $cmdLine = "`"$exePath`"$extraArgs"
        $wmiRes = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
            CommandLine      = $cmdLine
            CurrentDirectory = $h3Dir
        } -ErrorAction SilentlyContinue
        if (-not $wmiRes -or $wmiRes.ReturnValue -ne 0) {
            if ($args.Count -gt 0) {
                Start-Process -FilePath $exePath -WorkingDirectory $h3Dir -ArgumentList $args
            } else {
                Start-Process -FilePath $exePath -WorkingDirectory $h3Dir
            }
        }
        Start-Sleep -Milliseconds 600
    } else {
        if ($args.Count -gt 0) {
            Start-Process -FilePath $exePath -WorkingDirectory $h3Dir -ArgumentList $args
        } else {
            Start-Process -FilePath $exePath -WorkingDirectory $h3Dir
        }
    }
    Write-Output "视频工作台 Pro (26.11.02) window is active on desktop."
    exit 0
}
