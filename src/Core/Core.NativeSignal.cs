using System.Diagnostics;
using System.IO.Compression;
using System.Text.RegularExpressions;

namespace BeyondShell;

internal static partial class Core
{
    static string NativeRoot => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "BeyondCommanderNative", "accounts");
    static string NativeExe() => Path.Combine(ROOT, "NativeSignal", "Beyond Signal Preview.exe");
    static readonly HashSet<string> openingNative = new();
    static readonly HashSet<string> busyNative = new();
    static HashSet<string> nativeIds;
    static HashSet<string> NativeIds { get { if (nativeIds == null) RefreshNativeProfiles(); return nativeIds; } }
    static bool ValidNativeId(string id) => Regex.IsMatch(id ?? "", @"\A[a-z0-9]{1,32}\z");
    static void RefreshNativeProfiles()
    {
        nativeIds = Directory.Exists(NativeRoot) ? Directory.EnumerateDirectories(NativeRoot, "account-*")
            .Select(dir => Path.GetFileName(dir).Substring(8)).Where(ValidNativeId).ToHashSet() : new();
    }
    static string NativeDir(string id)
    {
        if (!ValidNativeId(id)) throw new Exception("本地账号标识无效。");
        return Path.Combine(NativeRoot, "account-" + id);
    }

    static async Task<bool> ManageNativeSignal(string id, string action)
    {
        string dir = NativeDir(id), key = "native-signal:" + id;
        if (!Directory.Exists(dir) || openingNative.Contains(key) || !busyNative.Add(key)) throw new Exception("账号正忙或已不存在。");
        try
        {
            if ((File.GetAttributes(dir) & FileAttributes.ReparsePoint) != 0) throw new Exception("无法操作链接目录。");
            if (action == "folder") { Process.Start(new ProcessStartInfo(dir) { UseShellExecute = true }); return true; }
            var tab = tabs.FirstOrDefault(t => t.key == key);
            if (action == "hide")
            {
                if (tab != null) await closeTab(tab, true);
                if (!config.nativeHidden.Contains(id)) config.nativeHidden.Add(id);
                config.autoLaunch.Remove(key); forgetOpen(key);
            }
            else if (action == "delete" || action == "backup")
            {
                if (tab != null || NativeSignalWindow(Path.Combine(dir, "commander-window.txt"), NativeExe(), out _) != 0)
                    throw new Exception("请先从系统托盘退出这个本地 Signal 账号，再操作资料。");
                if (action == "backup")
                {
                    string file = saveFile("保存本机账号资料备份", "Signal-" + id + ".zip", "ZIP 备份", "zip");
                    if (file == null) return false;
                    if (Path.GetFullPath(file).StartsWith(Path.GetFullPath(NativeRoot) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                        throw new Exception("请选择账号资料目录以外的位置。");
                    string tmp = file + "." + Guid.NewGuid().ToString("N") + ".tmp";
                    try { await Task.Run(() => ZipFile.CreateFromDirectory(dir, tmp)); File.Move(tmp, file, true); }
                    finally { if (File.Exists(tmp)) File.Delete(tmp); }
                    toast("本机账号资料备份已保存。", "ok"); return true;
                }
                if (!Shell.Trash(dir)) throw new Exception("资料仍在使用或无法移到回收站。");
                NativeIds.Remove(id); config.nativeHidden.Remove(id); config.aliases.Remove(key); config.notes.Remove(key);
                config.icons.Remove(key); config.groupOf.Remove(key); config.bgModes?.Remove(key); config.mutedBrowsers.Remove(key);
                foreach (var rows in config.sidebarOrder.Values) rows.Remove(key);
                config.autoLaunch.Remove(key); forgetOpen(key);
            }
            else throw new Exception("未知的账号操作。");
            saveConfig(); push(); return true;
        }
        finally { busyNative.Remove(key); }
    }
    static async Task<bool> OpenNativeSignal(string id, bool quiet = false)
        {
            if (!System.Text.RegularExpressions.Regex.IsMatch(id ?? "", @"\A[a-z0-9]{1,32}\z")) throw new Exception("本地账号标识无效。");
            string exe = NativeExe();
            if (!File.Exists(exe)) throw new Exception("本地 Signal 桌面端未安装。");
            StartNativeCrm(id);
            string key = "native-signal:" + id;
            if (busyNative.Contains(key)) throw new Exception("账号资料正在使用。");
            if (!quiet && config.nativeHidden.Remove(id)) saveConfig();
            var tab = tabs.FirstOrDefault(t => t.key == key);
            if (tab != null && W.IsWindow(tab.hwnd)) { if (!quiet) select(tab.id, true); return true; }
            if (!openingNative.Add(key)) return false;
            try
            {
                long epoch = quiet ? selectionEpoch : ++selectionEpoch;
                NativeIds.Add(id); push();
                string marker = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                    "BeyondCommanderNative", "accounts", "account-" + id, "commander-window.txt");
                var start = new ProcessStartInfo(exe) { WorkingDirectory = Path.GetDirectoryName(exe), UseShellExecute = false };
                start.Environment["BEYOND_SIGNAL_ACCOUNT"] = id;
                using var child = Process.Start(start);
                if (child == null) throw new Exception("无法启动本地 Signal。");
                long deadline = Now + 90000;
                while (!quitting && Now < deadline)
                {
                    await sleep(180);
                    if (quitting) return false;
                    var hwnd = NativeSignalWindow(marker, exe, out var pid);
                    if (hwnd == 0 || !W.IsWindowVisible(hwnd) || W.IsHungAppWindow(hwnd)) continue;
                    addTab(new Tab { key = key, type = "signal", name = "Signal · " + id,
                        pid = pid, quiet = quiet, selectionEpoch = epoch }, hwnd);
                    if (tabs.Any(t => t.key == key && t.hwnd == hwnd)) return true;
                }
                if (!quitting) throw new Exception("未能接入该账号的 Signal 窗口，请重新打开。");
                return false;
            }
            finally { openingNative.Remove(key); RefreshNativeProfiles(); push(); }
        }
}

