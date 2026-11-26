# Local-only audio proxy. Its worker is independent of any Signal account.
function Stop-BTWebAudio492 {
    $worker=$script:btWebAudio492
    if(-not $worker){return}
    try {
        if(-not $worker.process.HasExited -and $worker.ready){
            try { Invoke-WebRequest -UseBasicParsing -Uri ('http://127.0.0.1:'+$worker.ready.port+'/') -Method Post -Headers @{Authorization=('Bearer '+$worker.ready.token)} -ContentType 'application/json' -Body '{"op":"shutdown"}' -TimeoutSec 3 | Out-Null } catch {}
            if(-not $worker.process.WaitForExit(5000)){$worker.process.Kill()}
        } elseif(-not $worker.process.HasExited){$worker.process.Kill()}
    } catch {} finally {
        try {$worker.process.Dispose()}catch{}
        Remove-Item -LiteralPath $worker.readyPath -Force -ErrorAction SilentlyContinue
        $script:btWebAudio492=$null
    }
}
function Get-BTWebAudio492 {
    if($script:btWebAudio492 -and -not $script:btWebAudio492.process.HasExited){return $script:btWebAudio492.ready}
    Stop-BTWebAudio492
    $node=Find-Node
    if(-not $node){throw '缺少运行网页语音需要的组件（Node.js 22 或更高版本）。请重新运行出海指挥舱安装包修复。'}
    $server=Join-Path $Work 'src\web-audio-server.js'
    if(-not(Test-Path -LiteralPath $server)){throw '网页语音组件还没更新好，请退出指挥舱后重新打开。'}
    $readyPath=Join-Path $Root ('web-audio-'+[Guid]::NewGuid().ToString('N')+'.json')
    $psi=New-Object Diagnostics.ProcessStartInfo
    $psi.FileName=$node
    $psi.Arguments='"'+$server+'" --root "'+(Join-Path $Root 'transcription-data')+'" --ready "'+$readyPath+'" --parent '+$PID
    $psi.WorkingDirectory=$Work;$psi.UseShellExecute=$false;$psi.CreateNoWindow=$true
    $psi.EnvironmentVariables['SIGNAL_BUNDLED_TRANSCRIPTION']=Join-Path $Here 'bundled\transcription'
    $process=New-Object Diagnostics.Process;$process.StartInfo=$psi
    [void]$process.Start()
    $script:btWebAudio492=@{process=$process;readyPath=$readyPath;ready=$null}
    try {
        $deadline=(Get-Date).AddSeconds(6)
        while((Get-Date)-lt $deadline){
            if($process.HasExited){throw '本地语音服务未能启动，请检查 Node.js 和语音运行库'}
            if(Test-Path -LiteralPath $readyPath){
                $ready=Get-Content -LiteralPath $readyPath -Raw -Encoding UTF8|ConvertFrom-Json
                if($ready.version -ne 1 -or [int]$ready.pid -ne $process.Id -or [int]$ready.port -lt 1024 -or [int]$ready.port -gt 65535 -or [string]$ready.token -notmatch '^[A-Za-z0-9_-]{43}$'){throw '本地语音服务状态无效'}
                $script:btWebAudio492.ready=$ready;return $ready
            }
            Start-Sleep -Milliseconds 50
        }
        throw '本地语音服务启动超时，请重启面板后重试'
    } catch {Stop-BTWebAudio492;throw}
}
function Invoke-BTWebAudio492($req,$res) {
    $origin=[string]$req.Headers['Origin']
    if($req.HttpMethod -eq 'OPTIONS' -and [Net.IPAddress]::IsLoopback($req.RemoteEndPoint.Address) -and $req.Headers['Host'] -eq '127.0.0.1:7790' -and ($script:BeyondExtensionOrigins -ccontains $origin) -and $req.Headers['Access-Control-Request-Method'] -eq 'POST'){
        $headers=([string]$req.Headers['Access-Control-Request-Headers']).ToLowerInvariant().Split(',')
        if(@($headers|Where-Object{$_.Trim() -and $_.Trim() -notin @('content-type','x-beyond-audio')}).Count -gt 0){Send-Json $res @{error='语音预检来源无效'} 403;return}
        $res.Headers['Access-Control-Allow-Origin']=$origin;$res.Headers['Access-Control-Allow-Methods']='POST';$res.Headers['Access-Control-Allow-Headers']='Content-Type, X-Beyond-Audio';$res.Headers['Vary']='Origin';$res.StatusCode=204;$res.Close();return
    }
    if(-not [Net.IPAddress]::IsLoopback($req.RemoteEndPoint.Address) -or [string]$req.Headers['Host'] -ne '127.0.0.1:7790' -or
        -not ($script:BeyondExtensionOrigins -ccontains $origin) -or $req.Headers['X-Beyond-Audio'] -ne '1' -or $req.HttpMethod -ne 'POST'){
        Send-Json $res @{error='语音接口仅供本机指挥舱使用'} 403;return
    }
    $res.Headers['Access-Control-Allow-Origin']=$origin;$res.Headers['Vary']='Origin'
    if($req.ContentLength64 -lt 0 -or $req.ContentLength64 -gt 37748736){Send-Json $res @{error='语音请求过大'} 413;return}
    $reader=New-Object IO.StreamReader($req.InputStream,[Text.Encoding]::UTF8)
    try{$text=$reader.ReadToEnd()}finally{$reader.Dispose()}
    $ready=Get-BTWebAudio492
    $web=[Net.HttpWebRequest]::Create(('http://127.0.0.1:'+$ready.port+'/'))
    $web.Method='POST';$web.Proxy=$null;$web.Timeout=20000;$web.ReadWriteTimeout=20000;$web.ContentType='application/json';$web.Headers['Authorization']='Bearer '+$ready.token
    try {
        $bytes=[Text.Encoding]::UTF8.GetBytes($text);$web.ContentLength=$bytes.Length
        $stream=$web.GetRequestStream();try{$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}
        $response=$web.GetResponse();$replyReader=New-Object IO.StreamReader($response.GetResponseStream(),[Text.Encoding]::UTF8)
        try{$reply=$replyReader.ReadToEnd();Send-Json $res ($reply|ConvertFrom-Json)}finally{$replyReader.Dispose();$response.Dispose()}
    } catch [Net.WebException] {
        $response=$_.Exception.Response
        if($response){$errReader=New-Object IO.StreamReader($response.GetResponseStream(),[Text.Encoding]::UTF8);try{$body=$errReader.ReadToEnd()|ConvertFrom-Json}finally{$errReader.Dispose()};Send-Json $res $body ([int]$response.StatusCode)}
        else{Send-Json $res @{error='本地语音服务连接失败，请重试'} 503}
    } finally {$web.Abort()}
}
