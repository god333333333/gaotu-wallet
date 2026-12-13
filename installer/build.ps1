# Builds GAOTU-Wallet-Setup.exe with the C# compiler that ships with Windows.
# Usage:  powershell -ExecutionPolicy Bypass -File installer\build.ps1 [-Out <folder>]
param([string]$Out = (Join-Path $PSScriptRoot '..\dist'))
$ErrorActionPreference = 'Stop'
$fw = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$csc = Join-Path $fw 'csc.exe'
if (-not (Test-Path $csc)) { throw 'The .NET Framework 4 compiler (csc.exe) was not found.' }
$root = Resolve-Path (Join-Path $PSScriptRoot '..')
New-Item -ItemType Directory -Force $Out | Out-Null
$exe = Join-Path $Out 'GAOTU-Wallet-Setup.exe'
$refs = 'WPF\PresentationFramework.dll', 'WPF\PresentationCore.dll', 'WPF\WindowsBase.dll', 'System.Xaml.dll',
        'System.IO.Compression.dll', 'System.IO.Compression.FileSystem.dll', 'System.Windows.Forms.dll', 'System.Drawing.dll'
$a = @('/nologo', '/target:winexe', '/optimize+', '/platform:x64', "/out:$exe",
       "/win32icon:$(Join-Path $root 'build\icon.ico')",
       "/resource:$(Join-Path $root 'build\icon.png'),logo.png")
$a += 400, 500, 600, 700 | ForEach-Object { "/resource:$(Join-Path $PSScriptRoot "fonts\Inter-$_.ttf"),Inter-$_.ttf" }
$a += $refs | ForEach-Object { "/reference:$(Join-Path $fw $_)" }
$a += (Join-Path $PSScriptRoot 'Setup.cs')
& $csc @a
if ($LASTEXITCODE -ne 0) { throw 'Compile failed.' }
"Built $exe ($([math]::Round((Get-Item $exe).Length / 1KB)) KB)"
