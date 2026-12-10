$ErrorActionPreference='Stop'
if ($args.Count -and $args[0] -in @('render','inspect','pack','check','swatch','capabilities')) {
    $launcher = if ($env:OS -eq 'Windows_NT') {'cli/bin/nibsvg.cmd'} else {'cli/bin/nibsvg'}
    & (Join-Path $PSScriptRoot $launcher) @args
    exit $LASTEXITCODE
}
$python='python'
$localPython=Join-Path $PSScriptRoot '.venv/Scripts/python.exe'
if (-not $env:VIRTUAL_ENV -and (Test-Path -LiteralPath $localPython -PathType Leaf)) {
    $python=$localPython
}
& $python -B (Join-Path $PSScriptRoot 'nibsvg.py') @args
exit $LASTEXITCODE
