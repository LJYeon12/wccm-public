$ErrorActionPreference = 'Stop'
$revision = '1a76570e833917d15817415a53c09ad61ab3203f'
$upstream = 'https://github.com/edwardkim/rhwp.git'
$frontend = Split-Path $PSScriptRoot -Parent
$workRoot = (Resolve-Path -LiteralPath $env:TEMP).Path
$publicationRoot = Join-Path $frontend '.vite/dist'
$runName = 'wccm-rhwp-' + [Guid]::NewGuid().ToString('N')
$work = Join-Path $workRoot $runName
$publication = Join-Path $publicationRoot $runName
$source = Join-Path $work 'source'
$studio = Join-Path $source 'rhwp-studio'
$staged = Join-Path $work 'editor'
$ready = Join-Path $publication 'editor'
$previous = Join-Path $publication 'previous'
$public = Join-Path $frontend 'public'
$destination = Join-Path $public 'editor'

function Invoke-Step([string]$Program, [string[]]$Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$Program failed with exit code $LASTEXITCODE."
    }
}

function Update-StudioSource([string]$Path, [string]$Pattern, [int]$ExpectedCount, [string]$Replacement = '') {
    $content = [IO.File]::ReadAllText($Path)
    if ([regex]::Matches($content, $Pattern).Count -ne $ExpectedCount) {
        throw "The pinned Studio source changed in $Path."
    }
    [IO.File]::WriteAllText($Path, [regex]::Replace($content, $Pattern, $Replacement))
}

function Assert-DirectChild([string]$Path, [string]$Parent) {
    $resolvedParent = (Resolve-Path -LiteralPath $Parent).Path
    $absolutePath = [IO.Path]::GetFullPath($Path)
    if ((Split-Path -Parent $absolutePath) -ne $resolvedParent) {
        throw "Studio build refused a path outside $resolvedParent."
    }
}

function Remove-BuildDirectory([string]$Path, [string]$Parent) {
    if (Test-Path -LiteralPath $Path) {
        $resolvedPath = (Resolve-Path -LiteralPath $Path).Path
        Assert-DirectChild $resolvedPath $Parent
        Remove-Item -LiteralPath $resolvedPath -Recurse -Force
    }
}

