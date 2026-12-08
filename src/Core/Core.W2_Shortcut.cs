namespace BeyondShell;

// 谷歌分身右键「创建桌面快捷方式」。见 Modules/DesktopShortcut.cs
internal static partial class Core
{
    static void registerIpcShortcut()
    {
        h("chromeShortcut", a =>
        {
            string name = a.Str(0);
            if (!validName(name) || !ChromeProfiles.Identify(profilesRoot(), name)) return (object)new { ok = false, error = "找不到这个分身的文件夹。" };
            if (engines.chrome == "") return new { ok = false, error = "这台电脑没有检测到谷歌 Chrome。" };
            string key = "chrome:" + name.ToLowerInvariant();
            try
            {
                string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                string path = DesktopShortcut.Create(desktop, dispName(key, name), engines.chrome, Path.Combine(profilesRoot(), name));
                log("chrome shortcut", name);
                bool open = tabs.Any(t => t.key == key) || pending.Any(p => p.key == key);
                return new { ok = true, file = Path.GetFileName(path), open };
            }
            catch (Exception e) { log("chrome shortcut failed", e.GetType().Name); return new { ok = false, error = "没能创建快捷方式：" + Friendly.Why(e) }; }
        });
    }
}
