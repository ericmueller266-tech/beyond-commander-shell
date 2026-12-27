param([switch]$RenameOnly,[string]$Apply='',[switch]$Reset)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
function Write-ShortcutIcon([string]$imagePath,[string]$directory) {
    [void][IO.Directory]::CreateDirectory($directory)
    $digest=(Get-FileHash -LiteralPath $imagePath).Hash
    $iconPath=Join-Path $directory ("icon-"+$digest+".ico")
    if(Test-Path -LiteralPath $iconPath -PathType Leaf){return $iconPath}
    $tmp=Join-Path $directory (([Guid]::NewGuid()).ToString()+'.tmp')
    try {
        if([IO.Path]::GetExtension($imagePath) -ieq '.ico'){
            $ico=[Drawing.Icon]::new($imagePath)
            try{[IO.File]::Copy($imagePath,$tmp)}finally{$ico.Dispose()}
        }else{
            $image=[Drawing.Image]::FromFile($imagePath)
            try {
                $sizes=@(16,24,32,48,64,128,256)
                $frames=@(foreach($size in $sizes){
                    $bitmap=[Drawing.Bitmap]::new($size,$size)
                    $output=[IO.MemoryStream]::new()
                    try {
                        $graphics=[Drawing.Graphics]::FromImage($bitmap)
                        try{
                            $graphics.InterpolationMode=[Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                            $factor=$size/[double][Math]::Max($image.Width,$image.Height)
                            $w=[Math]::Max(1,[int]($image.Width*$factor));$h=[Math]::Max(1,[int]($image.Height*$factor))
                            $graphics.DrawImage($image,[int](($size-$w)/2),[int](($size-$h)/2),$w,$h)
                        }finally{$graphics.Dispose()}
                        $bitmap.Save($output,[Drawing.Imaging.ImageFormat]::Png)
                        ,($output.ToArray())
                    }finally{$bitmap.Dispose();$output.Dispose()}
                })
                $writer=[IO.BinaryWriter]::new([IO.File]::Create($tmp))
                try{
                    $writer.Write([uint16]0);$writer.Write([uint16]1);$writer.Write([uint16]$sizes.Count)
                    $offset=6+16*$sizes.Count
                    for($i=0;$i -lt $sizes.Count;$i++){
                        $side=[byte]($sizes[$i]%256)
                        $writer.Write($side);$writer.Write($side);$writer.Write([uint16]0)
                        $writer.Write([uint16]1);$writer.Write([uint16]32);$writer.Write([uint32]$frames[$i].Length)
                        $writer.Write([uint32]$offset);$offset+=$frames[$i].Length
                    }
                    foreach($frame in $frames){$writer.Write([byte[]]$frame)}
                }finally{$writer.Dispose()}
            }finally{$image.Dispose()}
        }
        [IO.File]::Move($tmp,$iconPath)
    }finally{if([IO.File]::Exists($tmp)){[IO.File]::Delete($tmp)}}
    return $iconPath
}
function Set-CommanderDesktopIcon($desktop,$exe,$iconPath,[bool]$createMissing=$true) {
    $shell=New-Object -ComObject WScript.Shell
    try {
        $found=$false
        foreach($file in @(Get-ChildItem -LiteralPath $desktop -Filter '*.lnk' -File)){
            $link=$shell.CreateShortcut($file.FullName)
            try {
                if($link.TargetPath -ine $exe){continue}
                $link.IconLocation="$iconPath,0";$link.Save();$found=$true
                [CommanderIconNotify]::Item($file.FullName)
            }finally{[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($link)}
        }
        if(!$found -and $createMissing){
            $name=[IO.Path]::GetFileNameWithoutExtension($exe)
            $dest=Join-Path $desktop ($name+'.lnk')
            $n=1
            while(Test-Path -LiteralPath $dest){$dest=Join-Path $desktop ($name+" ($n).lnk");$n++}
            $new=$shell.CreateShortcut($dest)
            try{$new.TargetPath=$exe;$new.WorkingDirectory=[IO.Path]::GetDirectoryName($exe);$new.IconLocation="$iconPath,0";$new.Save()}
            finally{[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($new)}
        }
    }finally{[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($shell)}
}
if (!('CommanderIconNotify' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class CommanderIconNotify {
    [DllImport("shell32.dll", CharSet=CharSet.Unicode)]
    private static extern void SHChangeNotify(int ev, uint flags, string path, IntPtr unused);
    public static void Item(string path) { SHChangeNotify(0x2000, 5, path, IntPtr.Zero); }
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern bool MoveFileEx(string source, string destination, uint flags);
    public static void Publish(string source, string destination) {
        if (!MoveFileEx(source, destination, 0x1 | 0x8))
            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    }
}
'@
}
function Save-WindowIcon($directory,$leaf) {
    [IO.Directory]::CreateDirectory($directory) | Out-Null
    $marker=Join-Path $directory 'window-icon.txt'
    $temp=Join-Path $directory ([Guid]::NewGuid().ToString()+'.tmp')
    try{
        [IO.File]::WriteAllText($temp,$leaf)
        [CommanderIconNotify]::Publish($temp,$marker)
    }finally{if([IO.File]::Exists($temp)){[IO.File]::Delete($temp)}}
}
function Sync-CommanderLinkName([string]$directory,[string]$exe,[string]$name) {
    if (![IO.Directory]::Exists($directory)) { return }
    $shell=New-Object -ComObject WScript.Shell
    try {
        foreach ($f in @(Get-ChildItem -LiteralPath $directory -File -Filter '*.lnk')) {
            $link=$shell.CreateShortcut($f.FullName)
            try {
                if ($link.TargetPath -ine $exe -or $link.Arguments) { continue }
                $leaf=($name -replace '[<>:"/\\|?*\x00-\x1f]','_').TrimEnd(' ','.')
                if (!$leaf) { $leaf='出海指挥舱' }
                if ($leaf -match '^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)') { $leaf='_'+$leaf }
                $dest=Join-Path $directory ($leaf+'.lnk')
                $i=2
                while ($dest -ine $f.FullName -and [IO.File]::Exists($dest)) { $dest=Join-Path $directory ("$leaf ($i).lnk");$i++ }
                $link.Description=$name
                $link.Save()
                if ($dest -ine $f.FullName) { [IO.File]::Move($f.FullName,$dest) }
                [CommanderIconNotify]::Item($dest)
            } finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($link) }
        }
    } finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($shell) }
}
if ($RenameOnly) {
    $name=$env:BEYOND_SHORTCUT_NAME
    if (!$name -or $name.Length -gt 40) { throw '无效的显示名称' }
    $exe=Join-Path (Split-Path $PSScriptRoot -Parent) '出海指挥舱.exe'
    $pins=Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar'
    Sync-CommanderLinkName ([Environment]::GetFolderPath('DesktopDirectory')) $exe $name
    Sync-CommanderLinkName $pins $exe $name
    $directory=Join-Path $env:LOCALAPPDATA 'BeyondCommander\Appearance'
    [void][IO.Directory]::CreateDirectory($directory)
    [IO.File]::WriteAllText((Join-Path $directory 'shortcut-name.txt'),$name)
    'OK'
    return
}
function Set-CommanderIcon([string]$exe,[string]$icon){
    if(![IO.File]::Exists($exe)){throw '找不到指挥舱主程序。'}
    Set-CommanderDesktopIcon ([Environment]::GetFolderPath('DesktopDirectory')) $exe $icon
    $leaf=if($icon -ieq $exe){'default'}else{[IO.Path]::GetFileName($icon)}
    Save-WindowIcon (Join-Path $env:LOCALAPPDATA 'BeyondCommander\Appearance') $leaf
    $pins=Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar'
    if([IO.Directory]::Exists($pins)){Set-CommanderDesktopIcon $pins $exe $icon $false}
}
# 指挥舱设置面板里直接换图标（不弹窗口）：-Apply <图片或 ICO>，-Reset 恢复默认
if($Apply -or $Reset){
    $exe=Join-Path (Split-Path $PSScriptRoot -Parent) '出海指挥舱.exe'
    try{
        if($Reset){Set-CommanderIcon $exe $exe}
        else{
            if(![IO.File]::Exists($Apply)){throw '找不到选中的图片。'}
            Set-CommanderIcon $exe (Write-ShortcutIcon $Apply (Join-Path $env:LOCALAPPDATA 'BeyondCommander\Appearance'))
        }
        'OK'
    }catch{'ERR '+$_.Exception.Message}
    return
}
if($MyInvocation.InvocationName -ne '.'){
    $root=Split-Path $PSScriptRoot -Parent
    $exe=Join-Path $root '出海指挥舱.exe'
    $form=New-Object Windows.Forms.Form
    $form.Text='指挥舱图标';$form.StartPosition='CenterScreen';$form.AutoScaleMode='Dpi';$form.ClientSize=[Drawing.Size]::new(340,104)
    $form.FormBorderStyle='FixedDialog';$form.MaximizeBox=$false;$form.MinimizeBox=$false
    $pick=New-Object Windows.Forms.Button;$pick.Text='选择图片或 ICO';$pick.SetBounds(16,16,178,36)
    $resetButton=New-Object Windows.Forms.Button;$resetButton.Text='恢复默认';$resetButton.SetBounds(204,16,120,36)
    $info=New-Object Windows.Forms.Label;$info.AutoEllipsis=$true;$info.SetBounds(16,64,310,30);$info.Text='应用到桌面快捷方式和任务栏图标。'
    $form.Controls.AddRange(@($pick,$resetButton,$info))
    function Apply-Icon($icon){
        Set-CommanderIcon $exe $icon
        $info.Text='桌面快捷方式和任务栏图标已更新。'
    }
    $pick.Add_Click({
        $dialog=New-Object Windows.Forms.OpenFileDialog
        try{
            $dialog.Filter='图标与图片|*.ico;*.png;*.jpg;*.jpeg;*.bmp'
            if($dialog.ShowDialog($form) -eq 'OK'){
                $icon=Write-ShortcutIcon $dialog.FileName (Join-Path $env:LOCALAPPDATA 'BeyondCommander\Appearance')
                Apply-Icon $icon
            }
        }catch{$info.Text=$_.Exception.Message}finally{$dialog.Dispose()}
    })
    $resetButton.Add_Click({try{Apply-Icon $exe}catch{$info.Text=$_.Exception.Message}})
    try{[void]$form.ShowDialog()}finally{$form.Dispose()}
}
