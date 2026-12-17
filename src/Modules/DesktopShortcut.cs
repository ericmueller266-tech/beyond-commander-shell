using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;

namespace BeyondShell;

// 谷歌分身的桌面快捷方式：直接用电脑上的 Chrome 打开这个分身文件夹（--user-data-dir），不经过指挥舱。
// 卸载指挥舱时选了保留资料，分身文件夹还在，快捷方式照样能用。
// 用 IShellLinkW 写：路径、名称里有中文也不会乱码（WScript.Shell 在英文系统上会把中文路径写坏）。
internal static partial class DesktopShortcut
{
    public const string Suffix = " - 谷歌分身.lnk";

    [ComImport, Guid("00021401-0000-0000-C000-000000000046")] class ShellLink { }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
    interface IShellLinkW
    {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] System.Text.StringBuilder file, int size, IntPtr data, uint flags);
        void GetIDList(out IntPtr list);
        void SetIDList(IntPtr list);
        void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] System.Text.StringBuilder name, int size);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string name);
        void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] System.Text.StringBuilder dir, int size);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string dir);
        void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] System.Text.StringBuilder args, int size);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string args);
        void GetHotkey(out short key);
        void SetHotkey(short key);
        void GetShowCmd(out int cmd);
        void SetShowCmd(int cmd);
        void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] System.Text.StringBuilder path, int size, out int index);
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string path, int index);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string path, uint reserved);
        void Resolve(IntPtr window, uint flags);
        void SetPath([MarshalAs(UnmanagedType.LPWStr)] string file);
    }

    // 文件名里不能有的字符换成下划线
    public static string FileName(string display)
    {
        var bad = Path.GetInvalidFileNameChars();
        string clean = new string((display ?? "").Select(c => bad.Contains(c) ? '_' : c).ToArray()).Trim().TrimEnd('.');
        if (clean.Length == 0) clean = "分身";
        if (clean.Length > 60) clean = clean[..60];
        return clean + Suffix;
    }

    // Chrome 命令行参数：路径带引号；末尾的反斜杠会把引号转义掉，先去掉
    public static string Arguments(string profileDir) => "--user-data-dir=\"" + profileDir.TrimEnd('\\', '/') + "\"";

    // 图标：Chrome 自己给分身生成的头像图标（有就用），没有就用 Chrome 的图标
    public static string Icon(string profileDir, string chrome)
    {
        foreach (var sub in new[] { "Default", "" })
        {
            string ico = Path.Combine(profileDir, sub, "Google Profile.ico");
            if (File.Exists(ico)) return ico;
        }
        return chrome;
    }

    // 写（或覆盖）一个普通快捷方式：先写临时文件再换上去，写到一半断电也不会留下坏的 .lnk。
    // showCmd：1 正常、3 最大化、7 最小化
    public static void Write(string path, string target, string args, string workDir, int showCmd, string description, string icon = null)
    {
        string dir = Path.GetDirectoryName(path);
        Directory.CreateDirectory(dir);
        string temp = Path.Combine(dir, "." + Guid.NewGuid().ToString("N") + ".lnk");
        var link = (IShellLinkW)new ShellLink();
        try
        {
            link.SetPath(target);
            link.SetArguments(args ?? "");
            link.SetWorkingDirectory(workDir ?? "");
            link.SetShowCmd(showCmd);
            link.SetDescription(description ?? "");
            if (icon != null) link.SetIconLocation(icon, 0);
            ((IPersistFile)link).Save(temp, true);
            File.Move(temp, path, true);
        }
        finally
        {
            Marshal.FinalReleaseComObject(link);
            try { File.Delete(temp); } catch (IOException) { }
        }
    }

    // 读快捷方式的目标和参数（测试和自检用）
    // raw：true 时目标照写进去的原样（含 %环境变量%），false 时展开成实际路径（和 WScript.Shell 的 TargetPath 一样）
    public static (string target, string args, string workDir, int showCmd, string description) Read(string path, bool raw = true)
    {
        var link = (IShellLinkW)new ShellLink();
        try
        {
            ((IPersistFile)link).Load(path, 0);
            var target = new System.Text.StringBuilder(1024);
            var args = new System.Text.StringBuilder(4096);
            var dir = new System.Text.StringBuilder(1024);
            var desc = new System.Text.StringBuilder(1024);
            link.GetPath(target, target.Capacity, IntPtr.Zero, raw ? 0x4u /* SLGP_RAWPATH */ : 0u);
            link.GetArguments(args, args.Capacity);
            link.GetWorkingDirectory(dir, dir.Capacity);
            link.GetShowCmd(out int show);
            link.GetDescription(desc, desc.Capacity);
            return (target.ToString(), args.ToString(), dir.ToString(), show, desc.ToString());
        }
        finally { Marshal.FinalReleaseComObject(link); }
    }

    public static string Create(string desktop, string display, string chrome, string profileDir, string signalKey = null)
    {
        bool signal=signalKey!=null;
        string suffix=signal?" - 信号桌面端.lnk":Suffix;
        string stem=FileName(display)[..^Suffix.Length];
        string path = Path.Combine(desktop, stem+suffix);
        // 先写独立文件，再以不覆盖的方式移入桌面。同名的旧链接可能属于其他分身或其他安装目录。
        string temp = Path.Combine(desktop, "." + Guid.NewGuid().ToString("N") + ".lnk");
        var link = (IShellLinkW)new ShellLink();
        try
        {
            link.SetPath(chrome);
            link.SetArguments(signal?"--signal-desktop="+signalKey:Arguments(profileDir));
            link.SetWorkingDirectory(Path.GetDirectoryName(chrome) ?? "");
            link.SetDescription(signal?"通过出海指挥舱打开信号桌面端「"+display+"」":"用 Chrome 打开谷歌分身「" + display + "」（出海指挥舱）");
            link.SetIconLocation(signal?chrome:Icon(profileDir, chrome), 0);
            ((IPersistFile)link).Save(temp, true);
            for (int i = 2; ; i++)
            {
                try { File.Move(temp, path); break; }
                catch (IOException) when (i <= 999 && File.Exists(path))
                {
                    path = Path.Combine(desktop, stem + " (" + i + ")" + suffix);
                }
            }
        }
        finally
        {
            Marshal.FinalReleaseComObject(link);
            try { File.Delete(temp); } catch (IOException) { }
        }
        return path;
    }
}
