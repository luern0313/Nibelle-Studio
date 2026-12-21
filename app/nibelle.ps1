$ErrorActionPreference='Stop'
$launcher = if ($env:OS -eq 'Windows_NT') {'cli/bin/windows-x64/nibelle.exe'} else {'cli/bin/nibelle'}
& (Join-Path $PSScriptRoot $launcher) @args
exit $LASTEXITCODE
