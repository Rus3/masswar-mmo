$ErrorActionPreference = 'Continue'
$tests = @('grid','branches','tiers','combat','world_bounds','doors','coins','death','walls','wall_motion','buildings','bots','bots_v2','worms','migration','builder_bots','upgrade','building_layers')
$pass = 0
$fail = 0
$out = @()
foreach ($t in $tests) {
  $proc = Start-Process -FilePath "node" -ArgumentList "tests/$t.js" -NoNewWindow -PassThru -Wait -RedirectStandardOutput "tmp_$t.txt" -RedirectStandardError "tmp_$t.err.txt"
  $code = $proc.ExitCode
  if ($code -eq 0) {
    $pass++
    $out += "PASS tests/$t.js"
  } else {
    $fail++
    $out += "FAIL tests/$t.js (exit=$code)"
  }
}
$out | ForEach-Object { Write-Host $_ }
Write-Host "=== PASS: $pass / FAIL: $fail ==="
Get-ChildItem tmp_*.err.txt | Remove-Item -ErrorAction SilentlyContinue
Get-ChildItem tmp_*.txt | Remove-Item -ErrorAction SilentlyContinue
