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