namespace BeyondShell;

internal static class ShotsProgram
{
    [STAThread]
    static int Main(string[] args)
    {
        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        string outDir = args.Length > 0 ? args[0] : Path.Combine(Environment.CurrentDirectory, "brand-dialog-shots");
        Directory.CreateDirectory(outDir);
        string longDetail = "System.InvalidOperationException: 示例错误信息（截图用）\r\n" + string.Join("\r\n", Enumerable.Range(1, 30).Select(i => "   at BeyondShell.Core.Example" + i + "() in C:\\build\\src\\Core\\Example.cs:line " + (100 + i)));
        var cases = new (string name, string text, string caption, MessageBoxButtons b, MessageBoxIcon i, MessageBoxDefaultButton d, string[] labels)[]
        {
            ("resource", "现在内存只剩 1.2 GB（约 8%），已经开着 9 个浏览器。\n\n再开一个浏览器（大约还要 0.5~1 GB 内存）可能会卡顿、掉线，甚至整台电脑卡死。建议先关掉几个暂时不用的浏览器或其他大型程序。\n\n仍然要打开吗？", "电脑资源紧张", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2, new[] { "仍然打开", "先不打开" }),
            ("guard", "指挥舱意外退出了。为防止中文误发，已经关掉了 ADS、比特和谷歌分身的浏览器。\n\n请重新打开出海指挥舱，再从指挥舱里打开浏览器。", "指挥舱意外退出", MessageBoxButtons.OK, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button1, null),
            ("info", "上一次退出还在收尾，请过几秒再打开。如果一直这样，请把程序目录里的 commander.log 发给客服。", "出海指挥舱", MessageBoxButtons.OK, MessageBoxIcon.Information, MessageBoxDefaultButton.Button1, null),
            ("crash", "出海指挥舱没能启动。请再打开一次；如果还是打不开，请把程序目录里的 commander.log 发给客服。\n\n技术信息：\n" + longDetail, "出海指挥舱启动失败", MessageBoxButtons.OK, MessageBoxIcon.Error, MessageBoxDefaultButton.Button1, null),
        };
        int n = 0;
        foreach (var theme in new[] { "dark", "light" })
            foreach (var c in cases)
            {
                BrandTheme.Mode = theme;
                using var f = new BrandDialog(c.text, c.caption, c.b, c.i, c.d, c.labels);
                f.LayoutNow();
                using var bmp = new Bitmap(f.Width, f.Height);
                f.DrawToBitmap(bmp, new Rectangle(0, 0, f.Width, f.Height));
                string file = Path.Combine(outDir, theme + "-" + c.name + ".png");
                bmp.Save(file);
                Console.WriteLine("shot " + file + " " + f.Width + "x" + f.Height + " dpi " + f.DeviceDpi);
                n++;
            }
        return n == cases.Length * 2 ? 0 : 1;
    }
}
