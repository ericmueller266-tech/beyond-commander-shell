param()
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
$version='67.0.401'
$expected='1b4818d8291b05d317e7ec0022239b058b5481cfb1cde9274b14fe3022cd778e'
$url='https://github.com/ericmueller266-tech/beyond-commander-shell/releases/download/build-401/BeyondCommander-Setup.exe'
$root=Split-Path -Parent $PSScriptRoot
$dir=$null
try {
    $choice=[Windows.Forms.MessageBox]::Show("回退到 $version 将重新运行该版本的安装向导。请先退出指挥舱并保存草稿。请在向导中确认原安装目录。回退程序不会自动恢复旧配置。选择「是」下载正式包，「否」选择本地安装包。",'出海指挥舱 · 版本恢复','YesNoCancel','Question','Button3')
    if($choice -eq 'Cancel'){return}
    $mutex=$null
    if([Threading.Mutex]::TryOpenExisting('Local\BeyondCommanderShell',[ref]$mutex)){$mutex.Dispose();throw '请先退出指挥舱，再重试。'}
    $dir=Join-Path ([IO.Path]::GetTempPath()) ('BeyondRestore-'+[guid]::NewGuid().ToString('N'))
    [IO.Directory]::CreateDirectory($dir)|Out-Null
    $file=Join-Path $dir 'BeyondCommander-Setup.exe'
    if($choice -eq 'Yes'){
        [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
        $ProgressPreference='SilentlyContinue'
        Invoke-WebRequest -Uri $url -OutFile $file -UseBasicParsing -TimeoutSec 240
    }else{
        $dialog=New-Object Windows.Forms.OpenFileDialog
        $dialog.Filter='安装程序 (*.exe)|*.exe'
        if($dialog.ShowDialog() -ne 'OK'){return}
        Copy-Item -LiteralPath $dialog.FileName -Destination $file
    }
    $read=[IO.File]::Open($file,'Open','Read','Read')
    try {
        if((Get-FileHash -InputStream $read -Algorithm SHA256).Hash -ne $expected){throw '文件校验失败，已停止。请选择 67.0.401 官方安装包。'}
        $config=Join-Path $root 'config.json'
        if(Test-Path -LiteralPath $config -PathType Leaf){
            $dst=Join-Path $root ('backups\before-rollback-'+(Get-Date -Format yyyyMMdd-HHmmss))
            [IO.Directory]::CreateDirectory($dst)|Out-Null
            Copy-Item -LiteralPath $config -Destination $dst
        }
        $setup=Start-Process -FilePath $file -ArgumentList ('/DIR="'+($root -replace '(\\+)$','$1$1')+'"') -Wait -PassThru
        if($setup.ExitCode -notin 0,2){throw "安装向导已退出，返回码 $($setup.ExitCode)。"}
    }finally{$read.Dispose()}
}catch{
    [Windows.Forms.MessageBox]::Show($_.Exception.Message,'版本恢复未完成','OK','Warning')|Out-Null
}finally{
    if($dir -and $file -and (Test-Path -LiteralPath $file)){Remove-Item -LiteralPath $file -ErrorAction SilentlyContinue}
    if($dir -and (Test-Path -LiteralPath $dir)){try{[IO.Directory]::Delete($dir,$false)}catch{}}
}
