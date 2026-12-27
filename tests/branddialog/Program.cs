namespace BeyondShell;

internal static class ShotsProgram
{
    [STAThread]
    static int Main(string[] args)
    {
        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        // 日志里的中文按钮名不变成问号（这是窗口程序，没有控制台，不能设 Console.OutputEncoding：直接按 UTF-8 写到标准输出）
        try { Console.SetOut(new StreamWriter(Console.OpenStandardOutput(), new System.Text.UTF8Encoding(false)) { AutoFlush = true }); } catch { }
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
        var fails = new List<string>();
        foreach (var theme in new[] { "dark", "light" })
            foreach (var c in cases)
            {
                BrandTheme.Mode = theme;
                using var f = new BrandDialog(c.text, c.caption, c.b, c.i, c.d, c.labels);
                f.LayoutNow();
                // 真的显示一次（放在屏幕外）：正文 Label、TextBox 这些子控件要在窗口显示时才建出来，不显示的话截图里没有正文
                f.StartPosition = FormStartPosition.Manual; f.ShowInTaskbar = false;
                f.Location = new Point(-32000, -32000);
                f.Show();
                Application.DoEvents();
                using var bmp = new Bitmap(f.Width, f.Height);
                f.DrawToBitmap(bmp, new Rectangle(0, 0, f.Width, f.Height));
                string file = Path.Combine(outDir, theme + "-" + c.name + ".png");
                bmp.Save(file);
                Console.WriteLine("shot " + file + " " + f.Width + "x" + f.Height + " dpi " + f.DeviceDpi);
                var bad = Check(f, bmp, theme == "dark", c.text, out string info);
                Console.WriteLine((bad.Count == 0 ? "fit ok   " : "fit FAIL ") + theme + "-" + c.name + " font=" + f.FontName + info + (bad.Count == 0 ? "" : " :: " + string.Join("; ", bad)));
                fails.AddRange(bad.Select(x => theme + "-" + c.name + ": " + x));
                f.Hide();
                n++;
            }
        if (fails.Count > 0) { foreach (var x in fails) Console.WriteLine("FAIL " + x); return 1; }
        return n == cases.Length * 2 ? 0 : 1;
    }

    // 排版检查：正文的字有没有被截掉（最后一行真的画出来了）、按钮的字放不放得下、有没有挤出窗口或叠在一起
    static List<string> Check(BrandDialog f, Bitmap bmp, bool dark, string expected, out string info)
    {
        var bad = new List<string>();
        var cs = f.ClientSize; float s = f.DeviceDpi / 96f;
        var body = f.BodyControl;
        var buttons = f.ButtonsUi.OrderBy(b => b.Left).ToList();
        int buttonsTop = buttons.Min(b => b.Top);
        if (body.Left < 0 || body.Right > cs.Width || body.Bottom > buttonsTop) bad.Add("body " + body.Bounds + " outside the window or under the buttons");
        info = "";
        // DrawToBitmap 不保证画出原生编辑框。直接验证正文完整、控件可见以及末行能滚到。
        var content = (Control)f.BodyBox ?? body;
        if (content == null || !content.Visible || content.Text.ReplaceLineEndings() != expected.ReplaceLineEndings())
            bad.Add("missing, hidden or incomplete body");
        if (body is Label lbl)
        {
            int need = lbl.GetPreferredSize(new Size(lbl.Width, 0)).Height;
            if (need > lbl.Height) bad.Add("body text needs " + need + "px but has " + lbl.Height + "px");
            int lh = lbl.Font.Height;
            // 最后一行所在的那一条（不含上一行）：里面必须有字
            int inkLast = Ink(bmp, new Rectangle(lbl.Left, lbl.Bottom - lh + 2, lbl.Width, lh - 2), dark);
            if (inkLast < 8) bad.Add("last line of the body text is not visible (ink " + inkLast + ")");
            info = " body=label " + Math.Max(1, (int)Math.Round(need / (double)lh)) + " lines " + need + "/" + lbl.Height + "px lastLineInk=" + inkLast;
        }
        else if (f.BodyBox != null)
        {
            var box = f.BodyBox;
            if (!box.Multiline || box.ScrollBars is not (ScrollBars.Vertical or ScrollBars.Both) ||
                box.ClientSize.Height < box.Font.Height || box.ClientSize.Width < box.Font.Height)
                bad.Add("scrolling body cannot display a line");
            if (box.TextLength > 0)
            {
                box.Select(box.TextLength, 0);
                box.ScrollToCaret();
                var end = box.GetPositionFromCharIndex(box.TextLength - 1);
                if (end.Y < 0 || end.Y >= box.ClientSize.Height) bad.Add("cannot scroll to the final line");
            }
            int ink = Ink(bmp, body.Bounds, dark);
            info = " body=scroll box " + body.Width + "x" + body.Height + " ink=" + ink + (ink < 50 ? " (note: box text not captured in this picture)" : "");
        }
        else bad.Add("unknown body control " + body?.GetType().Name);
        int titleInk = Ink(bmp, f.TitleRect, dark);
        if (titleInk < 20) bad.Add("title not drawn (ink " + titleInk + ")");
        for (int i = 0; i < buttons.Count; i++)
        {
            var b = buttons[i];
            int tw = TextRenderer.MeasureText(b.Text, b.Font, Size.Empty, TextFormatFlags.SingleLine | TextFormatFlags.NoPadding).Width;
            if (tw > b.Width - (int)Math.Ceiling(3 * s) - 2) bad.Add("button '" + b.Text + "' text " + tw + "px does not fit " + b.Width + "px");
            if (b.Left < 0 || b.Right > cs.Width || b.Bottom > cs.Height) bad.Add("button '" + b.Text + "' " + b.Bounds + " outside the window " + cs);
            if (i > 0 && buttons[i - 1].Right > b.Left) bad.Add("buttons '" + buttons[i - 1].Text + "' and '" + b.Text + "' overlap");
        }
        info += " buttons=" + string.Join("|", buttons.Select(b => b.Text + ":" + b.Width));
        return bad;
    }

    // 字的像素：深色主题里明显比背景亮的点，浅色主题里明显比背景暗的点（背景、光晕、边框都不会被算进去）
    static int Ink(Bitmap bmp, Rectangle r, bool dark)
    {
        r.Intersect(new Rectangle(0, 0, bmp.Width, bmp.Height));
        int n = 0;
        for (int y = r.Top; y < r.Bottom; y++)
            for (int x = r.Left; x < r.Right; x++)
            {
                var c = bmp.GetPixel(x, y);
                int lum = (c.R * 299 + c.G * 587 + c.B * 114) / 1000;
                if (dark ? lum > 110 : lum < 150) n++;
            }
        return n;
    }
}
