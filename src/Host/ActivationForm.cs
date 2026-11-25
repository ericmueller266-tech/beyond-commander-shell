using System.Drawing;

namespace BeyondShell;

// 授权关卡：启动时（确认只开一个之后、正式初始化之前）查一下 license.key。
// 有有效授权就直接过；没有就弹一个独立的小窗口让你激活。独立窗口，和主界面、锁屏那套完全分开，拦不住也拖不垮正在跑的东西。
internal static class LicenseGate
{
    static string KeyPath => Path.Combine(Paths.ROOT, "license.key");

    // true = 已授权（或没启用授权）可以继续；false = 用户没激活就关掉了窗口，应当退出
    public static bool Ensure()
    {
        if (!License.Active) return true;   // 没开强制（Enforce=false）或没配公钥：直接放行
        string existing = null;
        try { if (File.Exists(KeyPath)) existing = File.ReadAllText(KeyPath); } catch { }
        string why = "";
        if (!string.IsNullOrWhiteSpace(existing) && License.Verify(existing, out why) != null) return true;
        // 授权文件坏了（断电留下的空文件等）：试上一次保存前的那份，有效就写回，不用客户重新输激活码
        try
        {
            string bak = File.Exists(KeyPath + ".bak") ? File.ReadAllText(KeyPath + ".bak") : null;
            if (!string.IsNullOrWhiteSpace(bak) && License.Verify(bak, out _) != null)
            {
                Log.Write("license key restored from bak");
                try { DurableFile.WriteText(KeyPath, bak.Trim()); } catch { }
                return true;
            }
        }
        catch { }

        // 激活窗口放到单独的 STA 线程上跑。直接在主线程上 ShowDialog 会动到主线程的 COM 单元状态，
        // 之后 WebView2 初始化就报 RPC_E_CHANGED_MODE(0x80010106)、整个卡死——第一次装、激活后那一次必崩。
        // 放到自己的线程上弹，主线程的 COM 状态不受影响，WebView2 照常初始化。
        bool ok = false;
        var th = new Thread(() =>
        {
            try { using var form = new ActivationForm(why); ok = form.ShowDialog() == DialogResult.OK; }
            catch (Exception e) { Log.Write("activation form", e.Message); }
        }) { IsBackground = false, Name = "activation" };
        th.SetApartmentState(ApartmentState.STA);
        th.Start();
        th.Join();
        return ok;
    }

    public static bool Save(string code)
    {
        try
        {
            DurableFile.WriteText(KeyPath, code.Trim(), keepBak: true);   // 真正落盘后再替换，上一份留成 .bak
            return true;
        }
        catch (Exception e) { Log.Write("license save", e.Message); return false; }
    }
}

internal sealed class ActivationForm : Form
{
    readonly TextBox codeBox;
    readonly Label errLabel;

    public ActivationForm(string priorReason)
    {
        Text = "激活 · 出海指挥舱";
        FormBorderStyle = FormBorderStyle.FixedDialog;
        StartPosition = FormStartPosition.CenterScreen;
        MaximizeBox = false; MinimizeBox = false;
        AutoScaleMode = AutoScaleMode.Dpi;
        BackColor = Color.FromArgb(2, 5, 13);
        ForeColor = Color.FromArgb(222, 230, 242);
        Font = new Font("Microsoft YaHei UI", 9.5f);
        ClientSize = new Size(460, 430);
        try { string ico = Path.Combine(Paths.UI_DIR, "icon.ico"); if (File.Exists(ico)) Icon = new Icon(ico); } catch { }

        var root = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(22, 20, 22, 18), ColumnCount = 1, BackColor = Color.Transparent };
        root.RowStyles.Clear();
        Controls.Add(root);

        Label L(string text, float size, bool dim = false, FontStyle style = FontStyle.Regular) =>
            new Label { Text = text, AutoSize = true, Margin = new Padding(0, 0, 0, 6), MaximumSize = new Size(416, 0), ForeColor = dim ? Color.FromArgb(150, 165, 185) : ForeColor, Font = new Font(Font.FontFamily, size, style) };

