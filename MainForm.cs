using System;
using System.Drawing;
using System.Windows.Forms;

namespace BeyondShell;

public sealed class MainForm : Form
{
    private readonly Panel _host;
    private readonly FlowLayoutPanel _list;
    private readonly TextBox _url;
    private readonly BrowserHost _browsers;

    private static readonly Color Bg = Color.FromArgb(28, 32, 44);
    private static readonly Color SideBg = Color.FromArgb(22, 25, 35);
    private static readonly Color HostBg = Color.FromArgb(12, 14, 20);
    private static readonly Color Accent = Color.FromArgb(48, 110, 240);
    private static readonly Color Muted = Color.FromArgb(150, 160, 180);

    public MainForm()
    {
        Text = "出海指挥舱 · C# 外壳预览 (切片 R1：多窗口)";
        Width = 1240;
        Height = 820;
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Bg;
        Font = new Font("Microsoft YaHei UI", 9f);

        _host = new Panel { Dock = DockStyle.Fill, BackColor = HostBg };

        var sidebar = new Panel { Dock = DockStyle.Left, Width = 264, BackColor = SideBg };

        // 顶部：标题 + 地址框 + 开窗口按钮
        var head = new Panel { Dock = DockStyle.Top, Height = 168, BackColor = SideBg, Padding = new Padding(16, 16, 16, 8) };
        var title = new Label { Text = "出海指挥舱", ForeColor = Color.White, Font = new Font("Microsoft YaHei UI", 15f, FontStyle.Bold), AutoSize = true, Location = new Point(16, 16) };
        var subtitle = new Label { Text = "C# 外壳 · 多窗口骨架", ForeColor = Muted, AutoSize = true, Location = new Point(16, 50) };
        _url = new TextBox { Text = "https://web.whatsapp.com", Location = new Point(16, 84), Width = 232, BorderStyle = BorderStyle.FixedSingle, BackColor = Color.FromArgb(32, 36, 48), ForeColor = Color.White };
        var openBtn = new Button { Text = "＋ 打开新窗口", Location = new Point(16, 116), Width = 232, Height = 36, FlatStyle = FlatStyle.Flat, ForeColor = Color.White, BackColor = Accent };
        openBtn.FlatAppearance.BorderSize = 0;
        openBtn.Click += (_, _) => OpenFromBox();
        _url.KeyDown += (_, e) => { if (e.KeyCode == Keys.Enter) { e.SuppressKeyPress = true; OpenFromBox(); } };
        head.Controls.Add(openBtn);
        head.Controls.Add(_url);
        head.Controls.Add(subtitle);
        head.Controls.Add(title);

        // 中间：窗口列表
        _list = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoScroll = true, BackColor = SideBg, Padding = new Padding(8, 8, 8, 8) };

        // 底部：说明
        var foot = new Label { Dock = DockStyle.Bottom, Height = 64, ForeColor = Muted, BackColor = SideBg, Padding = new Padding(16, 6, 16, 10), Text = "开几个窗口，点左边切换、点 × 关闭；每个浏览器自带的顶栏都藏掉了，拖主窗口边缘看是否跟着缩放。" };

        sidebar.Controls.Add(_list);
        sidebar.Controls.Add(foot);
        sidebar.Controls.Add(head);

        Controls.Add(_host);
        Controls.Add(sidebar);

        _browsers = new BrowserHost(_host);
        _browsers.Changed += RebuildList;
        FormClosing += (_, _) => _browsers.CloseAll();

        RebuildList();
    }

    private void OpenFromBox()
    {
        string url = _url.Text.Trim();
        if (url.Length == 0) return;
        if (!url.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
            !url.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            url = "https://" + url;
        _browsers.OpenNew(url);
    }

    private void RebuildList()
    {
        _list.SuspendLayout();
        _list.Controls.Clear();

        if (_browsers.Items.Count == 0)
        {
            _list.Controls.Add(new Label { Text = "还没有窗口。\n上面输入网址，点「打开新窗口」。", ForeColor = Muted, AutoSize = true, Margin = new Padding(8, 8, 8, 8) });
        }

        foreach (BrowserHost.Item item in _browsers.Items)
        {
            bool active = _browsers.Active == item;

            var row = new Panel { Width = 232, Height = 46, Margin = new Padding(0, 0, 0, 6), BackColor = active ? Color.FromArgb(40, 46, 64) : Color.FromArgb(30, 34, 46) };

            var pick = new Button
            {
                Text = item.Name + "\n" + Shorten(item.Url) + "   · " + item.State,
                TextAlign = ContentAlignment.MiddleLeft,
                FlatStyle = FlatStyle.Flat,
                ForeColor = active ? Color.White : Muted,
                BackColor = Color.Transparent,
                Location = new Point(0, 0),
                Width = 192,
                Height = 46,
                Font = new Font("Microsoft YaHei UI", 8.5f),
            };
            pick.FlatAppearance.BorderSize = 0;
            BrowserHost.Item captured = item;
            pick.Click += (_, _) => _browsers.Select(captured);

            var close = new Button
            {
                Text = "×",
                FlatStyle = FlatStyle.Flat,
                ForeColor = Muted,
                BackColor = Color.Transparent,
                Location = new Point(196, 0),
                Width = 36,
                Height = 46,
                Font = new Font("Microsoft YaHei UI", 12f),
            };
            close.FlatAppearance.BorderSize = 0;
            close.Click += (_, _) => _browsers.Close(captured);

            row.Controls.Add(close);
            row.Controls.Add(pick);
            _list.Controls.Add(row);
        }

        _list.ResumeLayout();
    }

    private static string Shorten(string url)
    {
        string s = url.Replace("https://", "").Replace("http://", "");
        return s.Length > 30 ? s.Substring(0, 30) + "…" : s;
    }
}
