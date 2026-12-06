$ErrorActionPreference = 'Stop'
$buildScript = Join-Path $PSScriptRoot '../../scripts/build-editor.ps1'
$initialTemp = $env:TEMP
$cases = @('temp root', 'cone checkout', 'sw.js', 'manifest.webmanifest', 'registerSW.js')
$failures = @()

foreach ($testCase in $cases) {
    $sandbox = Join-Path $initialTemp ('wccm-editor-test-' + [Guid]::NewGuid().ToString('N'))
    $frontend = Join-Path $sandbox 'frontend'
    $env:TEMP = Join-Path $sandbox 'temp'
    $scripts = Join-Path $frontend 'scripts'
    $core = Join-Path $sandbox 'core'
    $output = Join-Path $frontend 'public/editor'
    $oldIndex = Join-Path $output 'index.html'
    $fake = @{ Source = ''; Cone = $false; Artifact = '' }
    if ($testCase -in @('sw.js', 'manifest.webmanifest', 'registerSW.js')) {
        $fake.Artifact = $testCase
    }

    function git {
        $fake.Source = $args[1]
        if ($args[2] -eq 'sparse-checkout') { $fake.Cone = $args -contains '--cone' }
        if ($args[2] -eq 'checkout') {
            $stubStudio = Join-Path $fake.Source 'rhwp-studio'
            $stubSdk = Join-Path $fake.Source 'npm/editor'
            New-Item -ItemType Directory -Force $stubStudio, $stubSdk | Out-Null
            Set-Content -LiteralPath (Join-Path $stubStudio 'vite.config.ts') -Value 'VitePWA({});'
            foreach ($file in @('index.js', 'transport.js', 'document-agent-contract.js')) {
                Set-Content -LiteralPath (Join-Path $stubSdk $file) -Value 'export {};'
            }
            foreach ($file in @('LICENSE', 'THIRD_PARTY_LICENSES.md')) {
                Set-Content -LiteralPath (Join-Path $fake.Source $file) -Value 'Synthetic license.'
            }
        }
        $global:LASTEXITCODE = 0
    }

    function node {
        if ($args[0] -eq '-p') {
            Write-Output (Join-Path $core 'rhwp.js')
        } elseif ($args[1] -eq 'build') {
            $target = $args[[array]::IndexOf($args, '--outDir') + 1]
            New-Item -ItemType Directory -Force $target | Out-Null
            Set-Content -LiteralPath (Join-Path $target 'index.html') -Value 'Synthetic build.'
            if ($fake.Artifact) {
                Set-Content -LiteralPath (Join-Path $target $fake.Artifact) -Value 'Synthetic PWA file.'
            }
        }
        $global:LASTEXITCODE = 0
    }

    function npm { $global:LASTEXITCODE = 0 }

    try {
        New-Item -ItemType Directory -Force $scripts, $env:TEMP, $core, $output | Out-Null
        $scriptCopy = Join-Path $scripts 'build-editor.ps1'
        Copy-Item -LiteralPath $buildScript -Destination $scriptCopy
        Set-Content -LiteralPath $oldIndex -Value 'Existing output.'
        Set-Content -LiteralPath (Join-Path $core 'package.json') -Value '{"version":"0.8.7"}'
        foreach ($file in @('rhwp.js', 'rhwp.d.ts', 'rhwp_bg.wasm', 'rhwp_bg.wasm.d.ts')) {
            Set-Content -LiteralPath (Join-Path $core $file) -Value 'Synthetic WASM file.'
        }

        if ($fake.Artifact) {
            $failure = $null
            try { & $scriptCopy | Out-Null } catch { $failure = $_ }
            if (!$failure -or $failure.Exception.Message -notmatch [regex]::Escape($fake.Artifact)) {
                throw "The build did not reject $($fake.Artifact)."
            }
            if ((Get-Content -LiteralPath $oldIndex) -ne 'Existing output.') {
                throw 'The invalid build replaced the existing output.'
            }
        } else {
            & $scriptCopy | Out-Null
            if ($testCase -eq 'temp root' -and
                !$fake.Source.StartsWith($env:TEMP + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
                throw 'The source checkout was outside TEMP.'
            }
            if ($testCase -eq 'cone checkout' -and !$fake.Cone) {
                throw 'Sparse checkout did not explicitly select cone mode.'
            }
            if ((Get-Content -LiteralPath $oldIndex) -ne 'Synthetic build.') {
                throw 'The build did not publish its output.'
            }
        }
        Write-Output "PASS $testCase"
    } catch {
        $failures += "$testCase - $($_.Exception.Message)"
    } finally {
        $env:TEMP = $initialTemp
        if (Test-Path -LiteralPath $sandbox) {
            $resolved = (Resolve-Path -LiteralPath $sandbox).Path
            $tempRoot = (Resolve-Path -LiteralPath $initialTemp).Path
            if ((Split-Path -Parent $resolved) -ne $tempRoot) {
                throw 'Test cleanup refused a path outside TEMP.'
            }
            Remove-Item -LiteralPath $resolved -Recurse -Force
        }
    }
}
if ($failures.Count) { throw ($failures -join [Environment]::NewLine) }
