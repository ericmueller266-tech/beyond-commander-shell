using System;
using System.Windows.Forms;

namespace BeyondShell;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        // 高 DPI 下嵌进来的浏览器尺寸才对得上
        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new MainForm());
    }
}
