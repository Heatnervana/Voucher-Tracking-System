param(
    [ValidateSet('Window','Status','Check','Repair','Install','Restore','Switch','Recover','WindowTest','Wifi','WifiRules','Startup')]
    [string]$Mode='Window',
    [string]$Ticket,
    [string]$ApacheHash,
    [string]$PhpHash
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Office maintenance functions.ps1')

$settingsFile=Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'Voucher Tracker Maintenance\office-settings.json'
try {
    Import-OfficeMaintenanceSettings (Get-Content -LiteralPath $settingsFile -Raw | ConvertFrom-Json)
} catch {
    $message="Cannot load the office configuration at $settingsFile. $($_.Exception.Message)"
    if ($Mode -eq 'Window') {
        Add-Type -AssemblyName System.Windows.Forms
        [void][Windows.Forms.MessageBox]::Show($message,'Voucher Tracker Maintenance')
    }
    Write-Output $message
    exit 1
}

if ($Mode -notin 'Window','WindowTest') {
    try {
        if ($Mode -eq 'Startup') {
            try { Get-OfficeStatus } catch { "Server check failed: $($_.Exception.Message)" }
            $Mode='Check'
        }
        switch ($Mode) {
            'Wifi' { Repair-OfficeWifi }
            'WifiRules' { Set-OfficeWifiRules }
            'Status' { Get-OfficeStatus }
            'Repair' { Start-OfficeTasks; Get-OfficeStatus }
            'Check' {
                $c=Get-OfficeCandidates
                $c.Messages
                if ($c.Ready) { "READY $($c.Apache) $($c.Php)"; exit 10 }
                'No verified update is ready to install for this pair of runtimes.'
            }
            'Install' {
                $c=Get-OfficeCandidates
                if (!$c.Ready -or $c.Apache -ne $ApacheHash -or $c.Php -ne $PhpHash) { throw 'Release changed or is unavailable. Check again.' }
                Invoke-OfficeInstall $c
            }
            'Restore' { Invoke-OfficeInstall $null -Recover }
            default { Invoke-ProtectedSwitch $Mode $Ticket $ApacheHash $PhpHash }
        }
        exit 0
    } catch { Write-Output $_.Exception.Message; exit 1 }
}

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
$form=[Windows.Forms.Form]::new()
$form.Text='Voucher Tracker Maintenance'
$form.Font=[Drawing.Font]::new('Segoe UI',11)
$form.Size=[Drawing.Size]::new(800,470)
$form.MinimumSize=[Drawing.Size]::new(650,410)
$form.StartPosition='CenterScreen'
$layout=[Windows.Forms.TableLayoutPanel]::new()
$layout.Dock='Fill'
$layout.Padding=[Windows.Forms.Padding]::new(16)
$layout.RowCount=4
$layout.ColumnCount=1
$layout.RowStyles.Add([Windows.Forms.RowStyle]::new('AutoSize')) | Out-Null
$layout.RowStyles.Add([Windows.Forms.RowStyle]::new('AutoSize')) | Out-Null
$layout.RowStyles.Add([Windows.Forms.RowStyle]::new('AutoSize')) | Out-Null
$layout.RowStyles.Add([Windows.Forms.RowStyle]::new('Percent',100)) | Out-Null
$form.Controls.Add($layout)
$title=[Windows.Forms.Label]::new()
$title.Text='Office server maintenance'
$title.Font=[Drawing.Font]::new('Segoe UI',17,[Drawing.FontStyle]::Bold)
$title.AutoSize=$true
$layout.Controls.Add($title,0,0)
$bar=[Windows.Forms.FlowLayoutPanel]::new()
$bar.AutoSize=$true
$bar.Dock='Fill'
$layout.Controls.Add($bar,0,1)
$report=[Windows.Forms.TextBox]::new()
$report.Multiline=$true
$report.ReadOnly=$true
$report.ScrollBars='Vertical'
$report.Dock='Fill'
$report.AccessibleName='Maintenance result'
$updateStatus=[Windows.Forms.Label]::new()
$updateStatus.AutoSize=$true
$updateStatus.Font=[Drawing.Font]::new($form.Font,[Drawing.FontStyle]::Bold)
$updateStatus.Margin=[Windows.Forms.Padding]::new(3,8,3,8)
$layout.Controls.Add($updateStatus,0,2)
$layout.Controls.Add($report,0,3)
$buttons=@{}
foreach ($entry in ([ordered]@{Status='Check server';Repair='Start stopped tasks';Wifi='Repair office Wi-Fi access';Check='Check for updates';Install='Install verified update';Restore='Recover interrupted update'}).GetEnumerator()) {
    $b=[Windows.Forms.Button]::new()
    $b.Text=$entry.Value
    $b.Tag=$entry.Key
    $b.AutoSize=$true
    $b.Padding=[Windows.Forms.Padding]::new(5)
    $buttons[$entry.Key]=$b
    $bar.Controls.Add($b)
}
$timer=[Windows.Forms.Timer]::new()
$timer.Interval=250
$state=@{Process=$null; Mode=''; Apache=''; Php=''; Out=''; Err=''}
function Set-OfficeControls {
    foreach ($b in $buttons.Values) { $b.Enabled=$null -eq $state.Process }
    $pending=Test-Path -LiteralPath "$runtime\maintenance-pending.txt"
    $buttons.Install.Enabled=(!$state.Process -and !$pending -and [bool]$state.Apache)
    $buttons.Restore.Visible=$pending
    if ($pending) { $buttons.Repair.Enabled=$false }
}
function Start-OfficeAction($Action) {
    if ($state.Process) { return }
    if ($Action -eq 'Wifi' -and [Windows.Forms.MessageBox]::Show($form,'Use the current private office Wi-Fi adapter for the office hostname and access rules?','Repair office Wi-Fi access','YesNo','Question','Button2') -ne 'Yes') { return }
    if ($Action -in 'Install','Restore') {
        $message=if ($Action -eq 'Install') { 'Install the verified Apache and PHP packages now? Staff access will pause briefly. Wait for uploads and OCR jobs to finish first.' } else { 'Restore the previous runtime now? Staff access will pause briefly.' }
        if ([Windows.Forms.MessageBox]::Show($form,$message,'Office maintenance','YesNo','Warning','Button2') -ne 'Yes') { return }
    }
    try {
        [IO.Directory]::CreateDirectory($cache) | Out-Null
        $base=Join-Path $cache ([guid]::NewGuid().ToString('N'))
        $state.Out=$base+'.out'; $state.Err=$base+'.err'
        $options=@('-NoProfile','-ExecutionPolicy','RemoteSigned','-File',('"'+$PSCommandPath+'"'),'-Mode',$Action)
        if ($Action -eq 'Install') { $options+=@('-ApacheHash',$state.Apache,'-PhpHash',$state.Php) }
        if ($Action -in 'Startup','Check','Install','Restore') {
            $state.Apache=''; $state.Php=''
            $updateStatus.Text=if ($Action -in 'Startup','Check') { 'Checking Apache and PHP for an OpenSSL update...' } else { 'Check for updates again after maintenance.' }
        }
        $state.Mode=$Action
        $report.Text=if ($Action -eq 'Install') { 'Verifying the release and testing the office services. Keep this window open.' } else { 'Working. Please wait...' }
        $state.Process=Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -WindowStyle Hidden -ArgumentList $options -RedirectStandardOutput $state.Out -RedirectStandardError $state.Err -PassThru
        [void]$state.Process.Handle
        Set-OfficeControls
        $timer.Start()
    } catch {
        $report.Text=$_.Exception.Message
        if ($Action -in 'Startup','Check') { $updateStatus.Text='Could not check OpenSSL. Select Check for updates to retry.' }
        Set-OfficeControls
    }
}
foreach ($b in $buttons.Values) { $b.Add_Click({param($sender,$eventArgs) Start-OfficeAction $sender.Tag}) }
$timer.Add_Tick({
    if ($state.Process -and $state.Process.HasExited) {
        $timer.Stop()
        $state.Process.WaitForExit()
        $code=$state.Process.ExitCode
        $state.Process.Dispose()
        $state.Process=$null
        $lines=@(Get-Content -LiteralPath $state.Out,$state.Err)
        $text=foreach ($line in $lines) {
            if ($code -eq 10 -and $state.Mode -in 'Startup','Check' -and $line -match '^READY ([a-fA-F0-9]{64}) ([a-fA-F0-9]{64})$') {
                $state.Apache=$Matches[1]; $state.Php=$Matches[2]; 'A verified update is ready. Choose Install verified update during a maintenance window.'
            } else { $line }
        }
        $report.Text=$text -join [Environment]::NewLine
        foreach ($path in $state.Out,$state.Err) { [IO.File]::Delete($path) }
        Set-OfficeControls
        if ($state.Mode -in 'Startup','Check') {
            $updateStatus.Text=if ($state.Apache -and $state.Php) {
                if ($buttons.Install.Enabled) { 'OpenSSL update ready. Select Install verified update when staff can pause.' }
                else { 'OpenSSL update ready. Recover the interrupted update first.' }
            } elseif ($code -eq 0) {
                'No verified OpenSSL update is ready.'
            } else {
                'Could not verify the OpenSSL update. Select Check for updates to retry.'
            }
        }
        if ($Mode -eq 'WindowTest') {
            $form.Tag=$report.Text
            Write-Host "$($updateStatus.Text) Install enabled: $($buttons.Install.Enabled)"
            $form.Close()
        }
    }
})
$form.Add_FormClosing({param($sender,$eventArgs) if ($state.Process) { $eventArgs.Cancel=$true }})
$form.Add_Shown({ Start-OfficeAction 'Startup' })
Set-OfficeControls
try {
    [void]$form.ShowDialog()
    if ($Mode -eq 'WindowTest' -and $form.Tag -notmatch 'Voucher Tracker - Apache') { throw 'Maintenance window did not show the status report.' }
} finally { $timer.Dispose(); $form.Dispose() }
