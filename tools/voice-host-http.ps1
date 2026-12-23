$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
# A new pipe follows the current Windows proxy, even if the parent started
# before the system proxy changed. Never forward bearer tokens on redirects.
# Windows launchers copy the loopback proxy into the parent environment.
# Resolve it again only in this helper, preserving explicit remote proxies.
$inherited = $env:HTTPS_PROXY -as [uri]
if ($IsWindows -and $inherited -and $inherited.IsLoopback) {
    $env:HTTPS_PROXY = $null
}
$handler = [Net.Http.HttpClientHandler]::new()
$handler.AllowAutoRedirect = $false
$handler.UseCookies = $false
$handler.Proxy = [Net.WebRequest]::GetSystemWebProxy()
$client = [Net.Http.HttpClient]::new($handler)
$client.Timeout = [TimeSpan]::FromSeconds(20)
$uri = [uri]'https://limao-zhoudou-81.hybrid-klvvc-7155.chatgpt.site/api/ade/voice-host'
while ($null -ne ($line = [Console]::In.ReadLine())) {
    $request = $reply = $null
    try {
        $message = $line | ConvertFrom-Json
        $request = [Net.Http.HttpRequestMessage]::new('POST', $uri)
        $request.Headers.Authorization = [Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer', $message.token)
        $request.Content = [Net.Http.StringContent]::new($message.body, [Text.Encoding]::UTF8, 'application/json')
        $reply = $client.SendAsync($request).GetAwaiter().GetResult()
        $body = $reply.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        [Console]::WriteLine((@{ status = [int]$reply.StatusCode; body = $body } | ConvertTo-Json -Compress))
    } catch {
        [Console]::Error.WriteLine('Relay HTTPS request failed')
        exit 1
    } finally {
        if ($reply) { $reply.Dispose() }
        if ($request) { $request.Dispose() }
    }
}
$client.Dispose()
