using System.ComponentModel;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace BeyondShell;

// Premultiplied alpha keeps fur edges clear and lets clicks pass through empty pixels.
internal sealed class PetSurface : IDisposable
{
    [StructLayout(LayoutKind.Sequential)]
    struct BitmapInfo {
        public uint size;
        public int width,height;
        public ushort planes,bits;
        public uint compression,imageSize;
        public int xPels,yPels;
        public uint colors,important;
    }
    [StructLayout(LayoutKind.Sequential, Pack=1)]
    struct Blend { public byte op, flags, alpha, format; }
    [DllImport("gdi32", SetLastError=true)]
    static extern nint CreateDIBSection(nint dc, ref BitmapInfo info, uint usage, out nint bits, nint section, uint offset);
    [DllImport("user32", SetLastError=true)]
    static extern bool UpdateLayeredWindow(nint hwnd, nint destDc, nint destPoint, ref Size size,
        nint sourceDc, ref Point source, uint key, ref Blend blend, uint flags);

    readonly nint dc, dib, previous;
    readonly Bitmap image;
    public Size Size {get;}
    public PetSurface(Size size)
    {
        Size=size;
        var info=new BitmapInfo { size=(uint)Marshal.SizeOf<BitmapInfo>(),width=size.Width,height=-size.Height,planes=1,bits=32 };
        dc=W.CreateCompatibleDC(0);
        if(dc==0)throw new Win32Exception();
        try {
            dib=CreateDIBSection(dc,ref info,0,out var bits,0,0);
            if(dib==0)throw new Win32Exception();
            previous=W.SelectObject(dc,dib);
            image=new Bitmap(size.Width,size.Height,size.Width*4,PixelFormat.Format32bppPArgb,bits);
        }catch{Dispose();throw;}
    }
    public bool Paint(nint hwnd,Action<Graphics> draw)
    {
        using(var g=Graphics.FromImage(image)){g.Clear(Color.Transparent);draw(g);}
        var blend=new Blend {alpha=255,format=1};var size=Size;var origin=Point.Empty;
        return UpdateLayeredWindow(hwnd,0,0,ref size,dc,ref origin,0,ref blend,2);
    }
    public void Dispose()
    {
        image?.Dispose();
        if(previous!=0)W.SelectObject(dc,previous);
        if(dib!=0)W.DeleteObject(dib);
        if(dc!=0)W.DeleteDC(dc);
    }
}
