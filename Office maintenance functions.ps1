# Office Windows x64 runtime maintenance. Loaded by the Maintenance window.
$cache = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'VoucherTrackerMaintenance'
$webTask = 'Voucher Tracker - Apache'
$ocrTask = 'Voucher Tracker - Amount reader'
$nameTask = 'Voucher Tracker - Local discovery'
$minimum = [version]'3.5.10'
$units = @('apache','php','apache.zip','php.zip')

function Import-OfficeMaintenanceSettings($Settings) {
    if ($Settings.runtimeFolder -notmatch '^VoucherTrackerRuntime-\d{8}$' -or
        $Settings.verifierFolder -notmatch '^VoucherBootCheck-\d{8}$' -or
        [string]::IsNullOrWhiteSpace($Settings.wifiProfile)) { throw 'Check the runtime folder, verifier folder and private Wi-Fi profile in office-settings.json.' }
    foreach ($hostName in $Settings.officeHostname,$Settings.discoveryHostname) {
        if ([string]::IsNullOrWhiteSpace($hostName) -or [uri]::CheckHostName($hostName) -ne 'Dns') { throw 'Use DNS hostnames without a scheme, path or port in office-settings.json.' }
    }
    $network=[Net.IPAddress]::None
    if ($Settings.officeNetwork -notmatch '^(\d{1,3}\.\d{1,3}\.\d{1,3}\.0)/24$' -or
        ![Net.IPAddress]::TryParse($Matches[1],[ref]$network) -or ($network.ToString()+'/24') -ne $Settings.officeNetwork) { throw 'The office network must be a canonical IPv4 /24 network address.' }
    $script:runtime=Join-Path ([Environment]::GetFolderPath('ProgramFiles')) $Settings.runtimeFolder
    $script:smokeFolder=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) $Settings.verifierFolder
    $script:healthUrl='https://'+$Settings.officeHostname+':8443/login'
    $script:discoveryUrl='https://'+$Settings.discoveryHostname+':8443/login'
    $script:wifiProfile=$Settings.wifiProfile
    $script:officePrefix=$network.ToString().Substring(0,$network.ToString().LastIndexOf('.')+1)
    $script:firewallSubnets=@($Settings.officeNetwork, ($network.ToString()+'/255.255.255.0'))
}

function Get-OfficeDownload([string]$Url, [string]$File) {
    $argsList = @('--proto','=https','--proto-redir','=https','--fail','--silent','--show-error','--location','--connect-timeout','8','--max-time','90','--max-filesize','134217728')
    if ($File) { $argsList += @('--output',$File) }
    $result = & "$env:SystemRoot\System32\curl.exe" @argsList $Url
    if ($LASTEXITCODE) { throw "Publisher download failed ($LASTEXITCODE). Check the internet connection and try again." }
    if (!$File) { return ($result -join [Environment]::NewLine) }
}

function Get-OfficeCatalog {
    $site = 'https://www.apachelounge.com'
    $page = Get-OfficeDownload "$site/download/"
    $match = [regex]::Match($page,'(?i)href="(/download/VS18/binaries/httpd-2\.4\.\d+-\d{6}-Win64-VS18\.zip)"')
    if (!$match.Success) { throw 'The Apache publisher listing changed. Review the Win64 VS18 release manually.' }
    $apacheUrl = $site + $match.Groups[1].Value
    $checksums = Get-OfficeDownload ($apacheUrl+'.txt')
    $name = [IO.Path]::GetFileName($apacheUrl)
    $digest = [regex]::Match($checksums, ('(?im)^SHA256-Checksum for:\s*'+[regex]::Escape($name)+':\s*([a-f0-9]{64})\s*$'))
    $index = Get-OfficeDownload 'https://downloads.php.net/~windows/releases/releases.json' | ConvertFrom-Json
    $php = $index.'8.5'.'ts-vs17-x64'.zip
    if (!$digest.Success -or $php.path -cnotmatch '^php-8\.5\.\d+-Win32-vs17-x64\.zip$' -or $php.sha256 -notmatch '^[0-9a-f]{64}$') { throw 'A publisher checksum or supported package is missing.' }
    return @{
        apache = @{Name=$name; Url=$apacheUrl; Hash=$digest.Groups[1].Value}
        php = @{Name=$php.path; Url=('https://downloads.php.net/~windows/releases/'+$php.path); Hash=$php.sha256}
    }
}

