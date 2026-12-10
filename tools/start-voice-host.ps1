param(
  [Parameter(Mandatory)][string]$CredentialFile,
  [Parameter(Mandatory)][string]$Python,
  [Parameter(Mandatory)][string]$Model,
  [Parameter(Mandatory)][string]$Node,
  [ValidateSet('1b7','0b6')][string]$ExpectedSize='1b7',
  [ValidateRange(1,32)][int]$Threads=6,
  [string]$NativeGgufDir,
  [string]$NativePythonPath
)
$ErrorActionPreference='Stop'
$mutex=[Threading.Mutex]::new($false,'Local\DetishuoVoice05Host')
try {
  if(-not $mutex.WaitOne(0)){return}
} catch [Threading.AbandonedMutexException] {}
try {
  $secret=ConvertTo-SecureString (Get-Content -LiteralPath $CredentialFile -Raw).Trim()
  $env:ADE_VOICE_HOST_TOKEN=[Net.NetworkCredential]::new('', $secret).Password
  if($IsWindows){
    $env:ADE_VOICE_HTTP_POWERSHELL=(Get-Process -Id $PID).Path
  }
  $origin=[uri]'https://limao-zhoudou-81.hybrid-klvvc-7155.chatgpt.site'
  $proxy=[Net.Http.HttpClient]::DefaultProxy.GetProxy($origin)
  if($proxy -and $proxy -ne $origin){
    $env:HTTPS_PROXY=$proxy.GetLeftPart([UriPartial]::Authority)
    $env:NODE_USE_ENV_PROXY='1'
    $env:NO_PROXY='127.0.0.1,localhost'
  }
  if($NativeGgufDir){
    if($ExpectedSize -ne '0b6'){throw 'Native Q8 requires ExpectedSize 0b6'}
    $env:ADE_TTS_NATIVE_GGUF_DIR=(Resolve-Path -LiteralPath $NativeGgufDir).Path
    if($NativePythonPath){
      $env:PYTHONPATH=@((Resolve-Path -LiteralPath $NativePythonPath).Path,$env:PYTHONPATH) -join [IO.Path]::PathSeparator
    }
  }else{Remove-Item Env:ADE_TTS_NATIVE_GGUF_DIR -ErrorAction SilentlyContinue}
  $script=Join-Path $PSScriptRoot '../src/voice-host.mjs'
  while($true){
    & $Node $script $Python $Model $ExpectedSize $Threads
    Start-Sleep -Seconds 10
  }
}finally{$mutex.ReleaseMutex();$mutex.Dispose()}
