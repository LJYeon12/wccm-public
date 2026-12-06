[CmdletBinding()]
param(
    [string]$CurrentPath = (Join-Path $PSScriptRoot '..\..\..\..\.dev\current.md'),
    [switch]$Outline,
    [switch]$SelfCheck,
    [switch]$Ready,
    [switch]$Lanes
)
$ErrorActionPreference = 'Stop'
# lane worktree(<원래 폴더>\.lanes\<lane>)에는 .dev가 없으므로 원래 폴더의 .dev를 읽습니다(2026-11-15 병렬 lane).
if (-not $PSBoundParameters.ContainsKey('CurrentPath') -and -not (Test-Path -LiteralPath $CurrentPath)) {
    $full = [IO.Path]::GetFullPath($CurrentPath)
    $marker = [IO.Path]::DirectorySeparatorChar + '.lanes' + [IO.Path]::DirectorySeparatorChar
    $at = $full.IndexOf($marker, [StringComparison]::OrdinalIgnoreCase)
    if ($at -ge 0) { $CurrentPath = Join-Path $full.Substring(0, $at) '.dev\current.md' }
}
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$pythonCommand = Get-Command python.exe -ErrorAction SilentlyContinue
if ($pythonCommand -and $pythonCommand.Source -notmatch 'WindowsApps') {
    $treePython = $pythonCommand.Source
} else {
    $pwshPath = (Get-Command pwsh.exe -ErrorAction Stop).Source
    $dependenciesPath = Split-Path (Split-Path (Split-Path $pwshPath -Parent) -Parent) -Parent
    $treePython = Join-Path $dependenciesPath 'python\python.exe'
}
if (-not (Test-Path -LiteralPath $treePython)) { throw 'Python runtime not found; do not install packages automatically.' }
$treeArguments = @('-X', 'utf8', '-B', (Join-Path $PSScriptRoot 'check_tree.py'), $CurrentPath)
if ($Outline) { $treeArguments += '--outline' }
if ($SelfCheck) { $treeArguments += '--self-check' }
if ($Ready) { $treeArguments += '--ready' }
if ($Lanes) { $treeArguments += '--lanes' }
& $treePython @treeArguments
exit $LASTEXITCODE
