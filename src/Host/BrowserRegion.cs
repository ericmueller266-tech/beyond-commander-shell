using System.Runtime.InteropServices;

namespace BeyondShell;

internal static class BrowserRegion
{
    [DllImport("gdi32.dll")] static extern nint CreateRoundRectRgn(int x,int y,int r,int b,int ew,int eh);
    [DllImport("gdi32.dll")] static extern nint CreateRectRgn(int x,int y,int r,int b);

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
