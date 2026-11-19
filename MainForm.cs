using System;
using System.Drawing;
using System.Windows.Forms;

namespace BeyondShell;

public sealed class MainForm : Form
{
    private readonly Panel _sidebar;
    private readonly Panel _host;
    private readonly Label _status;
    private readonly ChromeEmbedder _embedder = new();

    public MainForm()
    {
        Text = "出海指挥舱 · C# 外壳预览 (切片 R0)";
        Width = 1200;
        Height = 800;
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(28, 32, 44);
        Font = new Font("Microsoft YaHei UI", 9f);

        _host = new Panel { Dock = DockStyle.Fill, BackColor = Color.FromArgb(12, 14, 20) };
        _sidebar = new Panel { Dock = DockStyle.Left, Width = 248, BackColor = Color.FromArgb(22, 25, 35) };

        var title = new Label
        {
            Text = "出海指挥舱",
            ForeColor = Color.White,
            Font = new Font("Microsoft YaHei UI", 15f, FontStyle.Bold),
            AutoSize = true,
            Location = new Point(18, 20),
        };
        var subtitle = new Label
        {
            Text = "C# 外壳 · 嵌窗口切片",
            ForeColor = Color.FromArgb(150, 160, 180),
            AutoSize = true,
            Location = new Point(18, 54),
        };
        var openBtn = new Button
        {
            Text = "打开并嵌入 Chrome 窗口",
            Location = new Point(18, 94),
            Width = 212,
            Height = 42,
            FlatStyle = FlatStyle.Flat,
            ForeColor = Color.White,
            BackColor = Color.FromArgb(48, 110, 240),
        };
        openBtn.FlatAppearance.BorderSize = 0;
        openBtn.Click += OnOpenClick;

        _status = new Label
        {
            Text = "就绪。点上面的按钮，验证能不能把一个真实 Chrome 窗口嵌进右边。",
            ForeColor = Color.FromArgb(150, 160, 180),
            Location = new Point(18, 156),
            Width = 212,
            Height = 420,
        };

        _sidebar.Controls.Add(_status);
        _sidebar.Controls.Add(openBtn);
        _sidebar.Controls.Add(subtitle);
        _sidebar.Controls.Add(title);

        Controls.Add(_host);
        Controls.Add(_sidebar);

        _host.Resize += (_, _) => _embedder.Resize(_host.ClientSize);
        FormClosing += (_, _) => _embedder.Release();
    }

    private void OnOpenClick(object? sender, EventArgs e)
    {
        try
        {
            _embedder.LaunchAndEmbed(_host, SetStatus);
        }
        catch (Exception ex)
        {
            SetStatus("出错：" + ex.Message);
        }
    }

    private void SetStatus(string text)
    {
        if (_status.InvokeRequired)
        {
            _status.BeginInvoke(() => _status.Text = text);
            return;
        }
        _status.Text = text;
    }
}
