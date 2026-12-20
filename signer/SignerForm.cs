using System.Drawing;
using System.Linq;
using System.Text;

namespace BeyondShell;

// 授权码生成器（你自己用）：填客户名、（可选）机器码、（可选）到期日 → 生成授权码，复制发给客户。
// 私钥从同目录的「授权私钥.key」读（我单独发你，别外传、别删）。每生成一个都追加到「授权记录.txt」留底。
internal sealed class SignerForm : Form
{
    const string KeyName = "授权私钥.key";
    const string LogName = "授权记录.txt";

    byte[] priv;
    string keyPath;
    readonly Label status;
    readonly TextBox nameBox, machineBox, outBox;
    readonly CheckBox expiryOn;
    readonly DateTimePicker expiryDate;
    readonly Button genBtn, copyBtn;

    public SignerForm()
    {
        Text = $"授权码生成器 · 出海指挥舱 · 第 {License.Generation} 代";
        FormBorderStyle = FormBorderStyle.FixedDialog;
        StartPosition = FormStartPosition.CenterScreen;
        MaximizeBox = false;
        AutoScaleMode = AutoScaleMode.Dpi;
        BackColor = Color.FromArgb(246, 248, 252);
        Font = new Font("Microsoft YaHei UI", 9.5f);
        ClientSize = new Size(520, 560);

        var root = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(22, 18, 22, 16), ColumnCount = 1, AutoScroll = false };
        Controls.Add(root);

        Label Head(string t) => new Label { Text = t, AutoSize = true, Font = new Font(Font.FontFamily, 15f, FontStyle.Bold), Margin = new Padding(0, 0, 0, 2) };
        Label Lab(string t, bool dim = false) => new Label { Text = t, AutoSize = true, MaximumSize = new Size(470, 0), ForeColor = dim ? Color.Gray : ForeColor, Margin = new Padding(0, 10, 0, 4) };

        root.Controls.Add(Head("授权码生成器"));
        status = new Label { AutoSize = true, MaximumSize = new Size(470, 0), Margin = new Padding(0, 2, 0, 2) };
        root.Controls.Add(status);

        root.Controls.Add(Lab("客户名 / 备注（写给自己看，会一起签进授权码）"));
        nameBox = new TextBox { Width = 470, Margin = new Padding(0) };
        root.Controls.Add(nameBox);

        root.Controls.Add(Lab("绑定机器码（客户在激活界面能看到；留空 = 不绑电脑，一个码哪台都能用）"));
        machineBox = new TextBox { Width = 470, Font = new Font("Consolas", 10f), PlaceholderText = "例如 1A2B-3C4D-5E6F-7890，留空=不绑", Margin = new Padding(0) };
        root.Controls.Add(machineBox);

        var expiryRow = new FlowLayoutPanel { AutoSize = true, FlowDirection = FlowDirection.LeftToRight, Margin = new Padding(0, 12, 0, 0) };
        expiryOn = new CheckBox { Text = "设定到期日（不勾 = 永久有效）", AutoSize = true, Margin = new Padding(0, 4, 12, 0) };
        expiryDate = new DateTimePicker { Format = DateTimePickerFormat.Short, Width = 140, Enabled = false, Value = DateTime.Today.AddMonths(1), MinDate = DateTime.Today };
        expiryOn.CheckedChanged += (_, _) => expiryDate.Enabled = expiryOn.Checked;
        expiryRow.Controls.Add(expiryOn); expiryRow.Controls.Add(expiryDate);
        root.Controls.Add(expiryRow);

        genBtn = new Button { Text = "生成授权码", AutoSize = true, Padding = new Padding(18, 7, 18, 7), Margin = new Padding(0, 16, 0, 10), FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(44, 120, 229), ForeColor = Color.White, Cursor = Cursors.Hand };
        genBtn.FlatAppearance.BorderSize = 0;
        genBtn.Click += (_, _) => Generate();
        root.Controls.Add(genBtn);

        outBox = new TextBox { Multiline = true, ReadOnly = true, Width = 470, Height = 110, Font = new Font("Consolas", 9.5f), BackColor = Color.White, BorderStyle = BorderStyle.FixedSingle, ScrollBars = ScrollBars.Vertical, Margin = new Padding(0, 0, 0, 8) };
        root.Controls.Add(outBox);

        var btnRow = new FlowLayoutPanel { AutoSize = true, FlowDirection = FlowDirection.LeftToRight, Margin = new Padding(0) };
        copyBtn = new Button { Text = "复制授权码", AutoSize = true, Padding = new Padding(12, 5, 12, 5), Margin = new Padding(0, 0, 8, 0), Enabled = false, FlatStyle = FlatStyle.Flat, Cursor = Cursors.Hand };
        copyBtn.Click += (_, _) => { try { if (outBox.TextLength > 0) { Clipboard.SetText(outBox.Text); copyBtn.Text = "已复制 ✓"; Blink(copyBtn, "复制授权码"); } } catch { } };
        var keyBtn = new Button { Text = "选择私钥文件…", AutoSize = true, Padding = new Padding(12, 5, 12, 5), Margin = new Padding(0, 0, 8, 0), FlatStyle = FlatStyle.Flat, Cursor = Cursors.Hand };
        keyBtn.Click += (_, _) => PickKey();
        var pubBtn = new Button { Text = "查看公钥", AutoSize = true, Padding = new Padding(12, 5, 12, 5), Margin = new Padding(0), FlatStyle = FlatStyle.Flat, Cursor = Cursors.Hand };
        pubBtn.Click += (_, _) => ShowPublicKey();
        btnRow.Controls.Add(copyBtn); btnRow.Controls.Add(keyBtn); btnRow.Controls.Add(pubBtn);
        root.Controls.Add(btnRow);

