param([string]$Nib = (Join-Path (Split-Path -Parent $PSScriptRoot) $(if ($IsWindows -or $env:OS -eq 'Windows_NT') {'bin/windows-x64/nibelle.exe'} else {'bin/nibelle'})))

$ErrorActionPreference = 'Stop'
$cli = Get-Command $Nib -ErrorAction Stop
$sample = Join-Path (Split-Path -Parent $PSScriptRoot) 'assets/fringe-study.svg'
$work = Join-Path ([IO.Path]::GetTempPath()) ('nibelle-fringe-drift-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $work
Copy-Item -LiteralPath $sample -Destination (Join-Path $work 'main-arc.svg')

function Invoke-Nib {
    & $cli @args
    if ($LASTEXITCODE -ne 0) { throw "Nibelle 命令失败：$($args[0])" }
}

# 此样例的祖先组没有笔刷、柔边或透明度覆盖。仅在诊断副本上把该笔还原成普通等宽描边。
function Save-UniformStroke([xml]$drawing, [string]$destination) {
    $copy = $drawing.CloneNode($true)
    $edge = $copy.SelectSingleNode('//*[@id="lock-lower-edge"]')
    foreach ($attr in @($edge.Attributes)) {
        if ($attr.NamespaceURI -eq 'urn:nibelle:paint:2') { $null = $edge.RemoveAttributeNode($attr) }
    }
    $edge.SetAttribute('stroke', '#46342f')
    $edge.SetAttribute('stroke-width', '1')
    $copy.Save((Join-Path $work $destination))
}

Push-Location -LiteralPath $work
try {
    [xml]$good = Get-Content -Raw -Encoding utf8 -LiteralPath 'main-arc.svg'
    $drift = $good.CloneNode($true)
    $edge = $drift.SelectSingleNode('//*[@id="lock-lower-edge"]')
    $arc = $edge.GetAttribute('d')
    $detour = $arc.Replace('C30 28 59 50', 'C54.75 55.5 34.5 44')
    if ($arc -ceq $detour) { throw '样例的主弧已变更，请重新选择对照用的控制柄。' }
    $edge.SetAttribute('d', $detour)
    $drift.Save((Join-Path $work 'drift.svg'))
    Save-UniformStroke $good 'main-uniform.svg'
    Save-UniformStroke $drift 'drift-uniform.svg'

    $roi = 6, 4, 108, 64
    Invoke-Nib render main-arc.svg --out reference.png
    Invoke-Nib compare reference.png drift.svg --region @roi --ink --out diagnose
    Invoke-Nib render main-uniform.svg --layer lock-lower-edge --out main-uniform.png
    Invoke-Nib render drift-uniform.svg --layer lock-lower-edge --out drift-uniform.png
    Invoke-Nib compare main-uniform.png drift-uniform.png --region @roi --out centerlines
    Invoke-Nib compare reference.png main-arc.svg --region @roi --previous drift.svg --ink --out verify
} finally {
    Pop-Location
}
Write-Output $work
