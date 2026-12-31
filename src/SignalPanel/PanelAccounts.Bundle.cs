using System.Diagnostics;
using System.IO.Compression;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalPanel;

internal sealed partial class AccountRunner
{
    static string Sha256Upper(string path)
    {
        using var s = File.OpenRead(path);
        return Convert.ToHexString(SHA256.HashData(s));
    }

    static string FindServerJs(string dir)
    {
        string direct = Path.Combine(dir, "server.js");
        if (File.Exists(direct) && string.Equals(Path.GetFileName(dir), "src", StringComparison.OrdinalIgnoreCase)) return direct;
        foreach (string sub in Directory.GetDirectories(dir).OrderBy(d => d, StringComparer.OrdinalIgnoreCase))
        {
            string hit = FindServerJs(sub);
            if (hit != null) return hit;
        }
        return null;
    }

    static void CopyInto(string source, string dest)
    {
        if (File.Exists(source)) { File.Copy(source, dest, true); return; }
        Directory.CreateDirectory(dest);
        foreach (string f in Directory.GetFiles(source)) File.Copy(f, Path.Combine(dest, Path.GetFileName(f)), true);
        foreach (string d in Directory.GetDirectories(source)) CopyInto(d, Path.Combine(dest, Path.GetFileName(d)));
    }

    internal static void ValidateBundleManifest(string srcRoot)
    {
        string manifestPath = Path.Combine(srcRoot, "bundle-manifest.json");
        JsonObject doc;
        try { doc = JsonNode.Parse(File.ReadAllText(manifestPath, Encoding.UTF8)) as JsonObject; }
        catch (Exception) { throw new PanelStoreException("Signal 网页端清单损坏，请重新运行指挥舱安装包修复。"); }
        if (doc?["version"] is not JsonValue version || !version.TryGetValue<int>(out int v) || v != 1 ||
            doc["files"] is not JsonObject files || !files.ContainsKey("src/page-api.rendered.json"))
            throw new PanelStoreException("Signal 网页端清单无效，请重新运行指挥舱安装包修复。");
        string fullRoot = Path.GetFullPath(srcRoot).TrimEnd('\\') + '\\';
        foreach (var kv in files)
        {
            string rel = kv.Key;
            string expected = kv.Value?.ToString() ?? "";
            if (string.IsNullOrWhiteSpace(rel) || Path.IsPathRooted(rel) || rel.Contains("..", StringComparison.Ordinal))
                throw new PanelStoreException("Signal 网页端清单路径越界：" + rel);
            string target = Path.GetFullPath(Path.Combine(srcRoot, rel.Replace('/', Path.DirectorySeparatorChar)));
            if (!target.StartsWith(fullRoot, StringComparison.OrdinalIgnoreCase) || !File.Exists(target))
                throw new PanelStoreException("Signal 网页端的文件缺失（" + rel + "），请重新运行指挥舱安装包修复。");
            if (!string.Equals(Sha256Upper(target), expected, StringComparison.OrdinalIgnoreCase))
                throw new PanelStoreException("Signal 网页端的文件校验失败（" + rel + "），请重新运行指挥舱安装包修复。");
        }
    }

