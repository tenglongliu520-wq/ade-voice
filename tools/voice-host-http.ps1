$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$session = [Microsoft.PowerShell.Commands.WebRequestSession]::new()
while ($null -ne ($line = [Console]::In.ReadLine())) {
try {
    $message = $line | ConvertFrom-Json
    $reply = Invoke-WebRequest -Uri 'https://limao-zhoudou-81.hybrid-klvvc-7155.chatgpt.site/api/ade/voice-host' `
        -WebSession $session -Method Post -Headers @{ Authorization = ('Bearer ' + $message.token) } `
        -ContentType 'application/json' -Body $message.body -MaximumRedirection 0 -SkipHttpErrorCheck -TimeoutSec 20
    [Console]::WriteLine((@{ status = [int]$reply.StatusCode; body = $reply.Content } | ConvertTo-Json -Compress))
} catch {
    [Console]::Error.WriteLine('Voice relay HTTPS request failed')
    exit 1
}
}
