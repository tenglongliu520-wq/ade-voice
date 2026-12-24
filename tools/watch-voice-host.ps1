# Session-only supervisor for the existing native voice launcher.
param([Parameter(Mandatory)][string]$Launcher,
      [string]$StateDir=(Join-Path $env:LOCALAPPDATA 'DetishuoChat'),
      [switch]$Once)
$ErrorActionPreference='Stop'
$Launcher=(Resolve-Path -LiteralPath $Launcher).Path
[IO.Directory]::CreateDirectory($StateDir) | Out-Null
$lock=[Threading.Mutex]::new($false,'Local\DetishuoVoiceWatch05')
try{$owned=$lock.WaitOne(0)}catch [Threading.AbandonedMutexException]{$owned=$true}
if(!$owned){$lock.Dispose();return}
function Test-VoiceHostRunning {
 $handle=$null
 if(![Threading.Mutex]::TryOpenExisting('Local\DetishuoVoice05Host',[ref]$handle)){return $false}
 $handle.Dispose()
 return $true
}
$next=[datetime]::MinValue
$attempts=0
try{
 do{
  $state='running'
  if((Test-Path (Join-Path $StateDir 'paused')) -or (Test-Path (Join-Path $StateDir 'voice-paused'))){
   $state='paused'
  }elseif(!(Test-VoiceHostRunning)){
   $state='backoff'
   if([datetime]::UtcNow -ge $next){
    $attempts++
    $next=[datetime]::UtcNow.AddSeconds([math]::Min(300,30*[math]::Pow(2,[math]::Min(4,$attempts-1))))
    try{
     Start-Process -FilePath (Get-Process -Id $PID).Path -WindowStyle Hidden -WorkingDirectory (Split-Path $Launcher) -ArgumentList ('-NoProfile -NonInteractive -File "'+$Launcher+'"')
     $state='starting'
    }catch{$state='launch-failed'}
   }
  }elseif([datetime]::UtcNow -ge $next){$attempts=0}
  try{
   @{pid=$PID;state=$state;utc=[datetime]::UtcNow.ToString('o')}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $StateDir 'voice-watch.json') -Encoding ascii
  }catch{Write-Warning 'Cannot update voice watchdog status'}
  if(!$Once){Start-Sleep -Seconds 15}
 }while(!$Once)
}finally{$lock.ReleaseMutex();$lock.Dispose()}