    // 把网页桥压缩包装到 signalwebapp-main：先在旁边解压、全部检查通过，再停旧的网页桥、换目录；
    // 用户在网页端存的备注、联系人、.env 等带到新目录；换完自检失败就换回旧的
    public void InstallBridgeZip(FileInfo zip)
    {
        string stamp = Path.Combine(store.Work, ".bridge-stamp");
        string zipHash = Sha256Upper(zip.FullName);
        if (BridgePackage.IsReady(places) && File.Exists(stamp) && string.Equals(File.ReadAllText(stamp).Trim(), zipHash, StringComparison.OrdinalIgnoreCase))
        {
            BridgeError = "";
            return;
        }
        string stage = Path.Combine(store.Root, "_bridge_stage_" + Guid.NewGuid().ToString("N"));
        string backup = Path.Combine(store.Root, "_bridge_backup_" + DateTime.Now.ToString("yyyyMMdd_HHmmss_fff"));
        bool oldMoved = false, newMoved = false;
        try
        {
            try { File.Delete(zip.FullName + ":Zone.Identifier"); } catch { }
            Directory.CreateDirectory(stage);
            using (var archive = ZipFile.OpenRead(zip.FullName))
            {
                long remaining = 2L * 1024 * 1024 * 1024;
                if (archive.Entries.Count > 50000) throw new PanelStoreException("网页端压缩包文件过多");
                foreach (var entry in archive.Entries)
                    if ((remaining -= entry.Length) < 0) throw new PanelStoreException("网页端压缩包解压后过大");
                archive.ExtractToDirectory(stage);
            }
            string server = FindServerJs(stage) ?? throw new PanelStoreException(@"压缩包里没有 src\server.js: " + zip.FullName);
            string srcRoot = Path.GetDirectoryName(Path.GetDirectoryName(server));
            foreach (string required in new[] { "package.json", @"public\index.html", @"public\app.js", @"src\bridge.js", @"src\cdp.js", @"scripts\validate-bundle.mjs", "bundle-manifest.json" })
                if (!File.Exists(Path.Combine(srcRoot, required))) throw new PanelStoreException("Signal 网页端的文件不全（缺少 " + required + "），请重新运行指挥舱安装包修复。");
            bool nativeZip = UseNativeBridge(srcRoot);
            string node = null;
            if (nativeZip)
            {
                ValidateBundleManifest(srcRoot);
                try { SignalBridge.BridgeHost.LoadRenderedScripts(srcRoot); }
                catch (Exception) { throw new PanelStoreException("Signal 网页端自检没通过，请重新运行指挥舱安装包修复。"); }
            }
            else
            {
                node = Nodes.Find() ?? throw new PanelStoreException("请先安装 Node.js 22 或更高版本，再更新 Signal 网页端。");
                var check = RunNode(node, PanelStore.QuoteWindowsArgument(Path.Combine(srcRoot, @"scripts\validate-bundle.mjs")));
                if (check.code != 0) throw new PanelStoreException("Signal 网页端的文件检查没通过（文件不完整），请重新运行指挥舱安装包修复。");
                check = RunNode(node, PanelStore.QuoteWindowsArgument(Path.Combine(srcRoot, @"src\server.js")) + " --self-test");
                if (check.code != 0) throw new PanelStoreException("Signal 网页端自检没通过，请重新运行指挥舱安装包修复。");
                foreach (string dir in new[] { "src", "public" })
                    foreach (string file in Directory.GetFiles(Path.Combine(srcRoot, dir), "*.js"))
                    {
                        check = RunNode(node, "--check " + PanelStore.QuoteWindowsArgument(file));
                        if (check.code != 0) throw new PanelStoreException("Signal 网页端的文件损坏（" + Path.GetFileName(file) + "），请重新运行指挥舱安装包修复。");
                    }
            }
            StopBridgeNodes();
            // 旧网页桥停下之后再抄用户数据，免得抄到一半还在写
            foreach (string name in new[] { "notes.json", "notes-v2", "contacts-v1", ".env", ".tldr-settings.json", "adult-gif-recent.json" })
            {
                string saved = Path.Combine(store.Work, name);
                if (File.Exists(saved) || Directory.Exists(saved)) CopyInto(saved, Path.Combine(srcRoot, name));
            }
            PanelStore.WriteAtomicText(Path.Combine(srcRoot, ".bridge-stamp"), zipHash);
            if (Directory.Exists(store.Work)) { Directory.Move(store.Work, backup); oldMoved = true; }
            Directory.Move(srcRoot, store.Work);
            newMoved = true;
            if (nativeZip)
            {
                try { SignalBridge.BridgeHost.LoadRenderedScripts(store.Work); }
                catch (Exception) { throw new PanelStoreException("安装后模块检查失败。"); }
            }
            else
            {
                var check = RunNode(node, PanelStore.QuoteWindowsArgument(Path.Combine(store.Work, @"src\server.js")) + " --self-test");
                if (check.code != 0) throw new PanelStoreException("安装后模块检查失败。");
            }
            BridgeError = "";
            store.Log("bridge updated from " + zip.FullName + "; previous code: " + backup);
        }
        catch
        {
            if (newMoved && Directory.Exists(store.Work))
                Directory.Move(store.Work, Path.Combine(store.Root, "_bridge_failed_" + Guid.NewGuid().ToString("N")));
            if (oldMoved && !Directory.Exists(store.Work)) Directory.Move(backup, store.Work);
            throw;
        }
        finally { try { if (Directory.Exists(stage)) Directory.Delete(stage, true); } catch { } }
    }

    public bool ResolveBridge()
    {
        var found = BridgePackage.FindZip(places);
        if (found != null)
        {
            try { InstallBridgeZip(found); return true; }
            catch (Exception e)
            {
                store.Log(e.Message);
                BridgeError = (e as PanelStoreException)?.PublicMessage ?? "Signal 网页端安装失败，请重新运行指挥舱安装包修复。";
                return BridgePackage.IsReady(places);
            }
        }
        if (BridgePackage.IsReady(places)) { BridgeError = ""; return true; }
        BridgeError = "安装目录中缺少 signalwebapp-main.zip，请重新运行指挥舱安装包修复。";
        return false;
    }

    public void EnsureBridge() { if (!ResolveBridge()) throw new PanelStoreException(BridgeError); }
}
