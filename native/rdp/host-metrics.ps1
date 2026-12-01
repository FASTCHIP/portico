$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$target = $env:PORTICO_METRICS_HOST
if (!$target -or $target -notmatch '^[A-Za-z0-9.-]{1,253}$') { exit 25 }
# localhost is for explicit standalone collector QA only. The application's main refuses loopback destinations.
$argsCim = @{ OperationTimeoutSec = 5 }; $s = $null; $stage = 'session'; $exitCode = 0
function Failure-Code($e, $stage) {
    $id = [string]$e.FullyQualifiedErrorId
    if ($id -match '0x80070005|0x80041003|AccessDenied') { return 21 }
    if ($id -match '0x8009030[c-e]|0x80090311|0x80090322|0x80090303') { return 22 }
    if ($id -match '0x80072ee7|0x803381b9') { return 27 }
    if ($id -match '0x80072ee2|0x800705b4' -or $e.CategoryInfo.Category -eq 'OperationTimeout') { return 24 }
    if ($id -match '0x80338012|0x80072efd|0x8007274d|0x800706ba') { return 23 }
    for ($x=$e.Exception; $null -ne $x; $x=$x.InnerException) {
        if ($x -is [UnauthorizedAccessException] -or [string]$x.StatusCode -eq 'AccessDenied') { return 21 }
        if ($x -is [TimeoutException]) { return 24 }
    }
    if ($e.CategoryInfo.Category -eq 'PermissionDenied') { return 21 }
    if ($stage -eq 'session') { return 25 }; return 26
}
function Number-OrNull($n) { if ($null -ne $n) { return [double]$n } }
function query($class) { try { Get-CimInstance @argsCim -ClassName $class -ErrorAction Stop } catch { return } }
try {
    if ($target -ne 'localhost') {
        $s = New-CimSession -ComputerName $target -Authentication Kerberos -OperationTimeoutSec 5
        $argsCim.CimSession = $s
    }
    $stage = 'query'; $os = Get-CimInstance @argsCim -ClassName Win32_OperatingSystem
    $cpu = query Win32_PerfFormattedData_PerfOS_Processor | Where-Object Name -eq '_Total'
    $pct = Number-OrNull $cpu.PercentProcessorTime
    if ($null -eq $pct) { $cp = query Win32_Processor | Measure-Object LoadPercentage -Average; if ($cp.Count) { $pct=Number-OrNull $cp.Average } }
    $disk = query Win32_PerfFormattedData_PerfDisk_LogicalDisk
    $vol = @(query Win32_LogicalDisk | Where-Object DriveType -eq 3 | ForEach-Object {
        $id=$_.DeviceID; $perf=$disk | Where-Object Name -eq $id
        [ordered]@{ name=$id; free=(Number-OrNull $_.FreeSpace); size=(Number-OrNull $_.Size); read=(Number-OrNull $perf.DiskReadBytesPersec); write=(Number-OrNull $perf.DiskWriteBytesPersec); latencyMs=$null }
    })
    $raw1=@(query Win32_PerfRawData_PerfDisk_LogicalDisk)
    if ($raw1.Count) { Start-Sleep -Milliseconds 1100; $raw2=@(query Win32_PerfRawData_PerfDisk_LogicalDisk)
        foreach($v in $vol){$a=$raw1|Where-Object Name -eq $v.name;$b=$raw2|Where-Object Name -eq $v.name
            if($a -and $b){$n=[double]$b.AvgDisksecPerTransfer_Base-[double]$a.AvgDisksecPerTransfer_Base;$dt=[double]$b.AvgDisksecPerTransfer-[double]$a.AvgDisksecPerTransfer
                if($n -gt 0 -and $dt -ge 0 -and $b.Frequency_PerfTime -gt 0){$v.latencyMs=1000*$dt/$b.Frequency_PerfTime/$n}}
        }
    }
    $eng=@(query Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine)
    $gpu=@(query Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory | ForEach-Object {
        $id=$_.Name; $groups=$eng|Where-Object {$_.Name.Contains($id+'_eng_')}|Group-Object {($_.Name -split '_eng_')[-1]}
        $usage=$groups|ForEach-Object {($_.Group|Measure-Object UtilizationPercentage -Sum).Sum}|Measure-Object -Maximum
        [ordered]@{name=$id;used=(Number-OrNull $_.DedicatedUsage);load=if($usage.Count){[Math]::Min(100,$usage.Maximum)}}
    })
    $total=Number-OrNull $os.TotalVisibleMemorySize; $free=Number-OrNull $os.FreePhysicalMemory
    [ordered]@{host=$os.CSName;cpu=$pct;ramTotal=if($null -ne $total){$total*1024};ramUsed=if($null -ne $total -and $null -ne $free){($total-$free)*1024};volumes=$vol;gpu=$gpu} | ConvertTo-Json -Compress -Depth 5
} catch { $exitCode = Failure-Code $_ $stage } finally { if($s){Remove-CimSession $s -ErrorAction SilentlyContinue} }
exit $exitCode
