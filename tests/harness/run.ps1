[CmdletBinding()]
param(
    [ValidateSet('Prepare', 'Check', 'SelfCheck')]
    [string]$Action = 'Check',
    [string]$Name
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$pythonCommand = Get-Command python.exe -ErrorAction SilentlyContinue
if ($pythonCommand -and $pythonCommand.Source -notmatch 'WindowsApps') {
    $behaviorPython = $pythonCommand.Source
} else {
    $pwshPath = (Get-Command pwsh.exe -ErrorAction Stop).Source
    $dependenciesPath = Split-Path (Split-Path (Split-Path $pwshPath -Parent) -Parent) -Parent
    $behaviorPython = Join-Path $dependenciesPath 'python\python.exe'
}
if (-not (Test-Path -LiteralPath $behaviorPython)) {
    throw 'Python runtime not found; do not install packages automatically.'
}
if ($Action -eq 'SelfCheck') {
    $behaviorArguments = @('-X', 'utf8', '-B', (Join-Path $PSScriptRoot 'test_runner.py'))
} else {
    if (-not $Name) { throw 'Specify a new run name for Prepare, or an existing name for Check.' }
    $behaviorArguments = @('-X', 'utf8', '-B', (Join-Path $PSScriptRoot 'run.py'), $Action.ToLowerInvariant(), '--name', $Name)
}
& $behaviorPython @behaviorArguments
exit $LASTEXITCODE