function Test-Digest($Path,$Hash) {
    return ((Test-Path -LiteralPath $Path -PathType Leaf) -and (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -eq $Hash)
}

function Get-SslVersion($Folder,$Unit) {
    $lib = if ($Unit -eq 'apache') { "$Folder\Apache24\bin" } else { $Folder }
    $versions = foreach ($file in 'libssl-3-x64.dll','libcrypto-3-x64.dll') {
        $v = (Get-Item -LiteralPath "$lib\$file").VersionInfo.ProductVersion
        if ($v -notmatch '^(\d+\.\d+\.\d+)(?:\.\d+)?(?:\s.*)?$') { throw "Unrecognized $Unit OpenSSL version: $v" }
        [version]$Matches[1]
    }
    if ($versions[0] -ne $versions[1]) { throw "$Unit has mismatched OpenSSL libraries." }
    return $versions[0]
}

function Test-EligibleOpenSSL([version]$Installed,[version]$Candidate) {
    # The tracked fix is verified for the 3.5 maintenance line.
    return ($Candidate.Major -eq 3 -and $Candidate.Minor -eq 5 -and $Candidate -ge $minimum -and $Candidate -ge $Installed)
}

function Expand-OfficeZip($Zip,$Destination) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    if (Test-Path -LiteralPath $Destination) { throw 'Staging requires a new directory.' }
    [IO.Compression.ZipFile]::ExtractToDirectory($Zip,$Destination)
}

function Get-OfficeCandidates {
    $catalog = Get-OfficeCatalog
    $messages = @()
    $changed = $false
    $eligible = $true
    [IO.Directory]::CreateDirectory($cache) | Out-Null
    foreach ($u in 'apache','php') {
        $item = $catalog[$u]
        $current = Get-SslVersion "$runtime\$u" $u
        if (Test-Digest "$runtime\$u.zip" $item.Hash) {
            $candidate = $current
        } else {
            $changed = $true
            $zip = Join-Path $cache ($item.Hash+'.zip')
            if (!(Test-Digest $zip $item.Hash)) {
                $tmp = Join-Path $cache ([guid]::NewGuid().ToString('N')+'.tmp')
                try {
                    Get-OfficeDownload $item.Url $tmp
                    if (!(Test-Digest $tmp $item.Hash)) { throw "$u checksum mismatch. Discarded download." }
                    [IO.File]::Copy($tmp,$zip,$true)
                } finally { if ([IO.File]::Exists($tmp)) { [IO.File]::Delete($tmp) } }
            }
            $preview = Join-Path $cache ([guid]::NewGuid().ToString('N'))
            try {
                Expand-OfficeZip $zip $preview
                $candidate = Get-SslVersion $preview $u
            } finally { Remove-OfficeScratch $preview $cache }
        }
        if (!(Test-EligibleOpenSSL $current $candidate)) { $eligible=$false }
        $messages += "$($item.Name) - installed OpenSSL $current, publisher build $candidate."
    }
    return [pscustomobject]@{Ready=($changed -and $eligible); Messages=$messages; Apache=$catalog.apache.Hash; Php=$catalog.php.Hash}
}

