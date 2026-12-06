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
function Set-CommanderDesktopIcon($desktop,$exe,$iconPath) {
    $shell=New-Object -ComObject WScript.Shell
    try {
        $found=$false
        foreach($file in @(Get-ChildItem -LiteralPath $desktop -Filter '*.lnk' -File)){
            $link=$shell.CreateShortcut($file.FullName)
            try {
                if($link.TargetPath -ine $exe){continue}
                $link.IconLocation="$iconPath,0";$link.Save();$found=$true
            }finally{[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($link)}
        }
        if(!$found){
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
if($MyInvocation.InvocationName -ne '.'){
    $root=Split-Path $PSScriptRoot -Parent
    $exe=Join-Path $root '出海指挥舱.exe'
    $form=New-Object Windows.Forms.Form
    $form.Text='桌面快捷方式图标';$form.StartPosition='CenterScreen';$form.AutoScaleMode='Dpi';$form.ClientSize=[Drawing.Size]::new(340,104)
    $form.FormBorderStyle='FixedDialog';$form.MaximizeBox=$false;$form.MinimizeBox=$false
    $pick=New-Object Windows.Forms.Button;$pick.Text='选择图片或 ICO';$pick.SetBounds(16,16,178,36)
    $reset=New-Object Windows.Forms.Button;$reset.Text='恢复默认';$reset.SetBounds(204,16,120,36)
    $info=New-Object Windows.Forms.Label;$info.AutoEllipsis=$true;$info.SetBounds(16,64,310,30);$info.Text='应用到当前 Windows 用户的桌面。'
    $form.Controls.AddRange(@($pick,$reset,$info))
    function Apply-Icon($icon){
        if(![IO.File]::Exists($exe)){throw '找不到指挥舱主程序。'}
        Set-CommanderDesktopIcon ([Environment]::GetFolderPath('DesktopDirectory')) $exe $icon
        $info.Text='桌面快捷方式已更新。'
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
    $reset.Add_Click({try{Apply-Icon $exe}catch{$info.Text=$_.Exception.Message}})
    try{[void]$form.ShowDialog()}finally{$form.Dispose()}
}
