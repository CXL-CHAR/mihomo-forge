# 冒烟测试：运行 MihomoForge.exe --smoke 并等待其退出
# 用法：pwsh -File desktop/smoke.ps1 [-Exe <exe 路径>]
#
# 说明：MihomoForge 是 WinExe（GUI 子系统），PowerShell 直接执行 .\MihomoForge.exe --smoke
# 不会等待进程结束，也来不及收集标准输出。这里用 Start-Process -Wait + 重定向，
# 才能可靠拿到 [smoke] 输出与退出码。

param(
    [string]$Exe = (Join-Path $PSScriptRoot 'publish\MihomoForge.exe')
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path $Exe)) {
    throw "未找到 $Exe，请先运行 pwsh -File desktop/publish.ps1"
}

$stdout = Join-Path $env:TEMP ("mihomo-forge-smoke-" + [guid]::NewGuid().ToString('N') + ".out.txt")
$stderr = [IO.Path]::ChangeExtension($stdout, '.err.txt')

try {
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $process = Start-Process -FilePath $Exe -ArgumentList '--smoke' -Wait -PassThru `
        -RedirectStandardOutput $stdout -RedirectStandardError $stderr
    $sw.Stop()

    Get-Content $stdout -ErrorAction SilentlyContinue | ForEach-Object { $_ }
    if ((Get-Item $stderr -ErrorAction SilentlyContinue)?.Length -gt 0) {
        Write-Host "--- stderr ---" -ForegroundColor Yellow
        Get-Content $stderr
    }

    Write-Host ("退出码：{0}（耗时 {1:N1} 秒）" -f $process.ExitCode, $sw.Elapsed.TotalSeconds) `
        -ForegroundColor ($(if ($process.ExitCode -eq 0) { 'Green' } else { 'Red' }))
    exit $process.ExitCode
}
finally {
    Remove-Item $stdout, $stderr -ErrorAction SilentlyContinue
}
