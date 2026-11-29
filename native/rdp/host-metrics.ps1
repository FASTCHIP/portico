$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$target=$env:PORTICO_METRICS_HOST
if (!$target -or $target -notmatch '^[A-Za-z0-9.:\[\]_-]+$') {throw 'Invalid target'}
$argsCim=@{OperationTimeoutSec=5};$s=$null
try {
 if ($target -ne 'localhost') {$s=New-CimSession -ComputerName $target -Authentication Kerberos -OperationTimeoutSec 5;$argsCim.CimSession=$s}
 function query($class){try {Get-CimInstance @argsCim -ClassName $class -ErrorAction Stop} catch {return}}
 $os=Get-CimInstance @argsCim -ClassName Win32_OperatingSystem
 $cpu=query Win32_PerfFormattedData_PerfOS_Processor | Where-Object Name -eq '_Total'
 $pct=$null;if($null -ne $cpu.PercentProcessorTime){$pct=[double]$cpu.PercentProcessorTime}else{$p=query Win32_Processor|Measure-Object LoadPercentage -Average;if($p.Count){$pct=[double]$p.Average}}
 $disk=query Win32_PerfFormattedData_PerfDisk_LogicalDisk
 $vol=@(query Win32_LogicalDisk | Where-Object DriveType -eq 3 | ForEach-Object {$id=$_.DeviceID;$perf=$disk|Where-Object Name -eq $id;[ordered]@{name=$id;free=[double]$_.FreeSpace;size=[double]$_.Size;read=if($perf){[double]$perf.DiskReadBytesPersec};write=if($perf){[double]$perf.DiskWriteBytesPersec}}})
 $raw1=@(query Win32_PerfRawData_PerfDisk_LogicalDisk);if($raw1.Count){Start-Sleep -Milliseconds 1100;$raw2=@(query Win32_PerfRawData_PerfDisk_LogicalDisk);foreach($v in $vol){$a=$raw1|Where-Object Name -eq $v.name;$b=$raw2|Where-Object Name -eq $v.name;if($a -and $b){$n=[double]$b.AvgDisksecPerTransfer_Base-[double]$a.AvgDisksecPerTransfer_Base;$dt=[double]$b.AvgDisksecPerTransfer-[double]$a.AvgDisksecPerTransfer;if($n -gt 0 -and $dt -ge 0 -and $b.Frequency_PerfTime -gt 0){$v.latencyMs=1000*$dt/$b.Frequency_PerfTime/$n}}}}
 $eng=@(query Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine);$gpu=@(query Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory | ForEach-Object {$id=$_.Name;$groups=$eng|Where-Object {$_.Name.Contains($id+'_eng_')}|Group-Object {($_.Name -split '_eng_')[-1]};$usage=$groups|ForEach-Object {($_.Group|Measure-Object UtilizationPercentage -Sum).Sum}|Measure-Object -Maximum;[ordered]@{name=$id;used=[double]$_.DedicatedUsage;load=if($usage.Count){[Math]::Min(100,$usage.Maximum)}}})
 [ordered]@{host=$os.CSName;cpu=$pct;ramTotal=[double]$os.TotalVisibleMemorySize*1024;ramUsed=([double]$os.TotalVisibleMemorySize-[double]$os.FreePhysicalMemory)*1024;volumes=$vol;gpu=$gpu}|ConvertTo-Json -Compress -Depth 5
}finally{if($s){Remove-CimSession $s}}
