$ErrorActionPreference='Stop'
$asm=[Reflection.Assembly]::LoadFrom((Resolve-Path ./bin/Release/net8.0-windows/win-x64/BeyondShell.dll))
$pt=$asm.GetType('BeyondShell.Pin')
$compose=$asm.GetType('BeyondShell.PinnedTabs').GetMethod('Compose')
$pool=[Activator]::CreateInstance([System.Collections.Generic.List`1].MakeGenericType($pt))
$pin=[Activator]::CreateInstance($pt)
$pin.id='p'
$pin.url='https://example.org/chat?id=1'
$pin.lastUrl='https://example.org/chat?id=2'
$pin.target='old'
$pool.Add($pin)
$bound=[Collections.Generic.HashSet[string]]::new()
function Test-PinRestore($urls,$expected,$size){
$pages=[Collections.Generic.List[System.Text.Json.Nodes.JsonObject]]::new()
foreach($url in $urls){$pages.Add([System.Text.Json.Nodes.JsonNode]::Parse((@{url=$url;id="tab$($pages.Count)"}|ConvertTo-Json)))}
$rows=$compose.Invoke($null,@($pool,$pages,[Action]{},$bound))
if([string]$rows[0]['id'] -ne $expected -or $rows.Count -ne $size){throw "unexpected result $rows"}
Write-Output "PASS target=$expected count=$size"
}
Test-PinRestore @('https://example.org/chat?id=3') '' 2
Test-PinRestore @($pin.url,$pin.url) '' 3
Test-PinRestore @($pin.url,$pin.lastUrl) 'tab1' 2
Test-PinRestore @($pin.url) '' 2
$bound.Clear()
Test-PinRestore @($pin.url) 'tab0' 1
Test-PinRestore @($pin.url,$pin.url) 'tab0' 2