        root.Controls.Add(L("激活出海指挥舱", 15f, false, FontStyle.Bold));
        if (!string.IsNullOrWhiteSpace(priorReason))
            root.Controls.Add(L("原来的授权已失效：" + priorReason, 9f, true));

        root.Controls.Add(L("① 把下面这台电脑的「机器码」发给卖家：", 10f));

        var mid = License.MachineId();
        var midBox = new TextBox
        {
            Text = mid, ReadOnly = true, Font = new Font("Consolas", 13f, FontStyle.Bold),
            TextAlign = HorizontalAlignment.Center, BackColor = Color.FromArgb(15, 22, 36),
            ForeColor = Color.FromArgb(120, 200, 255), BorderStyle = BorderStyle.FixedSingle,
            Width = 300, Margin = new Padding(0, 0, 0, 6),
        };
        var copyBtn = Btn("复制机器码", (_, _) => { try { Clipboard.SetText(mid); Flash(copySet: true); } catch { } });
        var midRow = new FlowLayoutPanel { AutoSize = true, FlowDirection = FlowDirection.LeftToRight, Margin = new Padding(0, 0, 0, 14), BackColor = Color.Transparent };
        midRow.Controls.Add(midBox); midRow.Controls.Add(copyBtn);
        root.Controls.Add(midRow);

        root.Controls.Add(L("② 把拿到的「授权码」粘贴到下面，点激活：", 10f));
        codeBox = new TextBox
        {
            Multiline = true, Width = 416, Height = 96, Font = new Font("Consolas", 9.5f),
            BackColor = Color.FromArgb(15, 22, 36), ForeColor = ForeColor, BorderStyle = BorderStyle.FixedSingle,
            ScrollBars = ScrollBars.Vertical, Margin = new Padding(0, 0, 0, 8),
        };
        root.Controls.Add(codeBox);

        errLabel = new Label { Text = "", AutoSize = true, MaximumSize = new Size(416, 0), ForeColor = Color.FromArgb(255, 120, 120), Margin = new Padding(0, 0, 0, 10) };
        root.Controls.Add(errLabel);

        var activate = Btn("激活", (_, _) => TryActivate(), primary: true);
        var quit = Btn("退出", (_, _) => { DialogResult = DialogResult.Cancel; Close(); });
        var btnRow = new FlowLayoutPanel { AutoSize = true, FlowDirection = FlowDirection.LeftToRight, Anchor = AnchorStyles.Right, Margin = new Padding(0), BackColor = Color.Transparent };
        btnRow.Controls.Add(activate); btnRow.Controls.Add(quit);
        root.Controls.Add(btnRow);

        AcceptButton = activate;
        copyNormalText = copyBtn.Text; copyRef = copyBtn;
    }

    Button copyRef; string copyNormalText;
    void Flash(bool copySet) { if (copyRef != null) { copyRef.Text = copySet ? "已复制 ✓" : copyNormalText; var t = new System.Windows.Forms.Timer { Interval = 1200 }; t.Tick += (_, _) => { t.Stop(); t.Dispose(); if (copyRef != null) copyRef.Text = copyNormalText; }; t.Start(); } }

    Button Btn(string text, EventHandler onClick, bool primary = false)
    {
        var b = new Button
        {
            Text = text, AutoSize = true, Padding = new Padding(14, 6, 14, 6), Margin = new Padding(6, 0, 0, 0),
            FlatStyle = FlatStyle.Flat, Cursor = Cursors.Hand,
            BackColor = primary ? Color.FromArgb(44, 120, 229) : Color.FromArgb(28, 38, 56),
            ForeColor = primary ? Color.White : ForeColor,
        };
        b.FlatAppearance.BorderSize = 0;
        b.Click += onClick;
        return b;
    }

    void TryActivate()
    {
        string code = codeBox.Text?.Trim() ?? "";
        var info = License.Verify(code, out string why);
        if (info == null) { errLabel.Text = string.IsNullOrEmpty(why) ? "授权码无效。" : why; return; }
        if (!LicenseGate.Save(code)) { errLabel.Text = "授权保存失败，请用管理员身份运行，或检查程序目录是否可写。"; return; }
        DialogResult = DialogResult.OK;
        Close();
    }
}
