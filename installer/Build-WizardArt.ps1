# 使用指挥舱自己的图标，在构建目录生成 Inno Setup 的两张高分屏插图。
param([Parameter(Mandatory)][string]$Logo, [string]$Output = $PSScriptRoot)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$Output = (Resolve-Path -LiteralPath $Output).Path
$icon = [Drawing.Icon]::new((Resolve-Path -LiteralPath $Logo).Path, 256, 256)
try { $mark = $icon.ToBitmap() } finally { $icon.Dispose() }
function Write-WizardBitmap([string]$Name, [int]$Width, [int]$Height, [scriptblock]$Paint) {
    $bitmap = [Drawing.Bitmap]::new($Width, $Height, [Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $g = [Drawing.Graphics]::FromImage($bitmap)
    try {
        $g.SmoothingMode = 'AntiAlias'
        $g.InterpolationMode = 'HighQualityBicubic'
        $g.Clear([Drawing.Color]::White)
        & $Paint $g
        $bitmap.Save((Join-Path $Output $Name), [Drawing.Imaging.ImageFormat]::Bmp)
    } finally { $g.Dispose(); $bitmap.Dispose() }
}
try {
    Write-WizardBitmap 'WizardMark.bmp' 192 192 {
        param($g)
        $g.DrawImage($mark, 4, 4, 184, 184)
    }
    Write-WizardBitmap 'WizardCard.bmp' 1320 240 {
        param($g)
        $g.Clear([Drawing.Color]::FromArgb(255,250,246))
        $bg=[Drawing.Drawing2D.GraphicsPath]::new()
        $bg.AddArc(2,2,44,44,180,90)
        $bg.AddArc(1274,2,44,44,270,90)
        $bg.AddArc(1274,194,44,44,0,90)
        $bg.AddArc(2,194,44,44,90,90)
        $bg.CloseFigure()
        $blue=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(22,105,233))
        $paper=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(236,246,255))
        $border=[Drawing.Pen]::new([Drawing.Color]::FromArgb(181,211,255),2)
        $tick=[Drawing.Pen]::new([Drawing.Color]::White,5)
        try {
            $g.FillPath($paper,$bg)
            $g.SetClip($bg)
            $g.FillPolygon($blue,[Drawing.Point[]]@('42,43','64,35','86,43','84,65','64,81','44,65'))
            $g.DrawLines($tick,[Drawing.Point[]]@('53,56','61,64','75,50'))
            foreach($row in @(@(830,60,'#D6ECFF'),@(960,128,'#96CFFF'),@(1040,175,'#559BFA'),@(1150,185,'#206BD6'))){
                $wave=[Drawing.Drawing2D.GraphicsPath]::new()
                $ink=[Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml($row[2]))
                try{
                    $wave.AddBezier([int]$row[0],242,1190,235,1230,[int]$row[1],1325,[int]$row[1])
                    $wave.AddLine(1325,[int]$row[1],1325,245)
                    $wave.CloseFigure()
                    $g.FillPath($ink,$wave)
                }finally{$wave.Dispose();$ink.Dispose()}
            }
            $g.ResetClip()
            $g.DrawPath($border,$bg)
        }finally{$bg.Dispose();$blue.Dispose();$paper.Dispose();$border.Dispose();$tick.Dispose()}
    }
    Write-WizardBitmap 'WizardSea.bmp' 656 1256 {
        param($g)
        $box = [Drawing.Rectangle]::new(0, 0, 656, 1256)
        $sky = [Drawing.Drawing2D.LinearGradientBrush]::new($box, [Drawing.Color]::FromArgb(240,247,255), [Drawing.Color]::FromArgb(105,186,255), 68.0)
        try { $g.FillRectangle($sky, $box) } finally { $sky.Dispose() }
        $ring = [Drawing.Pen]::new([Drawing.Color]::FromArgb(126,255,255,255), 2)
        try {
            foreach ($r in 187,248,313,382,460) { $g.DrawEllipse($ring, (328-$r), (421-$r), (2*$r), (2*$r)) }
        } finally { $ring.Dispose() }
        $g.DrawImage($mark, 204, 297, 248, 248)
        function Add-Wave([int]$Left, [int]$Bend1, [int]$Bend2, [int]$Right, [string]$Color) {
            $path = [Drawing.Drawing2D.GraphicsPath]::new()
            $fill = [Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml($Color))
            try {
                $path.AddBezier(-2,$Left,230,$Bend1,364,$Bend2,658,$Right)
                $path.AddLine(658,$Right,658,1258)
                $path.AddLine(658,1258,-2,1258)
                $path.CloseFigure()
                $g.FillPath($fill,$path)
            } finally { $fill.Dispose(); $path.Dispose() }
        }
        Add-Wave 785 1010 626 717 '#D7F3FF'
        Add-Wave 766 728 1125 835 '#74CBFF'
        Add-Wave 960 989 700 745 '#439BFF'
        Add-Wave 988 780 905 995 '#2978EE'
        Add-Wave 1032 1203 900 928 '#1859CD'
        Add-Wave 1180 1110 1165 1040 '#143F99'
    }
} finally { $mark.Dispose() }