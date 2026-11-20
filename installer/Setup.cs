using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace BeyondSetup
{
    // 出海指挥舱安装程序。安装包 = 这个小程序 + 末尾拼上的 zip（全部程序文件）+ 16 字节尾巴（"BCSETUP1" + zip 起点）。
    // 只放程序文件：设置、分身、客户跟进、日志这些你的资料一个都不碰。
    static class Program
    {
        [STAThread]
        static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new SetupForm());
        }
    }

    static class Payload
    {
        const string MAGIC = "BCSETUP1";

        public static void Find(FileStream fs, out long offset, out long length)
        {
            if (fs.Length < 16) throw new InvalidDataException("安装包不完整（可能没下载完），请重新下载。");
            fs.Seek(-16, SeekOrigin.End);
            var tail = new byte[16]; ReadFull(fs, tail, 16);
            if (Encoding.ASCII.GetString(tail, 0, 8) != MAGIC) throw new InvalidDataException("安装包不完整（可能没下载完），请重新下载。");
            offset = BitConverter.ToInt64(tail, 8);
            length = fs.Length - 16 - offset;
            if (offset <= 0 || length <= 0) throw new InvalidDataException("安装包已损坏，请重新下载。");
        }

        static void ReadFull(Stream s, byte[] b, int n)
        {
            int got = 0;
            while (got < n) { int k = s.Read(b, got, n - got); if (k <= 0) throw new EndOfStreamException(); got += k; }
        }
    }

    // 只露出大文件里的一段（zip 在安装程序后面）
    sealed class SubStream : Stream
    {
        readonly Stream inner; readonly long start, length; long pos;
        public SubStream(Stream inner, long start, long length) { this.inner = inner; this.start = start; this.length = length; }
        public override bool CanRead => true;
        public override bool CanSeek => true;
        public override bool CanWrite => false;
        public override long Length => length;
        public override long Position { get => pos; set => pos = Math.Max(0, Math.Min(length, value)); }
        public override int Read(byte[] buffer, int offset, int count)
        {
            long left = length - pos; if (left <= 0) return 0;
            if (count > left) count = (int)left;
            inner.Seek(start + pos, SeekOrigin.Begin);
            int n = inner.Read(buffer, offset, count);
            pos += n; return n;
        }
        public override long Seek(long offset, SeekOrigin origin)
        {
            long p = origin == SeekOrigin.Begin ? offset : origin == SeekOrigin.Current ? pos + offset : length + offset;
            if (p < 0) throw new IOException("seek before start");
            pos = Math.Min(p, length); return pos;
        }
        public override void Flush() { }
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }

    static class Native
    {
        [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool QueryFullProcessImageNameW(IntPtr h, uint flags, StringBuilder buf, ref uint size);
        [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);

        public static string ImagePath(int pid)
        {
            IntPtr h = OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, pid);
            if (h == IntPtr.Zero) return "";
            try { var sb = new StringBuilder(1024); uint size = 1024; return QueryFullProcessImageNameW(h, 0, sb, ref size) ? sb.ToString() : ""; }
            finally { CloseHandle(h); }
        }
    }

    sealed class Running { public int pid; public string path; }

    sealed class SetupForm : Form
    {
        const string DEFAULT_DIR = @"C:\BeyondCommander";
        const string EXE_NAME = "出海指挥舱.exe", OLD_NAME = "出海指挥舱-旧版.exe";

        readonly Label title, subtitle, pathLabel, note, status;
        readonly TextBox pathBox;
        readonly Button browse, install, cancel, openApp;
        readonly CheckBox desktop;
        readonly ProgressBar bar;
        readonly string existing;          // 电脑上原来装的指挥舱（找得到的话）
        string installedDir;
        bool busy;

        public SetupForm()
        {
            SuspendLayout();
            AutoScaleDimensions = new SizeF(96F, 96F);
            AutoScaleMode = AutoScaleMode.Dpi;
            Font = new Font("Microsoft YaHei UI", 9F);
            Text = "出海指挥舱 安装";
            FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(540, 330);
            BackColor = Color.White;
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            title = new Label { Text = "出海指挥舱", Font = new Font("Microsoft YaHei UI", 18F, FontStyle.Bold), AutoSize = true, Location = new Point(26, 20) };
            subtitle = new Label { Text = "安装程序", ForeColor = Color.FromArgb(110, 118, 130), AutoSize = true, Location = new Point(30, 62) };
            pathLabel = new Label { Text = "安装到", AutoSize = true, Location = new Point(28, 102) };
            pathBox = new TextBox { Location = new Point(30, 124), Size = new Size(386, 26) };
            browse = new Button { Text = "浏览…", Location = new Point(424, 122), Size = new Size(86, 30) };
            note = new Label { Location = new Point(28, 158), Size = new Size(484, 58), ForeColor = Color.FromArgb(90, 98, 110) };
            desktop = new CheckBox { Text = "在桌面创建快捷方式", Checked = true, AutoSize = true, Location = new Point(30, 220) };
            bar = new ProgressBar { Location = new Point(30, 252), Size = new Size(480, 14), Minimum = 0, Maximum = 1000, Visible = false };
            status = new Label { Location = new Point(28, 272), Size = new Size(300, 44), ForeColor = Color.FromArgb(90, 98, 110) };
            install = new Button { Text = "安装", Location = new Point(334, 284), Size = new Size(86, 32) };
            openApp = new Button { Text = "打开指挥舱", Location = new Point(334, 284), Size = new Size(86, 32), Visible = false };
            cancel = new Button { Text = "取消", Location = new Point(424, 284), Size = new Size(86, 32) };
            Controls.AddRange(new Control[] { title, subtitle, pathLabel, pathBox, browse, note, desktop, bar, status, install, openApp, cancel });
            AcceptButton = install; CancelButton = cancel;
            ResumeLayout(false); PerformLayout();

            existing = FindExisting();
            pathBox.Text = existing ?? DEFAULT_DIR;
            UpdateNote();

            pathBox.TextChanged += (s, e) => UpdateNote();
            browse.Click += (s, e) => Browse();
            install.Click += async (s, e) => await Install();
            openApp.Click += (s, e) => { Launch(); Close(); };
            cancel.Click += (s, e) => { if (!busy) Close(); };
            FormClosing += (s, e) => { if (busy) e.Cancel = true; };
        }

        // ---- 找电脑上原来的指挥舱：正在运行的、桌面 / 开始菜单的快捷方式指向的（文件夹里有 resources\app\ui 的就是）
        static bool IsCommanderDir(string dir) => !string.IsNullOrEmpty(dir) && Directory.Exists(Path.Combine(dir, "resources", "app", "ui"));

        static string FindExisting()
        {
            try
            {
                foreach (var p in Process.GetProcesses())
                {
                    string img; try { img = Native.ImagePath(p.Id); } catch { continue; } finally { p.Dispose(); }
                    if (img.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) && IsCommanderDir(Path.GetDirectoryName(img))) return Path.GetDirectoryName(img);
                }
            }
            catch { }
            var places = new[]
            {
                Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory),
                Environment.GetFolderPath(Environment.SpecialFolder.Programs), Environment.GetFolderPath(Environment.SpecialFolder.CommonPrograms),
            };
            foreach (var place in places)
            {
                if (string.IsNullOrEmpty(place) || !Directory.Exists(place)) continue;
                IEnumerable<string> links;
                try { links = Directory.EnumerateFiles(place, "*.lnk", SearchOption.TopDirectoryOnly).Concat(Directory.EnumerateDirectories(place).SelectMany(d => SafeLinks(d))).ToList(); }
                catch { continue; }
                foreach (var lnk in links)
                {
                    string target = ReadShortcut(lnk);
                    if (!string.IsNullOrEmpty(target) && target.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) && File.Exists(target) && IsCommanderDir(Path.GetDirectoryName(target))) return Path.GetDirectoryName(target);
                }
            }
            return null;
        }

        static IEnumerable<string> SafeLinks(string dir)
        {
            try { return Directory.EnumerateFiles(dir, "*.lnk", SearchOption.TopDirectoryOnly).ToList(); } catch { return Enumerable.Empty<string>(); }
        }

        static string ReadShortcut(string lnk)
        {
            object shell = null, link = null;
            try
            {
                shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
                dynamic sh = shell; link = sh.CreateShortcut(lnk);
                dynamic l = link; return (string)l.TargetPath;
            }
            catch { return null; }
            finally { if (link != null) Marshal.FinalReleaseComObject(link); if (shell != null) Marshal.FinalReleaseComObject(shell); }
        }

        static void MakeShortcut(string lnkPath, string target, string workDir)
        {
            object shell = null, link = null;
            try
            {
                shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
                dynamic sh = shell; link = sh.CreateShortcut(lnkPath);
                dynamic l = link;
                l.TargetPath = target; l.WorkingDirectory = workDir; l.IconLocation = target + ",0"; l.Description = "出海指挥舱";
                l.Save();
            }
            finally { if (link != null) Marshal.FinalReleaseComObject(link); if (shell != null) Marshal.FinalReleaseComObject(shell); }
        }

        static bool HasNonAscii(string s) => s.Any(c => c < 0x20 || c > 0x7e);

        string FullDir()
        {
            string d = pathBox.Text.Trim().Trim('"');
            if (d == "" || !Path.IsPathRooted(d)) return null;
            try { return Path.GetFullPath(d).TrimEnd('\\'); } catch { return null; }
        }

        void UpdateNote()
        {
            string dir = FullDir();
            if (dir == null) { note.Text = "请填一个完整的文件夹路径，比如 " + DEFAULT_DIR; return; }
            var parts = new List<string>();
            bool hasData = File.Exists(Path.Combine(dir, "config.json")) || Directory.Exists(Path.Combine(dir, "chrome_profiles"));
            if (hasData)
            {
                parts.Add("这个文件夹里有指挥舱的资料（设置、分身、客户跟进），都会保留，只更新程序文件。");
                if (File.Exists(Path.Combine(dir, "icudtl.dat")) && File.Exists(Path.Combine(dir, EXE_NAME)) && !File.Exists(Path.Combine(dir, OLD_NAME)))
                    parts.Add("旧版的 出海指挥舱.exe 会改名成 出海指挥舱-旧版.exe 留作备用。");
            }
            else
            {
                bool exists = Directory.Exists(dir);
                bool empty = !exists || !Directory.EnumerateFileSystemEntries(dir).Any();
                parts.Add(!exists ? "会新建这个文件夹。" : empty ? "装进这个空文件夹。" : "这个文件夹里已经有别的文件，程序会一起放进去（建议选一个空文件夹）。");
                if (existing != null && !string.Equals(existing.TrimEnd('\\'), dir, StringComparison.OrdinalIgnoreCase))
                    parts.Add("你电脑上原来的指挥舱在 " + existing + "：装到新位置是全新的，原来的设置和分身不会自动带过来。");
                if (HasNonAscii(dir)) parts.Add("路径里最好不要有中文或特殊字符，有的浏览器会出问题。");
            }
            note.Text = string.Join("\n", parts);
        }

        void Browse()
        {
            using (var dlg = new FolderBrowserDialog { Description = "选择装指挥舱的文件夹", ShowNewFolderButton = true })
            {
                string cur = FullDir();
                if (cur != null && Directory.Exists(cur)) dlg.SelectedPath = cur;
                if (dlg.ShowDialog(this) == DialogResult.OK && !string.IsNullOrEmpty(dlg.SelectedPath)) pathBox.Text = dlg.SelectedPath;
            }
        }

        static List<Running> RunningUnder(string dir)
        {
            var list = new List<Running>(); string prefix = dir.TrimEnd('\\') + "\\"; int self = Process.GetCurrentProcess().Id;
            foreach (var p in Process.GetProcesses())
            {
                try
                {
                    if (p.Id == self) continue;
                    string img = Native.ImagePath(p.Id);
                    if (img != "" && img.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) list.Add(new Running { pid = p.Id, path = img });
                }
                catch { }
                finally { p.Dispose(); }
            }
            return list;
        }

        void SetBusy(bool on)
        {
            busy = on;
            pathBox.Enabled = browse.Enabled = desktop.Enabled = install.Enabled = !on;
            cancel.Enabled = !on;
            bar.Visible = on || bar.Value > 0;
        }

        async Task Install()
        {
            string dir = FullDir();
            if (dir == null) { MessageBox.Show(this, "请填一个完整的文件夹路径，比如 " + DEFAULT_DIR, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning); return; }
            bool hasData = File.Exists(Path.Combine(dir, "config.json")) || Directory.Exists(Path.Combine(dir, "chrome_profiles"));
            if (!hasData && HasNonAscii(dir) && MessageBox.Show(this, "路径里有中文或特殊字符，有的浏览器在这种路径下会出问题。\n\n还是装在这里吗？", Text, MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes) return;

            // 指挥舱自己还开着：请你先退出（不替你强关，免得资料没存好）。只剩 Signal 网页桥之类的后台程序：可以帮你关
            var running = RunningUnder(dir);
            if (running.Count > 0)
            {
                string names = string.Join("、", running.Select(r => Path.GetFileName(r.path)).Distinct());
                bool commander = running.Any(r => string.Equals(Path.GetDirectoryName(r.path).TrimEnd('\\'), dir, StringComparison.OrdinalIgnoreCase));
                if (commander) { MessageBox.Show(this, "指挥舱还开着（" + names + "）。\n请先退出指挥舱，再点“安装”。", Text, MessageBoxButtons.OK, MessageBoxIcon.Warning); return; }
                if (MessageBox.Show(this, "这个文件夹里还有程序在后台运行：" + names + "\n（多半是 Signal 网页桥）\n\n点“是”帮你关掉后继续安装；点“否”先不装。", Text, MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes) return;
                foreach (var r in running) { try { using (var p = Process.GetProcessById(r.pid)) { p.Kill(); p.WaitForExit(5000); } } catch { } }
            }

            SetBusy(true); bar.Visible = true; bar.Value = 0; status.Text = "正在安装…";
            var progress = new Progress<Tuple<long, long, string>>(t =>
            {
                bar.Value = t.Item2 > 0 ? (int)Math.Min(1000, t.Item1 * 1000 / t.Item2) : 0;
                status.Text = "正在安装：" + t.Item3;
            });
            string self = Application.ExecutablePath;
            try { await Task.Run(() => Extract(self, dir, progress)); }
            catch (UnauthorizedAccessException)
            {
                SetBusy(false); status.Text = "";
                MessageBox.Show(this, "没有权限写这个文件夹。\n请换一个位置（比如 " + DEFAULT_DIR + "），或者右键安装包“以管理员身份运行”。", Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }
            catch (Exception e)
            {
                SetBusy(false); status.Text = "";
                MessageBox.Show(this, "没装成功：" + e.Message + "\n\n可以再点一次“安装”重试。", Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            string exe = Path.Combine(dir, EXE_NAME);
            var shortcutErrors = new List<string>();
            try { string sm = Environment.GetFolderPath(Environment.SpecialFolder.Programs); if (!string.IsNullOrEmpty(sm)) MakeShortcut(Path.Combine(sm, "出海指挥舱.lnk"), exe, dir); } catch { shortcutErrors.Add("开始菜单"); }
            if (desktop.Checked) { try { MakeShortcut(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "出海指挥舱.lnk"), exe, dir); } catch { shortcutErrors.Add("桌面"); } }

            installedDir = dir; busy = false;
            bar.Value = 1000;
            status.Text = "装好了：" + dir + (shortcutErrors.Count > 0 ? "\n（" + string.Join("、", shortcutErrors) + "快捷方式没建成，可以直接打开文件夹里的 出海指挥舱.exe）" : "");
            note.Text = "以后在桌面或开始菜单点“出海指挥舱”打开。";
            install.Visible = false; openApp.Visible = true; cancel.Text = "完成"; cancel.Enabled = true;
            AcceptButton = openApp; openApp.Focus();
        }

        static void Extract(string self, string dir, IProgress<Tuple<long, long, string>> progress)
        {
            Directory.CreateDirectory(dir);
            // 装在旧版（Electron）的文件夹里：旧的主程序改名留作备用，想回旧版改回来就行
            string exe = Path.Combine(dir, EXE_NAME), old = Path.Combine(dir, OLD_NAME);
            if (File.Exists(exe) && File.Exists(Path.Combine(dir, "icudtl.dat")) && !File.Exists(old)) File.Move(exe, old);

            string root = Path.GetFullPath(dir).TrimEnd('\\') + "\\";
            using (var fs = new FileStream(self, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            {
                Payload.Find(fs, out long offset, out long length);
                using (var zip = new ZipArchive(new SubStream(fs, offset, length), ZipArchiveMode.Read))
                {
                    long total = Math.Max(1, zip.Entries.Sum(e => e.Length)), done = 0;
                    var buffer = new byte[1 << 20];
                    foreach (var entry in zip.Entries)
                    {
                        string rel = entry.FullName.Replace('/', '\\').TrimStart('\\');
                        if (rel == "") continue;
                        string dst = Path.GetFullPath(Path.Combine(root, rel));
                        if (!dst.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("安装包里有不安全的路径：" + entry.FullName);
                        if (rel.EndsWith("\\")) { Directory.CreateDirectory(dst); continue; }
                        Directory.CreateDirectory(Path.GetDirectoryName(dst));
                        progress.Report(Tuple.Create(done, total, rel));
                        string tmp = dst + ".setup-tmp";
                        using (var src = entry.Open())
                        using (var outp = new FileStream(tmp, FileMode.Create, FileAccess.Write, FileShare.None))
                        {
                            int n;
                            while ((n = src.Read(buffer, 0, buffer.Length)) > 0) { outp.Write(buffer, 0, n); done += n; }
                        }
                        if (File.Exists(dst)) { File.SetAttributes(dst, FileAttributes.Normal); File.Delete(dst); }
                        File.Move(tmp, dst);
                        progress.Report(Tuple.Create(done, total, rel));
                    }
                }
            }
        }

        void Launch()
        {
            if (installedDir == null) return;
            try { Process.Start(new ProcessStartInfo(Path.Combine(installedDir, EXE_NAME)) { WorkingDirectory = installedDir, UseShellExecute = true }); }
            catch (Exception e) { MessageBox.Show(this, "没能打开：" + e.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error); }
        }
    }
}
