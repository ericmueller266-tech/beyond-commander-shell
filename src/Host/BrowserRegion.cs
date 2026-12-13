using System.Runtime.InteropServices;

namespace BeyondShell;

internal static class BrowserRegion
{
    [DllImport("gdi32.dll")] static extern nint CreateRoundRectRgn(int x,int y,int r,int b,int ew,int eh);
    [DllImport("gdi32.dll")] static extern nint CreateRectRgn(int x,int y,int r,int b);

    internal static int? SignalTop(int clientY,int clientHeight,double viewportPixels,uint dpi)
    {
        if(!double.IsFinite(viewportPixels)||viewportPixels<1||clientY<0||clientHeight<1)return null;
        double top=clientY+clientHeight-Math.Round(viewportPixels,MidpointRounding.AwayFromZero);
        if(top < -1 || top > 100*Math.Max(1,dpi/96.0))return null;
        return Math.Max(0,(int)top);
    }

    internal static nint Create(int x,int y,int right,int bottom,int radius)
    {
        if (right<=x || bottom<=y) return 0;
        int diameter = Math.Min(Math.Min(right-x,bottom-y),2*Math.Clamp(radius,0,128));
        if (diameter>1)
        {
            // GDI round rectangles end one pixel earlier than rectangular regions.
            nint region=CreateRoundRectRgn(x,y,right+1,bottom+1,diameter,diameter);
            if (region!=0) return region;
        }
        return CreateRectRgn(x,y,right,bottom);
    }
}
