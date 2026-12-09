$ErrorActionPreference='Stop'
. (Join-Path (Split-Path $PSScriptRoot -Parent) 'Office maintenance functions.ps1')
function Assert([bool]$Value,$Message) { if (!$Value) { throw $Message } }
$fixture=Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString('N'))
try {
    $settings=Get-Content -Raw -LiteralPath (Join-Path (Split-Path $PSScriptRoot -Parent) 'office-settings.example.json') | ConvertFrom-Json
    Import-OfficeMaintenanceSettings $settings
    Assert ($healthUrl -eq 'https://tracker.office.example:8443/login') 'Unexpected sign-in URL.'
    Assert ($officePrefix -eq '192.0.2.' -and $firewallSubnets -contains '192.0.2.0/24') 'Adapter and firewall must use the configured network.'
    $settings.runtimeFolder='..\outside'
    $blocked=$false
    try { Import-OfficeMaintenanceSettings $settings } catch { $blocked=$true }
    Assert $blocked 'Invalid runtime folder accepted.'
    $stage="$fixture\stage"; $backup="$fixture\previous"
    foreach ($d in $fixture,$stage,$backup) { [IO.Directory]::CreateDirectory($d)|Out-Null }
    foreach ($u in $units) { [IO.File]::WriteAllText("$fixture\$u",'old'); [IO.File]::WriteAllText("$stage\$u",'new') }
    # Exercise every interruption point in the eight-move transaction.
    for ($stop=0;$stop -le 8;$stop++) {
        $step=0
        foreach ($u in $units) {
            if ($step++ -lt $stop) { Move-OfficeUnit $fixture $backup $u $fixture }
            if ($step++ -lt $stop) { Move-OfficeUnit $stage $fixture $u $fixture }
        }
        Restore-OfficeUnits $fixture $stage $backup
        foreach ($u in $units) {
            Assert ([IO.File]::ReadAllText("$fixture\$u") -eq 'old') 'Previous component was not restored.'
            Assert ([IO.File]::ReadAllText("$stage\$u") -eq 'new') 'Staged component was lost.'
        }
    }
    $blocked=$false
    try { Move-OfficeUnit $fixture ([IO.Path]::GetTempPath()) 'php' $fixture } catch { $blocked=$true }
    Assert $blocked 'Unscoped destination permitted.'
    $blocked=$false
    try { Move-OfficeUnit $fixture $stage '..\outside' $fixture } catch { $blocked=$true }
    Assert $blocked 'Unscoped unit permitted.'
    $digest=(Get-FileHash "$fixture\php.zip").Hash
    Assert (Test-Digest "$fixture\php.zip" $digest) 'Expected hash failed.'
    Assert (!(Test-Digest "$fixture\php.zip" ('0'*64))) 'Wrong hash accepted.'
    Assert (Test-EligibleOpenSSL '3.5.9' '3.5.10') 'Tracked patch should be eligible.'
    Assert (!(Test-EligibleOpenSSL '3.5.9' '3.5.9')) 'Unpatched build accepted.'
    Assert (!(Test-EligibleOpenSSL '3.5.12' '3.5.10')) 'Downgrade accepted.'
    Assert (!(Test-EligibleOpenSSL '3.5.9' '3.6.0')) 'Unreviewed release line accepted.'
    function Get-ScheduledTask { param($TaskPath,$TaskName,$ErrorAction); [pscustomobject]@{State=if($TaskName -eq $ocrTask){'Ready'}elseif($TaskName -eq $webTask){'Running'}else{'Disabled'}} }
    $started=[Collections.Generic.List[string]]::new()
    function Start-ScheduledTask { param($TaskPath,$TaskName); $started.Add($TaskName) }
    Start-OfficeTasks | Out-Null
    Assert ($started.Count -eq 1 -and $started[0] -eq $ocrTask) 'Repair must start only a ready task.'
    Write-Output 'Passed repair, update eligibility, rollback at nine interruption points, path guards and checksum checks.'
} finally {
    if (Test-Path -LiteralPath $fixture) { Remove-OfficeScratch $fixture ([IO.Path]::GetTempPath().TrimEnd('\')) }
}