        AcceptButton = genBtn;
        LoadKey(Path.Combine(AppContext.BaseDirectory, KeyName));
    }

    void LoadKey(string path)
    {
        try
        {
            if (!File.Exists(path)) { SetNoKey($"没找到私钥文件。请把「{KeyName}」放到本程序同一个文件夹，或点下面「选择私钥文件…」。"); return; }
            ClearKey();
            priv = Convert.FromBase64String(File.ReadAllText(path).Trim());
            if (License.PublicKeyOf(priv) != License.PublicKeyB64) { SetNoKey("这把私钥与指挥舱不匹配，请选择原配授权私钥。"); return; }
            keyPath = path;
            status.ForeColor = Color.FromArgb(22, 140, 70);
            status.Text = "私钥已加载 ✓（" + Path.GetFileName(path) + "）。生成的授权码对应的公钥请确认已装进指挥舱。";
            genBtn.Enabled = true;
        }
        catch (Exception e) { SetNoKey("私钥文件读不了或格式不对：" + e.Message); }
    }

    void ClearKey()
    {
        if (priv != null) System.Security.Cryptography.CryptographicOperations.ZeroMemory(priv);
        priv = null;
    }

    protected override void Dispose(bool disposing)
    {
        ClearKey();
        base.Dispose(disposing);
    }

    void SetNoKey(string msg) { ClearKey(); genBtn.Enabled = false; status.ForeColor = Color.FromArgb(200, 60, 60); status.Text = msg; }

    void PickKey()
    {
        using var d = new OpenFileDialog { Title = "选择私钥文件", Filter = "私钥 (*.key;*.txt)|*.key;*.txt|所有文件 (*.*)|*.*" };
        if (d.ShowDialog() == DialogResult.OK) LoadKey(d.FileName);
    }

    void Generate()
    {
        if (priv == null) { MessageBox.Show(this, "还没加载私钥。", "提示"); return; }
        var info = new License.Info
        {
            Name = (nameBox.Text ?? "").Trim(),
            Machine = (machineBox.Text ?? "").Trim().ToUpperInvariant(),
            Expiry = expiryOn.Checked ? new DateTimeOffset(expiryDate.Value.Date.AddDays(1).AddSeconds(-1)).ToUnixTimeSeconds() : 0,
        };
        string code;
        try { code = License.Sign(info, priv); }
        catch (Exception e) { MessageBox.Show(this, "生成失败：" + e.Message, "错误"); return; }
        outBox.Text = code;
        copyBtn.Enabled = true;
        try { Clipboard.SetText(code); } catch { }
        AppendLog(info, code);
    }

    void AppendLog(License.Info info, string code)
    {
        try
        {
            string dir = keyPath != null ? Path.GetDirectoryName(keyPath) : AppContext.BaseDirectory;
            string line = string.Join(" | ", new[]
            {
                DateTime.Now.ToString("yyyy-MM-dd HH:mm"),
                string.IsNullOrEmpty(info.Name) ? "(无名)" : info.Name,
                "机器=" + (string.IsNullOrEmpty(info.Machine) ? "不绑" : info.Machine),
                "到期=" + (info.Expiry > 0 ? info.ExpiryLocal?.ToString("yyyy-MM-dd") : "永久"),
                code,
            }.Select(s => s.Replace("|", "｜").Replace("\r", "\\r").Replace("\n", "\\n")));
            File.AppendAllText(Path.Combine(dir, LogName), line + Environment.NewLine, Encoding.UTF8);
        }
        catch (Exception e) { MessageBox.Show(this, "授权日志写入失败。 " + e.Message, "提示"); }
    }

    void ShowPublicKey()
    {
        if (priv == null) { MessageBox.Show(this, "先加载私钥。", "提示"); return; }
        try
        {
            string pub = License.PublicKeyOf(priv);
            string same = pub == License.PublicKeyB64 ? "\n\n✓ 和当前生成器里编译进去的公钥一致。" : "\n\n⚠ 和生成器编译时的公钥不一致——这把私钥签出来的码，当前指挥舱验证不过。";
            using var d = new Form { Text = "公钥（装进指挥舱用）", StartPosition = FormStartPosition.CenterParent, ClientSize = new Size(520, 200), FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, MinimizeBox = false };
            var tb = new TextBox { Multiline = true, ReadOnly = true, Dock = DockStyle.Fill, Font = new Font("Consolas", 9.5f), Text = pub + same, ScrollBars = ScrollBars.Vertical };
            d.Controls.Add(tb);
            d.ShowDialog(this);
        }
        catch (Exception e) { MessageBox.Show(this, e.Message, "错误"); }
    }

    static void Blink(Button b, string restore)
    {
        var t = new System.Windows.Forms.Timer { Interval = 1200 };
        t.Tick += (_, _) => { t.Stop(); t.Dispose(); if (!b.IsDisposed) b.Text = restore; };
        t.Start();
    }
}