function Remove-OfficeScratch($Folder,$Parent) {
    $target=[IO.Path]::GetFullPath($Folder)
    if ([IO.Path]::GetDirectoryName($target) -ine [IO.Path]::GetFullPath($Parent) -or [IO.Path]::GetFileName($target) -notmatch '^[a-f0-9]{32}$') { throw 'Unexpected scratch directory.' }
    if (Test-Path -LiteralPath $target) {
        if ((Get-Item -LiteralPath $target).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected scratch link.' }
        Remove-Item -LiteralPath $target -Recurse -Force
    }
}

function Test-OfficeLogin([string]$Url) {
    $body = & "$env:SystemRoot\System32\curl.exe" --noproxy '*' --ssl-revoke-best-effort --max-time 7 --silent --write-out '\n%{http_code}' $Url
    return ($LASTEXITCODE -eq 0 -and @($body)[-1] -eq '200' -and ($body -join ' ') -match 'type="password"')
}

function Get-OfficeStatus {
    foreach ($n in $webTask,$ocrTask,$nameTask) {
        $t=Get-ScheduledTask -TaskPath '\' -TaskName $n -ErrorAction SilentlyContinue
        if ($t) { "$n - $($t.State)" } else { "$n - missing or unavailable" }
    }
    foreach ($url in $healthUrl,$discoveryUrl) {
        if (Test-OfficeLogin $url) { "$url - sign-in page OK" } else { "$url - could not verify sign-in. Check the address, certificate and Wi-Fi." }
    }
    foreach ($u in 'apache','php') { "$u - OpenSSL $(Get-SslVersion "$runtime\$u" $u)" }
}

function Start-OfficeTasks {
    foreach ($n in $webTask,$ocrTask,$nameTask) {
        $t=Get-ScheduledTask -TaskPath '\' -TaskName $n -ErrorAction Stop
        if ($t.State -eq 'Ready') {
            Start-ScheduledTask -TaskPath '\' -TaskName $n
            "Start requested for $n."
        } else { "$n - $($t.State)." }
    }
}

function Move-OfficeUnit($From,$To,$Unit,$Root) {
    if ($Unit -notin $units) { throw 'Unexpected runtime component.' }
    $rootPath=[IO.Path]::GetFullPath($Root)
    foreach ($folder in $From,$To) {
        $path=[IO.Path]::GetFullPath($folder)
        if ($path -ine $rootPath -and !$path.StartsWith($rootPath+'\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Move outside runtime.' }
        for ($dir=[IO.DirectoryInfo]$path; $dir -and $dir.FullName.Length -ge $rootPath.Length; $dir=$dir.Parent) {
            if ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected linked runtime directory.' }
        }
    }
    $src=Join-Path $From $Unit
    $dst=Join-Path $To $Unit
    if ((Get-Item -LiteralPath $src).Attributes -band [IO.FileAttributes]::ReparsePoint -or (Test-Path -LiteralPath $dst)) { throw 'Runtime component changed during switch.' }
    Move-Item -LiteralPath $src -Destination $dst -ErrorAction Stop
}

function Restore-OfficeUnits($Root,$Stage,$Backup) {
    foreach ($u in $units) {
        if (Test-Path -LiteralPath "$Backup\$u") {
            if (Test-Path -LiteralPath "$Root\$u") { Move-OfficeUnit $Root $Stage $u $Root }
            Move-OfficeUnit $Backup $Root $u $Root
        }
    }
}

function Assert-OfficeTasks {
    foreach ($n in $webTask,$ocrTask) {
        $t=Get-ScheduledTask -TaskPath '\' -TaskName $n
        $exe=if ($n -eq $webTask) { "$runtime\apache\Apache24\bin\httpd.exe" } else { "$runtime\php\php.exe" }
        if ($t.Actions.Count -ne 1 -or $t.Actions.Execute -ine $exe -or $t.Principal.RunLevel -ne 'Limited' -or $t.Principal.UserId -match '(?i)SYSTEM|LOCAL SERVICE|NETWORK SERVICE|S-1-5-(18|19|20)$') { throw "Unexpected task identity or executable for $n." }
    }
}

function Suspend-OfficeTasks {
    foreach ($n in $webTask,$ocrTask) { Disable-ScheduledTask -TaskPath '\' -TaskName $n | Out-Null; Stop-ScheduledTask -TaskPath '\' -TaskName $n }
    for ($i=0;$i -lt 40;$i++) {
        $busy=@(Get-CimInstance Win32_Process -Filter "Name='httpd.exe' OR Name='php.exe'" | Where-Object { $_.ExecutablePath -ieq "$runtime\apache\Apache24\bin\httpd.exe" -or $_.ExecutablePath -ieq "$runtime\php\php.exe" })
        if (!$busy.Count) { return }
        Start-Sleep -Milliseconds 250
    }
    throw 'A runtime process is still in use.'
}

function Resume-OfficeTasks {
    foreach ($n in $webTask,$ocrTask) { Enable-ScheduledTask -TaskPath '\' -TaskName $n | Out-Null; Start-ScheduledTask -TaskPath '\' -TaskName $n }
}

function Assert-StockRuntime($Unit) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive=[IO.Compression.ZipFile]::OpenRead("$runtime\$Unit.zip")
    try {
        $base=(Get-Item -LiteralPath "$runtime\$Unit").FullName
        $known=@{}
        foreach ($entry in $archive.Entries) { if ($entry.Name) { $known[$entry.FullName.Replace('/','\')]=$entry } }
        foreach ($file in Get-ChildItem -LiteralPath $base -Recurse -File -Force) {
            $rel=$file.FullName.Substring($base.Length+1)
            if ($Unit -eq 'php' -and $rel -ieq 'php.ini') { continue }
            $entry=$known[$rel]
            if (!$entry -or $file.Length -ne $entry.Length) { throw "Local customization found in $Unit\$rel. Review before upgrading." }
            $s=$entry.Open()
            try { $hash=(Get-FileHash -InputStream $s -Algorithm SHA256).Hash } finally { $s.Dispose() }
            if (!(Test-Digest $file.FullName $hash)) { throw "Local customization found in $Unit\$rel. Review before upgrading." }
            $known.Remove($rel)
        }
        if ($known.Count) { throw "$Unit does not match its archived installation. Review the local changes." }
    } finally { $archive.Dispose() }
}

function Wait-OfficeSignal($File,$Expected,[int]$Seconds) {
    $limit=[datetime]::UtcNow.AddSeconds($Seconds)
    while ([datetime]::UtcNow -lt $limit) {
        if ([IO.File]::Exists($File)) {
            $signal=[IO.File]::ReadAllText($File)
            if ($signal -eq 'failed') { throw 'The maintenance window reported a failed verification.' }
            if ($signal -eq $Expected) { return }
        }
        Start-Sleep -Milliseconds 350
    }
    throw 'Timed out waiting for the maintenance window.'
}

function Invoke-ProtectedSwitch($Operation,$Ticket,$ApacheHash,$PhpHash) {
    $trusted=Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'Voucher Tracker Maintenance'
    if ($PSScriptRoot -ine $trusted -or !([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Use the installed Maintenance app for runtime changes.' }
    if ($Ticket -cnotmatch '^[a-f0-9]{32}$') { throw 'Invalid maintenance ticket.' }
    $env:PSModulePath="$env:SystemRoot\System32\WindowsPowerShell\v1.0\Modules"
    $lock=[IO.File]::Open("$runtime\maintenance.lock",'OpenOrCreate','ReadWrite','None')
    $journal="$runtime\maintenance-pending.txt"
    $dir=Join-Path $runtime ("maintenance-"+$Ticket)
    $signal=Join-Path $cache ("signal-"+$Ticket)
    try {
        Assert-OfficeTasks
        if ($Operation -eq 'Recover') {
            $active=[IO.File]::ReadAllText($journal)
            if ($active -cnotmatch '^[a-f0-9]{32}$') { throw 'Invalid recovery record.' }
            $previous=Join-Path $runtime ("maintenance-"+$active)
            try { Suspend-OfficeTasks; Restore-OfficeUnits $runtime "$previous\stage" "$previous\previous" } finally { Resume-OfficeTasks }
            [IO.File]::Delete($journal)
            return
        }
        if (Test-Path -LiteralPath $journal) { throw 'Recover the interrupted update first.' }
        if ((Test-Path -LiteralPath $dir) -or $ApacheHash -notmatch '^[a-f0-9]{64}$' -or $PhpHash -notmatch '^[a-f0-9]{64}$') { throw 'Invalid release request.' }
        $catalog=Get-OfficeCatalog
        if ($catalog.apache.Hash -ne $ApacheHash -or $catalog.php.Hash -ne $PhpHash) { throw 'Publisher checksums changed. Check for updates again.' }
        if ((Test-Digest "$runtime\apache.zip" $ApacheHash) -and (Test-Digest "$runtime\php.zip" $PhpHash)) { throw 'This release is already installed.' }
        $stage="$dir\stage"; $backup="$dir\previous"
        [IO.Directory]::CreateDirectory($stage) | Out-Null
        [IO.Directory]::CreateDirectory($backup) | Out-Null
        try {
            foreach ($u in 'apache','php') {
                Assert-StockRuntime $u
                $hash=$catalog[$u].Hash
                $source=if (Test-Digest "$runtime\$u.zip" $hash) { "$runtime\$u.zip" } else { "$cache\$hash.zip" }
                [IO.File]::Copy($source,"$stage\$u.zip")
                if (!(Test-Digest "$stage\$u.zip" $hash)) { throw "Failed independent checksum validation for $u." }
                Expand-OfficeZip "$stage\$u.zip" "$stage\$u"
                $v=Get-SslVersion "$stage\$u" $u
                if (!(Test-EligibleOpenSSL (Get-SslVersion "$runtime\$u" $u) $v)) { throw "Unsuitable $u OpenSSL version: $v" }
                $exe=if ($u -eq 'apache') {'Apache24\bin\httpd.exe'} else {'php.exe'}
                if ([version](Get-Item "$stage\$u\$exe").VersionInfo.FileVersionRaw -lt [version](Get-Item "$runtime\$u\$exe").VersionInfo.FileVersionRaw) { throw "Refusing $u executable downgrade." }
            }
            [IO.File]::Copy("$runtime\php\php.ini","$stage\php\php.ini")
            [IO.File]::WriteAllText("$dir\phase.txt",'staged')
            Wait-OfficeSignal $signal 'ready' 180
            foreach ($n in $webTask,$ocrTask) { if ((Get-ScheduledTask -TaskPath '\' -TaskName $n).State -ne 'Running') { throw 'Both tasks must be running before installing.' } }
            [IO.File]::WriteAllText($journal,$Ticket)
            try {
                Suspend-OfficeTasks
                foreach ($u in $units) { Move-OfficeUnit $runtime $backup $u $runtime; Move-OfficeUnit $stage $runtime $u $runtime }
                Resume-OfficeTasks
                [IO.File]::WriteAllText("$dir\phase.txt",'switched')
                Wait-OfficeSignal $signal 'verified' 240
            } catch {
                $reason=$_.Exception.Message
                try { Suspend-OfficeTasks; Restore-OfficeUnits $runtime $stage $backup } finally { Resume-OfficeTasks }
                [IO.File]::Delete($journal)
                throw "Previous release restored. $reason"
            }
            [IO.File]::Delete($journal)
            [IO.File]::WriteAllText("$dir\phase.txt",'complete')
        } catch { [IO.File]::WriteAllText("$dir\error.txt",$_.Exception.Message); throw }
    } finally { $lock.Dispose() }
}

function Test-StagedOfficeRuntime($Stage) {
    $php="$Stage\php\php.exe"
    $mods=& $php -c "$Stage\php\php.ini" -d "extension_dir=$Stage\php\ext" -m
    if ($LASTEXITCODE) { throw 'Staged PHP could not start.' }
    foreach ($m in 'curl','fileinfo','mbstring','openssl','pdo_sqlite','sqlite3','zip') { if ($mods -notcontains $m) { throw "Staged PHP is missing $m." } }
    $ap=("$Stage\apache\Apache24").Replace('\','/')
    $ph=("$Stage\php").Replace('\','/')
    $scratch=Join-Path $cache ([guid]::NewGuid().ToString('N'))
    [IO.Directory]::CreateDirectory($scratch)|Out-Null
    $s=$scratch.Replace('\','/')
    try {
        $base=$runtime.Replace('\','/')
        $conf=[IO.File]::ReadAllText("$runtime\httpd.conf")
        foreach ($required in "$base/apache/Apache24","$base/php","$base/site.conf") {
            if (!$conf.Contains($required)) { throw 'Runtime config layout changed. Review required.' }
        }
        $conf=$conf.Replace("$base/apache/Apache24",$ap).Replace("$base/php",$ph).Replace("$base/site.conf","$s/site.conf").Replace("$base/state/logs",$s)
        $site=[IO.File]::ReadAllText("$runtime\site.conf").Replace("$base/state/logs",$s)
        $site=[regex]::Replace($site,'(?im)^(\s*SSLCertificateFile\s+)[^\r\n]+',('$1"'+$s+'/probe.crt"'))
        $site=[regex]::Replace($site,'(?im)^(\s*SSLCertificateKeyFile\s+)[^\r\n]+',('$1"'+$s+'/probe.key"'))
        [IO.File]::WriteAllText("$scratch\site.conf",$site)
        [IO.File]::WriteAllText("$scratch\httpd.conf",$conf)
        [IO.File]::WriteAllText("$scratch\ssl.cnf","[req]`ndistinguished_name=dn`n[dn]`n")
        $prior=$ErrorActionPreference
        try {
            $ErrorActionPreference='Continue'
            & "$ap/bin/openssl.exe" req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=localhost' -config "$scratch/ssl.cnf" -keyout "$scratch/probe.key" -out "$scratch/probe.crt" 2>&1 | Out-Null
            if ($LASTEXITCODE) { throw 'Staging certificate generation failed.' }
            $result=& "$ap/bin/httpd.exe" -t -f "$scratch/httpd.conf" 2>&1
            if ($LASTEXITCODE -or ($result -join ' ') -notmatch 'Syntax OK') { throw "Staged Apache configuration failed: $($result -join ' ')" }
        } finally { $ErrorActionPreference=$prior }
    } finally { Remove-OfficeScratch $scratch $cache }
}

function Test-OfficeQueueIdle {
    $office=(Get-ScheduledTask -TaskPath '\' -TaskName $ocrTask).Actions.WorkingDirectory
    Push-Location -LiteralPath $office
    try {
        $jobs='<?php $db=new PDO("sqlite:file:database/database.sqlite?mode=ro"); echo $db->query("SELECT COUNT(*) FROM jobs")->fetchColumn();' | & "$runtime\php\php.exe"
        if ($LASTEXITCODE -or "$jobs" -ne '0') { throw 'The queue is busy or unavailable. Retry after all uploads and OCR jobs finish.' }
    } finally { Pop-Location }
}

function Invoke-OfficeSmoke {
    $script=Join-Path $smokeFolder 'verify.ps1'
    if (!(Test-Path -LiteralPath $script -PathType Leaf)) { throw 'The office HTTPS and synthetic OCR verifier is missing from this operator account.' }
    $start=[datetimeoffset]::Now
    & "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy RemoteSigned -File $script -Preflight | Out-Null
    if ($LASTEXITCODE) { throw 'Office HTTPS or synthetic OCR failed.' }
    $e=Get-Content -Raw -LiteralPath (Join-Path (Split-Path -Parent $script) 'preflight.json') | ConvertFrom-Json
    if ($e.status -ne 'passed' -or $e.syntheticAmount -ne '5250.00' -or [datetimeoffset]::Parse($e.checkedAt) -lt $start.AddSeconds(-2)) { throw 'Fresh verification of the expected OCR amount is missing.' }
}

function Invoke-OfficeInstall($Candidate,[switch]$Recover) {
    if (([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Open Maintenance as the ordinary server operator. Windows asks for elevation only for the protected switch.' }
    $installed=Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'Voucher Tracker Maintenance\Office maintenance.ps1'
    if (!(Test-Path -LiteralPath $installed)) { throw 'Install the protected Maintenance app on this server first.' }
    $ticket=[guid]::NewGuid().ToString('N')
    $options=@('-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',('"'+$installed+'"'),'-Ticket',$ticket)
    if ($Recover) { $options+=@('-Mode','Recover') } else {
        if (!$Candidate.Ready) { throw 'Check for a verified update first.' }
        Test-OfficeQueueIdle
        Invoke-OfficeSmoke
        $options+=@('-Mode','Switch','-ApacheHash',$Candidate.Apache,'-PhpHash',$Candidate.Php)
    }
    $ps="$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
    $proc=Start-Process -FilePath $ps -Verb RunAs -WindowStyle Hidden -ArgumentList $options -PassThru
    $dir=Join-Path $runtime ('maintenance-'+$ticket)
    $signal=Join-Path $cache ('signal-'+$ticket)
    $phase=''
    try {
        try {
            while (!$proc.HasExited) {
                if (!$Recover -and [IO.File]::Exists("$dir\phase.txt")) {
                    $next=[IO.File]::ReadAllText("$dir\phase.txt")
                    if ($phase -ne $next -and $next -eq 'staged') {
                        Test-StagedOfficeRuntime "$dir\stage"
                        Test-OfficeQueueIdle
                        [IO.File]::WriteAllText($signal,'ready')
                    }
                    if ($phase -ne $next -and $next -eq 'switched') {
                        Invoke-OfficeSmoke
                        [IO.File]::WriteAllText($signal,'verified')
                    }
                    $phase=$next
                }
                Start-Sleep -Milliseconds 300
            }
        } catch {
            $reason=$_.Exception.Message
            [IO.File]::WriteAllText($signal,'failed')
            $proc.WaitForExit()
            if ([IO.File]::Exists("$dir\error.txt")) { throw ([IO.File]::ReadAllText("$dir\error.txt")+' '+$reason) }
            throw $reason
        }
        if ($proc.ExitCode) {
            if ([IO.File]::Exists("$dir\error.txt")) { throw [IO.File]::ReadAllText("$dir\error.txt") }
            throw 'Windows could not complete the runtime operation. Check the office status and any pending recovery.'
        }
        if ($Recover) { Invoke-OfficeSmoke; return 'Previous runtime restored. HTTPS and OCR passed.' }
        return 'Update installed. HTTPS and the synthetic OCR scan passed. The previous runtime is retained.'
    } finally { if ([IO.File]::Exists($signal)) { [IO.File]::Delete($signal) } }
}

function Get-OfficeWifi {
    $profiles=@(Get-NetConnectionProfile | Where-Object {
        $_.Name -eq $wifiProfile -and $_.NetworkCategory -eq 'Private'
    })
    $result=@(foreach ($p in $profiles) {
        $a=Get-NetAdapter -InterfaceIndex $p.InterfaceIndex
        if ($a.Status -ne 'Up' -or [int]$a.NdisPhysicalMedium -notin 1,9) { continue }
        foreach ($ip in Get-NetIPAddress -InterfaceIndex $a.ifIndex -AddressFamily IPv4) {
            if ($ip.PrefixLength -eq 24 -and $ip.IPAddress.StartsWith($officePrefix) -and $ip.AddressState -eq 'Preferred') {
                [pscustomobject]@{Alias=$a.Name; Guid=([guid]$a.InterfaceGuid).ToString('B').ToUpperInvariant(); IP=$ip.IPAddress}
            }
        }
    })
    if ($result.Count -ne 1) { throw 'Connect one server adapter to the configured private office Wi-Fi with an office IPv4 address.' }
    return $result[0]
}

function Set-OfficeWifiRules {
    if ($PSScriptRoot -ine (Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'Voucher Tracker Maintenance') -or !([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Use the installed Maintenance app for firewall repairs.' }
    $env:PSModulePath="$env:SystemRoot\System32\WindowsPowerShell\v1.0\Modules"
    $wifi=Get-OfficeWifi
    $rules=[ordered]@{'Voucher Tracker - office subnet only'=8080;'Voucher Tracker HTTPS - Voucher Tracker - office subnet only'=8443;'Voucher Tracker local name on office Wi-Fi'=5353}
    $checked=@()
    foreach ($name in $rules.Keys) {
        $r=@(Get-NetFirewallRule -PolicyStore PersistentStore -DisplayName $name)
        if ($r.Count -ne 1 -or $r[0].Direction -ne 'Inbound' -or $r[0].Action -ne 'Allow' -or $r[0].Profile -ne 'Private' -or $r[0].Enabled -ne 'True') { throw "Unexpected firewall policy for $name." }
        $address=$r[0]|Get-NetFirewallAddressFilter
        $port=$r[0]|Get-NetFirewallPortFilter
        $app=$r[0]|Get-NetFirewallApplicationFilter
        $protocol=if ($rules[$name] -eq 5353) {'UDP'} else {'TCP'}
        if ($rules[$name] -eq 5353) {
            $discoveryExe=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Python\pythoncore-3.14-64\pythonw.exe'
            $expected=$discoveryExe
        } else { $expected="$runtime\apache\Apache24\bin\httpd.exe" }
        if (@($address.RemoteAddress).Count -ne 1 -or $address.RemoteAddress -notin $firewallSubnets -or "$($port.LocalPort)" -ne "$($rules[$name])" -or $port.Protocol -ne $protocol -or $app.Program -ine $expected) { throw "Unexpected port, program or subnet for $name." }
        $checked+=$r[0].Name
    }
    foreach ($id in $checked) {
        Set-NetFirewallRule -PolicyStore PersistentStore -Name $id -InterfaceAlias $wifi.Alias
        $bound=Get-NetFirewallRule -PolicyStore ActiveStore -Name $id|Get-NetFirewallInterfaceFilter
        if (@($bound.InterfaceAlias).Count -ne 1 -or $bound.InterfaceAlias -ne $wifi.Alias) { throw 'Windows did not confirm the office adapter binding.' }
    }
}

function Repair-OfficeWifi {
    $wifi=Get-OfficeWifi
    $d=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'VoucherTrackerLocalDiscovery'
    $script=Join-Path $d 'office_discovery.py'
    $original=[IO.File]::ReadAllText($script)
    $pattern='(?m)^ADAPTER = "\{[0-9A-Fa-f-]{36}\}"(?=\r?$)'
    if ([regex]::Matches($original,$pattern).Count -ne 1) { throw 'The office discovery configuration format changed. Review it before repairing.' }
    $task=Get-ScheduledTask -TaskPath '\' -TaskName $nameTask
    if ($task.Actions.Execute -ine "$d\Scripts\pythonw.exe" -or $task.Actions.Arguments -ine ('-I "'+$script+'"') -or $task.State -eq 'Disabled') { throw 'Unexpected or disabled local discovery task.' }
    $installed=Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'Voucher Tracker Maintenance\Office maintenance.ps1'
    $proc=Start-Process "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Verb RunAs -WindowStyle Hidden -ArgumentList @('-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',('"'+$installed+'"'),'-Mode','WifiRules') -PassThru -Wait
    if ($proc.ExitCode) { throw 'Windows could not verify all three office firewall rules. Check administrator approval and the private office profile, then retry.' }
    if ((Get-OfficeWifi).Guid -ne $wifi.Guid) { throw 'The active adapter changed during repair. Retry with the intended adapter connected.' }
    $updated=[regex]::Replace($original,$pattern,('ADAPTER = "'+$wifi.Guid+'"'))
    if ($original -ne $updated) {
        $id=[guid]::NewGuid().ToString('N')
        $next=Join-Path $d ("office-discovery-$id.tmp")
        try {
            [IO.File]::WriteAllText($next,$updated)
            [IO.File]::Replace($next,$script,(Join-Path $d ("office-discovery-$id.bak")))
        } finally { if ([IO.File]::Exists($next)) { [IO.File]::Delete($next) } }
    }
    if ($task.State -eq 'Running') { Stop-ScheduledTask -TaskPath '\' -TaskName $nameTask }
    Start-ScheduledTask -TaskPath '\' -TaskName $nameTask
    for ($i=0;$i -lt 6;$i++) {
        Start-Sleep -Seconds 2
        if (Test-OfficeLogin $discoveryUrl) { return "Office name and firewall repaired on $($wifi.Alias) ($($wifi.IP)). HTTPS sign-in passed from the server." }
    }
    throw 'Office rules and publisher updated. The local sign-in name has not resolved yet. Recheck the server and try the office PC.'
}
