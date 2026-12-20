# 工作流控制台（Windows）。由根目录「启动_工作流控制台.bat」调用。
# 也可以直接带参数跑某一项：workflow_console.ps1 -Action studio|deploy|login|test|status|export|shortcut|vram|snapshot
# 中文菜单写在这里而不是 .bat 里：cmd 读 UTF-8 中文 .bat 会解析错，表现就是双击后一闪而过、没反应。
param([string]$Action = "")

$ErrorActionPreference = "Continue"
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
$env:PYTHONUTF8 = "1"
$env:PYTHONIOENCODING = "utf-8"

$Root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "..\..")).Path
Set-Location -LiteralPath $Root

function Find-Python {
    foreach ($cand in @("python", "py")) {
        $cmd = Get-Command $cand -ErrorAction SilentlyContinue
        if ($cmd) {
            $ok = & $cand -c "import sys; print(sys.version_info >= (3, 8))" 2>$null
            if ($ok -eq "True") { return $cand }
        }
    }
    return $null
}

function Invoke-Py {
    param([string[]]$PyArgs)
    $py = Find-Python
    if (-not $py) {
        Write-Host "没有找到 Python 3.8 以上版本。请先安装 Python（安装时勾选 Add Python to PATH），再重新打开这个控制台。" -ForegroundColor Red
        return
    }
    Run-Native $py $PyArgs
}

# 用 Start-Process -NoNewWindow 直接接管当前窗口：输出不被 PowerShell 截走，向导里的提问也能正常显示和输入
function Run-Native {
    param([string]$Exe, [string[]]$ArgList)
    $quoted = @($ArgList | ForEach-Object { if ($_ -match '[\s"]') { '"' + ($_ -replace '"', '\"') + '"' } else { $_ } })
    $p = Start-Process -FilePath $Exe -ArgumentList $quoted -NoNewWindow -Wait -PassThru -WorkingDirectory $Root
    if ($p.ExitCode -ne 0) {
        Write-Host "（这一步返回了错误代码 $($p.ExitCode)，上面的提示就是原因）" -ForegroundColor Yellow
    }
}

function Pause-Back { Read-Host "按回车返回菜单" | Out-Null }

function Start-Studio {
    $ps1 = Join-Path $Root "core\H3批量生成器\open_h3_window.ps1"
    if (-not (Test-Path -LiteralPath $ps1)) {
        Write-Host "找不到 $ps1" -ForegroundColor Red
        return
    }
    Run-Native "powershell.exe" @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $ps1)
}

function Run-FirstTest {
    $dir = Join-Path $Root "workspace_data\scenes_json"
    $scenes = @(Get-ChildItem -LiteralPath $dir -Filter "scene_*.json" -File -ErrorAction SilentlyContinue | Sort-Object Name)
    if ($scenes.Count -eq 0) {
        Write-Host "workspace_data\scenes_json 里还没有 scene_*.json，先拆镜生成场次配置。" -ForegroundColor Yellow
        return
    }
    Write-Host "可以测试的场次："
    for ($i = 0; $i -lt $scenes.Count; $i++) { Write-Host ("  {0}. {1}" -f ($i + 1), $scenes[$i].Name) }
    $pick = Read-Host "输入编号后回车（直接回车 = 1）"
    if ([string]::IsNullOrWhiteSpace($pick)) { $pick = "1" }
    $n = 0
    if (-not [int]::TryParse($pick, [ref]$n) -or $n -lt 1 -or $n -gt $scenes.Count) {
        Write-Host "没有这个编号。" -ForegroundColor Yellow
        return
    }
    Write-Host "只生图 + 裁切，不写 Google 文档：$($scenes[$n - 1].Name)"
    Invoke-Py @("core\workflow_runner.py", "--run", $scenes[$n - 1].FullName, "--step", "gen")
}

function Clear-Vram {
    $vram = Join-Path $Root "core\scripts\清理显存.bat"
    Run-Native "cmd.exe" @("/c", $vram)
}

function Do-Action([string]$a) {
    switch ($a) {
        "studio"   { Start-Studio; $script:CloseAfter = $true }
        "deploy"   { Invoke-Py @("core\bootstrap_setup.py", "--interactive") }
        "login"    { Invoke-Py @("core\bootstrap_setup.py", "--login-browsers") }
        "test"     { Run-FirstTest }
        "status"   { Invoke-Py @("core\pipeline.py", "status") }
        "export"   { Invoke-Py @("core\export_release.py") }
        "shortcut" { Invoke-Py @("core\bootstrap_setup.py", "--create-shortcut") }
        "vram"     { Clear-Vram }
        "snapshot" { Run-Native "cmd.exe" @("/c", (Join-Path $Root "core\scripts\保存版本快照.bat")) }
        default    { Write-Host "不认识的选项：$a" -ForegroundColor Yellow }
    }
}

$script:CloseAfter = $false

if ($Action) {
    Do-Action $Action
    if ($Action -ne "studio") { Pause-Back }
    exit 0
}

$menu = [ordered]@{
    "1" = @("studio",   "打开 视频工作台 Pro")
    "2" = @("status",   "查看每部剧做到哪一步了")
    "3" = @("deploy",   "首次部署向导（新电脑第一次用）")
    "4" = @("login",    "只打开浏览器登录账号（Grok / ChatGPT / Google 文档）")
    "5" = @("test",     "第一场九宫格生图测试（只生图 + 裁切）")
    "6" = @("export",   "导出给同事的纯净分享包（自动去掉账号和个人数据）")
    "7" = @("shortcut", "在桌面创建 视频工作台 Pro 快捷方式")
    "8" = @("vram",     "清理显存（卸载 Ollama 模型）")
    "9" = @("snapshot", "保存版本快照（Git，改技能前后各存一次，改坏了能找回）")
}

while ($true) {
    Clear-Host
    Write-Host "================================================================"
    Write-Host "  短剧 AI 工作流 · 控制台"
    Write-Host "  位置：$Root"
    Write-Host "================================================================"
    foreach ($k in $menu.Keys) { Write-Host ("  [{0}] {1}" -f $k, $menu[$k][1]) }
    Write-Host "  [0] 退出"
    Write-Host "================================================================"
    $choice = Read-Host "输入数字后回车"
    if ($choice -eq "0") { break }
    if (-not $menu.Contains($choice)) { continue }
    Write-Host ""
    Do-Action $menu[$choice][0]
    if ($script:CloseAfter) { break }
    Write-Host ""
    Pause-Back
}
