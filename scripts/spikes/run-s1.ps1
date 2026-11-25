# Spike S1 runner. Uses a portable Deno 2.1.10 in %TEMP%\deno-spike (no global install, no PATH change).
# Never contacts Supabase. Network use: example.com, cloudflare-dns.com (public), loopback test servers.
$ErrorActionPreference = 'Stop'
$ver = '2.1.10'
$dir = Join-Path $env:TEMP 'deno-spike'
$deno = Join-Path $dir 'deno.exe'
if (-not (Test-Path $deno)) {
  New-Item -ItemType Directory -Force $dir | Out-Null
  $zip = Join-Path $dir 'deno.zip'
  $ProgressPreference = 'SilentlyContinue'
  Invoke-WebRequest "https://github.com/denoland/deno/releases/download/v$ver/deno-x86_64-pc-windows-msvc.zip" -OutFile $zip
  Expand-Archive $zip $dir -Force
}
& $deno --version
$probeDir = Join-Path $PSScriptRoot '..\..\supabase\functions\_spikes\ssrf-probe' | Resolve-Path
Push-Location $probeDir
try {
  Write-Host '== deno test (classifier + pinned client, loopback servers) =='
  & $deno test --allow-net=127.0.0.1,example.com,cloudflare-dns.com --ignore=tls_live_test.ts --reporter=pretty .
  Write-Host '== TLS hostname/SNI/certificate tests (public hosts: example.com, *.badssl.com) =='
  & $deno test --allow-net tls_live_test.ts
  Write-Host '== live probe (capabilities, DNS, DoH, pinned HTTPS GET, TLS negative tests) =='
  & $deno run --allow-net --no-prompt run_local.ts
} finally { Pop-Location }