New-Item -ItemType Directory -Path $publicationRoot -Force | Out-Null
$lock = [IO.File]::Open((Join-Path $publicationRoot '.wccm-rhwp-build.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
$published = $false
try {
    New-Item -ItemType Directory -Path $source -Force | Out-Null

    # Fetch only blobs from the directories used by Studio and its iframe SDK.
    Invoke-Step git @('-C', $source, 'init', '--quiet')
    Invoke-Step git @('-C', $source, 'remote', 'add', 'origin', $upstream)
    Invoke-Step git @('-C', $source, '-c', 'protocol.version=2', 'fetch', '--quiet', '--depth', '1', '--filter=blob:none', 'origin', $revision)
    Invoke-Step git @('-C', $source, 'sparse-checkout', 'set', '--cone', 'rhwp-studio', 'npm/editor', 'npm/hwpctrl-ocx')
    Invoke-Step git @('-C', $source, 'checkout', '--quiet', '--detach', $revision)

    # The command search reads the registry, so remove the command as well as its other entry points.
    Update-StudioSource (Join-Path $studio 'index.html') '(?m)^.*data-cmd="edit:document-history".*\r?\n' 3
    Update-StudioSource (Join-Path $studio 'src/command/shortcut-map.ts') "(?m)^.*'edit:document-history'.*\r?\n" 1
    $editCommands = Join-Path $studio 'src/command/commands/edit.ts'
    Update-StudioSource $editCommands "(?ms)^  \{\r?\n    id: 'edit:document-history',\r?\n.*?^  \},\r?\n" 1
    Update-StudioSource $editCommands "(?m)^import \{ HistoryDialog \} from '@/ui/history-dialog';\r?\n" 1
    Update-StudioSource $editCommands '(?m)^/\*\*[^\r\n]*\*/\r?\nlet historyDialogInstance: HistoryDialog \| null = null;\r?\n' 1
    Update-StudioSource $editCommands '(?m)^[ \t]*if \(historyDialogInstance\?\.isOpen\(\)\) historyDialogInstance\.hide\(\);\r?\n' 1

    # Use the same document fonts as the preview and PDF. Studio defaults to Canvas2D.
    Copy-Item -LiteralPath (Join-Path $frontend 'src/editor/engine/document-fonts.ts') -Destination (Join-Path $studio 'src/core/document-fonts.ts')
    $studioMain = Join-Path $studio 'src/main.ts'
    Update-StudioSource $studioMain "import \{ loadWebFonts, resolveCanvasKitFontPlan \} from '@/core/font-loader';" 1 "import { resolveCanvasKitFontPlan } from '@/core/font-loader';`nimport { loadDocumentFonts } from '@/core/document-fonts';"
    Update-StudioSource $studioMain '(?m)^    await loadWebFonts\(\[\], undefined, extensionViewerSettings\);[^\r\n]*' 1 '    await loadDocumentFonts();'
    Update-StudioSource $studioMain '(?ms)^    if \(docInfo\.fontsUsed\?\.length\) \{\r?\n      await loadWebFonts\(docInfo\.fontsUsed,.*?^    \}' 1 '    await loadDocumentFonts(docInfo.fontsUsed);'

    Push-Location $frontend
    try {
        $coreEntry = Invoke-Step node @('-p', "require.resolve('@rhwp/core')")
    } finally {
        Pop-Location
    }
    $core = Split-Path $coreEntry -Parent
    $coreVersion = (Get-Content -LiteralPath (Join-Path $core 'package.json') -Raw | ConvertFrom-Json).version
    if ($coreVersion -ne '0.8.7') {
        throw "Expected @rhwp/core 0.8.7, found $coreVersion."
    }
    $wasm = Join-Path $source 'pkg'
    New-Item -ItemType Directory -Path $wasm | Out-Null
    foreach ($file in @('rhwp.js', 'rhwp.d.ts', 'rhwp_bg.wasm', 'rhwp_bg.wasm.d.ts')) {
        Copy-Item -LiteralPath (Join-Path $core $file) -Destination $wasm
    }

    # Disable service worker and manifest generation in the pinned configuration.
    $configPath = Join-Path $studio 'vite.config.ts'
    $config = [IO.File]::ReadAllText($configPath)
    $pwa = 'VitePWA({'
    if ([regex]::Matches($config, [regex]::Escape($pwa)).Count -ne 1) {
        throw 'Could not locate the pinned Studio PWA configuration.'
    }
    [IO.File]::WriteAllText($configPath, $config.Replace($pwa, "$pwa disable: true,"))

    Push-Location $studio
    try {
        Invoke-Step npm @('ci', '--workspaces=false', '--ignore-scripts', '--no-audit', '--no-fund')
        $env:RHWP_WITHOUT_HWPCTRL = '1'
        $env:RHWP_DISABLE_EXTERNAL_WEBFONTS = '1'
        $env:MSYS_NO_PATHCONV = '1'
        Invoke-Step node @('node_modules/typescript/bin/tsc')
        Invoke-Step node @('node_modules/vite/bin/vite.js', 'build', '--base', '/editor/', '--outDir', $staged)
    } finally {
        Pop-Location
    }

    $sdk = Join-Path $staged 'sdk'
    New-Item -ItemType Directory -Path $sdk | Out-Null
    foreach ($file in @('index.js', 'transport.js', 'document-agent-contract.js')) {
        Copy-Item -LiteralPath (Join-Path $source "npm/editor/$file") -Destination $sdk
    }
    Copy-Item -LiteralPath (Join-Path $source 'LICENSE') -Destination $staged
    Copy-Item -LiteralPath (Join-Path $source 'THIRD_PARTY_LICENSES.md') -Destination $staged

    $pwaFiles = Get-ChildItem -LiteralPath $staged -File -Recurse | Where-Object {
        $_.Name -match '^(?:sw\.js|registerSW\.js|manifest(?:\..+)?|workbox-.*\.js)$|\.webmanifest$'
    }
    if ($pwaFiles) {
        throw ('Unexpected Studio PWA output: ' + ($pwaFiles.Name -join ', '))
    }

    # Keep the publication directory on the frontend volume even when TEMP is on another drive.
    New-Item -ItemType Directory -Path $publication, $public -Force | Out-Null
    Assert-DirectChild $ready $publication
    Assert-DirectChild $previous $publication
    Assert-DirectChild $destination $public
    Copy-Item -LiteralPath $staged -Destination $ready -Recurse
    if (Test-Path -LiteralPath $destination) {
        [IO.Directory]::Move($destination, $previous)
    }
    try {
        [IO.Directory]::Move($ready, $destination)
        $published = $true
    } catch {
        if (Test-Path -LiteralPath $previous) {
            [IO.Directory]::Move($previous, $destination)
        }
        throw
    }
    Write-Output "Studio is ready at $destination"
} finally {
    try {
        Remove-BuildDirectory $work $workRoot
        if ($published -or !(Test-Path -LiteralPath $previous)) {
            Remove-BuildDirectory $publication $publicationRoot
        }
    } finally {
        $lock.Dispose()
    }
}
