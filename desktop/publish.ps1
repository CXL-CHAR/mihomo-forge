# 发布 Mihomo Forge 桌面版（Windows x64 单文件 exe）
# 用法：pwsh -File desktop/publish.ps1

$ErrorActionPreference = 'Stop'

$desktop = Split-Path -Parent $MyInvocation.MyCommand.Path
$project = Join-Path $desktop 'MihomoForge.Desktop.csproj'
$output = Join-Path $desktop 'publish'

Write-Host "发布: $project" -ForegroundColor Cyan
dotnet publish $project -c Release -r win-x64 --self-contained false -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -o $output
if ($LASTEXITCODE -ne 0) {
    throw "dotnet publish 失败（exit $LASTEXITCODE）"
}

$exe = Join-Path $output 'MihomoForge.exe'
if (-not (Test-Path $exe)) {
    throw "未找到产物：$exe"
}

$file = Get-Item $exe

# WebView2 NuGet 会把 XML 文档一起复制到 publish；删除它们，保持发布目录只有一个 exe。
Get-ChildItem $output -Filter '*.xml' -File -ErrorAction SilentlyContinue | Remove-Item -Force

"产物：{0}" -f $file.FullName
"大小：{0:N1} MB（{1:N0} 字节）" -f ($file.Length / 1MB), $file.Length
