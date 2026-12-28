using System.Diagnostics;
using System.Text;
using System.Text.Json.Nodes;
using BeyondShell.SignalPanel;

// 原来由 node.exe 跑的三个小程序（bt-channel-library.cjs、account-delete.mjs、storage-migrate.mjs）改成 C# 后的对照测试：
// 同一输入分别交给安装包中的 Node 和 C#。比较前归一化时间和目录，迁移后有意变化的备份另行验证。
static class DataTests
{
    static int fails;
    static void Check(bool ok, string name) { Console.WriteLine((ok ? "PASS " : "FAIL ") + name); if (!ok) fails++; }

    public static int Run(string signalWeb)
    {
        fails = 0;
        string node = Path.Combine(signalWeb, "bundled", "node", "node.exe");
        if (!File.Exists(node)) { Console.WriteLine("FAIL data: original node.exe not found at " + node + " (needed to compare against the original JS)"); return 1; }
        string root = Path.Combine(Path.GetTempPath(), "bt-panel-data-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            ChannelLibraryCompare(node, Path.Combine(signalWeb, "bt-channel-library.cjs"), root);
            AccountDeleteCompare(node, Path.Combine(signalWeb, "account-delete.mjs"), root);
            StorageMigrateCompare(node, Path.Combine(signalWeb, "storage-migrate.mjs"), root);
        }
        finally { try { Directory.Delete(root, true); } catch { } }
        return fails;
    }

    static string LastStderr = "";
    static (int code, string stdout) RunNode(string node, IEnumerable<string> args, string stdin = null, string cwd = null)
    {
        var psi = new ProcessStartInfo(node) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true, RedirectStandardInput = stdin != null, StandardOutputEncoding = Encoding.UTF8, WorkingDirectory = cwd ?? Path.GetTempPath() };
        foreach (string a in args) psi.ArgumentList.Add(a);
        var result = TestProcess.Run(psi, stdin);
        LastStderr = result.stderr.Trim();
        return (result.code, result.stdout.Trim());
    }

    // 两棵树不同的行（只打印差异，免得刷屏）
    static string Diff(string a, string b)
    {
        var la = a.Split('\n'); var lb = b.Split('\n');
        return "    only js: " + string.Join(" | ", la.Except(lb)) + "\n    only c#: " + string.Join(" | ", lb.Except(la));
    }

    static string Tree(string dir)
    {
        if (!Directory.Exists(dir)) return "<none>";
        var sb = new StringBuilder();
        foreach (string f in Directory.EnumerateFileSystemEntries(dir, "*", SearchOption.AllDirectories).OrderBy(x => x, StringComparer.Ordinal))
        {
            string rel = Path.GetRelativePath(dir, f);
            if (rel.Contains(".tmp")) { sb.Append("TEMP LEFT ").Append(rel).Append('\n'); continue; }
            string content = Directory.Exists(f) ? "/" : f.EndsWith(".json", StringComparison.OrdinalIgnoreCase) || f.EndsWith(".lock", StringComparison.OrdinalIgnoreCase) ? " = " + File.ReadAllText(f).Replace(dir.Replace("\\", "\\\\"), "<BASE>").Replace(dir, "<BASE>") : " = " + Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(File.ReadAllBytes(f)));
            sb.Append(rel).Append(content).Append('\n');
        }
        return sb.ToString();
    }

    // ---------------- 统一翻译通道库 ----------------

    static void ChannelLibraryCompare(string node, string cjs, string root)
    {
        string jsDir = Path.Combine(root, "lib-js"), csDir = Path.Combine(root, "lib-cs");
        Directory.CreateDirectory(jsDir); Directory.CreateDirectory(csDir);
        string jsFile = Path.Combine(jsDir, "translation-channels-v1.json"), csFile = Path.Combine(csDir, "translation-channels-v1.json");
        const string U = "11111111-2222-4333-8444-555555555555";
        var steps = new (string label, string request, string presetFile)[]
        {
            ("read missing", "{\"op\":\"read\"}", null),
            ("status missing", "{\"op\":\"status\"}", null),
            ("bad op", "{\"op\":\"drop\"}", null),
            ("not json", "{op:", null),
            ("add openai", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"openai\",\"baseRevision\":0,\"profile\":{\"name\":\" 我的 OpenAI \",\"key\":\"sk-测试\",\"model\":\"gpt-4o\",\"apiFormat\":\"responses\"}}]}", null),
            ("stale revision", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"openai\",\"baseRevision\":0,\"profile\":{\"key\":\"x\"}}]}", null),
            ("add venice", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"venice\",\"baseRevision\":0,\"profile\":{\"key\":\"v-key\"}}]}", null),
            ("read after venice", "{\"op\":\"read\"}", null),
            ("custom ok", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"custom:" + U + "\",\"baseRevision\":0,\"profile\":{\"name\":\"Azure\",\"baseUrl\":\"https://my.openai.azure.com/openai?api-version=2024-10-21\",\"apiFormat\":\"chat\",\"authMode\":\"api-key\"}}]}", null),
            ("custom http", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"custom:" + U.Replace('1', 'a') + "\",\"baseRevision\":0,\"profile\":{\"baseUrl\":\"http://x.example.com\"}}]}", null),
            ("custom localhost", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"custom:" + U.Replace('1', 'b') + "\",\"baseRevision\":0,\"profile\":{\"baseUrl\":\"https://api.local\"}}]}", null),
            ("custom ip", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"custom:" + U.Replace('1', 'c') + "\",\"baseRevision\":0,\"profile\":{\"baseUrl\":\"https://10.0.0.1\"}}]}", null),
            ("custom ipv6", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"custom:" + U.Replace('1', 'c') + "\",\"baseRevision\":0,\"profile\":{\"baseUrl\":\"https://[::1]/v1\"}}]}", null),
            ("custom userinfo", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"custom:" + U.Replace('1', 'd') + "\",\"baseRevision\":0,\"profile\":{\"baseUrl\":\"https://u:p@x.example.com\"}}]}", null),
            ("custom extra query", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"custom:" + U.Replace('1', 'e') + "\",\"baseRevision\":0,\"profile\":{\"baseUrl\":\"https://x.example.com/?key=1\"}}]}", null),
            ("custom hash", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"custom:" + U.Replace('1', 'f') + "\",\"baseRevision\":0,\"profile\":{\"baseUrl\":\"https://x.example.com/#frag\"}}]}", null),
            ("custom port ok", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"custom:" + U.Replace('2', 'a') + "\",\"baseRevision\":0,\"profile\":{\"baseUrl\":\"https://x.example.com:8443/v1\",\"apiFormat\":\"anthropic\"}}]}", null),
            ("custom empty url", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"custom:" + U.Replace('2', 'b') + "\",\"baseRevision\":0,\"profile\":{\"baseUrl\":\"   \"}}]}", null),
            ("model space", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"groq\",\"baseRevision\":0,\"profile\":{\"model\":\"llama 3\"}}]}", null),
            ("control char", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"groq\",\"baseRevision\":0,\"profile\":{\"key\":\"a\\u0007b\"}}]}", null),
            ("number name", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"groq\",\"baseRevision\":0,\"profile\":{\"name\":5}}]}", null),
            ("zero name falls back", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"groq\",\"baseRevision\":0,\"profile\":{\"name\":0,\"model\":\"\"}}]}", null),
            ("bad format", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"deepl\",\"baseRevision\":0,\"profile\":{\"apiFormat\":\"responses\"}}]}", null),
            ("bad auth", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"deepl\",\"baseRevision\":0,\"profile\":{\"authMode\":\"cookie\"}}]}", null),
            ("unknown id", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"bing\",\"baseRevision\":0,\"profile\":{}}]}", null),
            ("duplicate change", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"groq\",\"baseRevision\":0,\"profile\":{}},{\"id\":\"groq\",\"baseRevision\":0,\"profile\":{}}]}", null),
            ("no changes", "{\"op\":\"mutate\",\"changes\":[]}", null),
            ("missing profile", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"groq\",\"baseRevision\":0}]}", null),
            ("fraction revision", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"groq\",\"baseRevision\":0.5,\"profile\":{}}]}", null),
            ("update openai", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"openai\",\"baseRevision\":1,\"profile\":{\"key\":\"sk-new\"}},{\"id\":\"mistral\",\"baseRevision\":0,\"profile\":{\"key\":\"m\"}}]}", null),
            ("delete venice", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"venice\",\"baseRevision\":2,\"profile\":null}]}", null),
            ("status", "{\"op\":\"status\"}", null),
            ("read final", "{\"op\":\"read\"}", null),
            ("corrupt file", "{\"op\":\"read\"}", "{not json"),
            ("bad version", "{\"op\":\"status\"}", "{\"version\":2,\"revision\":0,\"items\":[]}"),
            ("item rev above lib", "{\"op\":\"read\"}", "{\"version\":1,\"revision\":1,\"items\":[{\"id\":\"groq\",\"revision\":2,\"profile\":{}}]}"),
            ("disk venice with bom", "{\"op\":\"read\"}", "\uFEFF{\"version\":1,\"revision\":3,\"items\":[{\"id\":\"custom:9bc76618-58d8-4a58-a6a7-c4187f542379\",\"revision\":3,\"profile\":{\"name\":\"V\",\"key\":\"k\",\"model\":\"\",\"apiFormat\":\"chat\",\"baseUrl\":\"https://api.venice.ai/api/v1\",\"addressMode\":\"auto\",\"authMode\":\"bearer\"}}]}"),
            ("venice collision", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"custom:9bc76618-58d8-4a58-a6a7-c4187f542379\",\"baseRevision\":0,\"profile\":{\"baseUrl\":\"https://other.example.com\"}}]}", null),
        };
        int same = 0;
        foreach (var step in steps)
        {
            if (step.presetFile != null) { File.WriteAllText(jsFile, step.presetFile, new UTF8Encoding(false)); File.WriteAllText(csFile, step.presetFile, new UTF8Encoding(false)); }
            var (code, stdout) = RunNode(node, new[] { cjs, jsFile }, step.request);
            int jsStatus; string jsBody;
            try
            {
                var o = JsonNode.Parse(stdout);
                if (o?["ok"]?.GetValue<bool>() == true) { jsStatus = 200; jsBody = o["value"].ToJsonString(); }
                else
                {
                    int st = (int)o["status"].GetValue<double>();
                    jsStatus = st is 400 or 409 or 413 or 423 ? st : 500;
                    jsBody = new JsonObject { ["error"] = o["error"].GetValue<string>() }.ToJsonString();
                }
            }
            catch { jsStatus = -1; jsBody = "node said: " + stdout; }
            var (csStatus, csNode) = ChannelLibrary.Handle(csFile, step.request);
            string csBody = csNode.ToJsonString();
            string jsDisk = File.Exists(jsFile) ? File.ReadAllText(jsFile) : "<none>", csDisk = File.Exists(csFile) ? File.ReadAllText(csFile) : "<none>";
            string jsGood = File.Exists(jsFile + ".last-good") ? File.ReadAllText(jsFile + ".last-good") : "<none>", csGood = File.Exists(csFile + ".last-good") ? File.ReadAllText(csFile + ".last-good") : "<none>";
            bool ok = jsStatus == csStatus && jsBody == csBody && jsDisk == csDisk && jsGood == csGood && !Directory.Exists(csFile + ".lock");
            if (ok) same++;
            else
            {
                Console.WriteLine("  channel library differs at '" + step.label + "':");
                Console.WriteLine("    js: " + jsStatus + " " + jsBody);
                Console.WriteLine("    c#: " + csStatus + " " + csBody);
                if (jsDisk != csDisk) Console.WriteLine("    disk js:\n" + jsDisk + "\n    disk c#:\n" + csDisk);
            }
        }
        Check(same == steps.Length, "channel library: " + same + "/" + steps.Length + " steps identical to original JS (reply, file, last-good copy)");
    }

    // ---------------- 删除账号资料 ----------------

    static string MakeAccountsFixture(string baseDir, bool collide = false, bool lastGood = false)
    {
        string r = Path.Combine(baseDir, "signalwebapp"), d = Path.Combine(baseDir, "SignalData");
        foreach (string n in new[] { "Account2", "Account3" })
        {
            Directory.CreateDirectory(Path.Combine(d, n, "IndexedDB"));
            File.WriteAllText(Path.Combine(d, n, "IndexedDB", "db.bin"), "资料-" + n);
        }
        Directory.CreateDirectory(Path.Combine(r, "signalwebapp-main", "contacts-v1", "9223"));
        File.WriteAllText(Path.Combine(r, "signalwebapp-main", "contacts-v1", "9223", "c.json"), "{}");
        Directory.CreateDirectory(Path.Combine(r, "signalwebapp-main", "notes-v2", "9223"));
        File.WriteAllText(Path.Combine(r, "signalwebapp-main", "notes-v2", "9223", "n.json"), "{}");
        Directory.CreateDirectory(Path.Combine(r, "lan-data", "9223"));
        Directory.CreateDirectory(Path.Combine(r, "transcription-data", "results", "9223"));
        Directory.CreateDirectory(Path.Combine(r, "transcription-data", "temporary", "x"));
        Directory.CreateDirectory(Path.Combine(r, "signalwebapp-main", "contacts-v1", "9224"));
        var accounts = new JsonArray
        {
            new JsonObject { ["name"] = "Account2", ["dataDir"] = Path.Combine(d, "Account2"), ["cdpPort"] = 9223, ["webPort"] = 7701, ["note"] = "主号" },
            new JsonObject { ["name"] = "Account3", ["dataDir"] = Path.Combine(d, "Account3"), ["cdpPort"] = collide ? 9223 : 9224, ["webPort"] = 7702 },
        };
        File.WriteAllText(Path.Combine(r, "accounts.json"), accounts.ToJsonString(), new UTF8Encoding(true));
        // 面板每次保存账号都会写的完好副本（路径指向旧数据目录）
        if (lastGood) File.WriteAllText(Path.Combine(r, "accounts.json.last-good"), accounts.ToJsonString(PanelPaths.Indented));
        File.WriteAllText(Path.Combine(r, "deleted-accounts.json"), "[{\"name\":\"Account9\",\"cdpPort\":9300,\"webPort\":7800}]");
        // account-delete.mjs 从网页桥的 transcription-runtime.js 借锁：照原样放一份
        return r;
    }

    static void AccountDeleteCompare(string node, string mjs, string root)
    {
        string bridgeZip = Path.Combine(Path.GetDirectoryName(mjs), "signalwebapp-main.zip");
        string runtimeSource = null;
        if (File.Exists(bridgeZip))
        {
            using var zip = System.IO.Compression.ZipFile.OpenRead(bridgeZip);
            var entry = zip.Entries.FirstOrDefault(e => e.FullName.Replace('\\', '/').EndsWith("src/transcription-runtime.js", StringComparison.Ordinal));
            if (entry != null) using (var r = new StreamReader(entry.Open())) runtimeSource = r.ReadToEnd();
        }
        if (runtimeSource == null) { Check(false, "account delete: transcription-runtime.js not found in bridge zip"); return; }

        var cases = new (string label, string name, string confirm, bool collide, bool locked)[]
        {
            ("delete Account2", "Account2", "Account2", false, false),
            ("confirm mismatch", "Account2", "account2", false, false),
            ("Account1 refused", "Account1", "Account1", false, false),
            ("port shared", "Account2", "Account2", true, false),
            ("missing account", "Account7", "Account7", false, false),
            ("busy transcription", "Account2", "Account2", false, true),
        };
        int same = 0;
        for (int i = 0; i < cases.Length; i++)
        {
            var c = cases[i];
            string js = Path.Combine(root, "del-js-" + i), cs = Path.Combine(root, "del-cs-" + i);
            string jsRoot = MakeAccountsFixture(js, c.collide), csRoot = MakeAccountsFixture(cs, c.collide);
            Directory.CreateDirectory(Path.Combine(jsRoot, "signalwebapp-main", "src"));
            File.WriteAllText(Path.Combine(jsRoot, "signalwebapp-main", "src", "transcription-runtime.js"), runtimeSource);
            Directory.CreateDirectory(Path.Combine(csRoot, "signalwebapp-main", "src"));
            File.WriteAllText(Path.Combine(csRoot, "signalwebapp-main", "src", "transcription-runtime.js"), runtimeSource);
            if (c.locked)
                foreach (string r in new[] { jsRoot, csRoot })
                    File.WriteAllText(Path.Combine(r, "transcription-data", "worker.lock"), "{\"pid\":" + Environment.ProcessId + ",\"childPid\":null,\"token\":\"t\"}");
            var (code, stdout) = RunNode(node, new[] { mjs, "--root", jsRoot, "--dataRoot", Path.Combine(js, "SignalData"), "--name", c.name, "--confirmName", c.confirm });
            string jsResult = stdout;
            string csResult;
            try { AccountDataDelete.Run(csRoot, Path.Combine(cs, "SignalData"), c.name, c.confirm); csResult = "{\"ok\":true}"; }
            catch (PanelStoreException e) { csResult = new JsonObject { ["ok"] = false, ["error"] = e.Message }.ToJsonString(new System.Text.Json.JsonSerializerOptions { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping, TypeInfoResolver = new System.Text.Json.Serialization.Metadata.DefaultJsonTypeInfoResolver() }); }
            string jsTree = Tree(js), csTree = Tree(cs);
            bool ok = jsResult == csResult && jsTree == csTree;
            if (ok) same++;
            else
            {
                Console.WriteLine("  account delete differs at '" + c.label + "':\n    js: " + jsResult + "\n    c#: " + csResult + "\n    node exit " + code + (LastStderr.Length > 0 ? ", stderr: " + LastStderr : ""));
                if (jsTree != csTree) Console.WriteLine(Diff(jsTree, csTree));
            }
        }
        Check(same == cases.Length, "account delete: " + same + "/" + cases.Length + " cases identical to original JS (result and every file left behind)");
    }

    // ---------------- 迁移存储位置 ----------------

    static void StorageMigrateCompare(string node, string mjs, string root)
    {
        var cases = new (string label, string target, bool cleanup, bool prefill, bool pointer, bool lastGood)[]
        {
            ("move and keep old", @"Move\新位置", false, false, false, false),
            ("move and clean up", @"Move\新位置", true, false, true, false),
            ("target not empty", @"Move\新位置", false, true, false, false),
            ("target inside source", @"signalwebapp\inner", false, false, false, false),
            ("drive root", "ROOT", false, false, false, false),
            ("keep old, with last-good copy", @"Move\新位置", false, false, false, true),
            ("clean up, with last-good copy", @"Move\新位置", true, false, true, true),
        };
        // 新位置的完好副本是有意和旧 JS 不同的地方（旧 JS 原样搬走指向旧目录的副本）：不参与逐字比较，单独检查
        string newGood = Path.Combine("Move", "新位置", "signalwebapp", "accounts.json.last-good");
        int same = 0;
        for (int i = 0; i < cases.Length; i++)
        {
            var c = cases[i];
            string[] results = new string[2], trees = new string[2];
            for (int side = 0; side < 2; side++)
            {
                string baseDir = Path.Combine(root, "mig-" + i + (side == 0 ? "-js" : "-cs"));
                string r = MakeAccountsFixture(baseDir, lastGood: c.lastGood);
                string d = Path.Combine(baseDir, "SignalData");
                string here = Path.Combine(baseDir, "launcher");
                Directory.CreateDirectory(here);
                string pointer = Path.Combine(baseDir, "lad", "SignalWebPanel", "storage-location.json");
                if (c.pointer) { Directory.CreateDirectory(Path.GetDirectoryName(pointer)); File.WriteAllText(pointer, new JsonObject { ["version"] = 1, ["root"] = r, ["dataRoot"] = d }.ToJsonString()); }
                string target = c.target == "ROOT" ? Path.GetPathRoot(baseDir) : Path.Combine(baseDir, c.target);
                if (c.prefill) { Directory.CreateDirectory(target); File.WriteAllText(Path.Combine(target, "x.txt"), "x"); }
                string result;
                if (side == 0) result = RunNode(node, new[] { mjs, "--root", r, "--dataRoot", d, "--target", target, "--pointer", pointer, "--launcherDir", here, "--cleanup", c.cleanup ? "true" : "false" }).stdout;
                else
                {
                    try { result = StorageMigration.Run(r, d, target, pointer, here, c.cleanup).ToJsonString(PanelPaths.Compact); }
                    catch (PanelStoreException e) { result = new JsonObject { ["ok"] = false, ["error"] = e.Message }.ToJsonString(PanelPaths.Compact); }
                }
                // 时间和所在目录两边必然不同：换成占位再比较
                string Norm(string s) => System.Text.RegularExpressions.Regex.Replace(s.Replace(baseDir.Replace("\\", "\\\\"), "<BASE>").Replace(baseDir, "<BASE>"), @"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z", "<TIME>");
                results[side] = Norm(result);
                var tree = new StringBuilder();
                foreach (string f in Directory.EnumerateFiles(baseDir, "*", SearchOption.AllDirectories).OrderBy(x => x, StringComparer.Ordinal))
                {
                    string rel = Path.GetRelativePath(baseDir, f);
                    if (rel == newGood) continue;
                    string text = rel.EndsWith(".json", StringComparison.OrdinalIgnoreCase) || rel.EndsWith(".last-good", StringComparison.OrdinalIgnoreCase) ? Norm(File.ReadAllText(f)) : Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(File.ReadAllBytes(f)));
                    tree.Append(rel).Append(" = ").Append(text).Append('\n');
                }
                trees[side] = tree.ToString();
            }
            bool ok = results[0] == results[1] && trees[0] == trees[1];
            if (ok) same++;
            else
            {
                Console.WriteLine("  storage migrate differs at '" + c.label + "':\n    js: " + results[0] + "\n    c#: " + results[1]);
                if (trees[0] != trees[1]) Console.WriteLine(Diff(trees[0], trees[1]));
            }
        }
        Check(same == cases.Length, "storage migrate: " + same + "/" + cases.Length + " cases identical to original JS (result, new accounts.json, locator, receipt, old data)");

        foreach (bool overlap in new[] { false, true })
        {
            string dir = Path.Combine(root, "import-" + overlap), r = MakeAccountsFixture(dir);
            string d = Path.Combine(dir, "SignalData"), ext = Path.Combine(overlap ? d : dir, "external");
            Directory.CreateDirectory(ext);
            string marker = Path.Combine(ext, "config.json"), pointer = Path.Combine(dir, "location.json");
            File.WriteAllText(marker, "{\"original\":true}");
            var imported = new JsonObject { ["name"]="Account4", ["imported"]=true, ["dataDir"]=ext, ["cdpPort"]=9444, ["webPort"]=7888 };
            var store = new PanelStore(r,d);
            if (overlap)
            {
                // 旧版本遗留的重叠目录仍须在迁移入口拒绝，不能依赖新面板的写入校验。
                var legacy = store.GetAccounts();
                legacy.Add(imported);
                PanelStore.WriteJsonList(store.ConfigPath, legacy);
            }
            else store.MutateAccounts(items => items.Add(imported));
            var before = File.ReadAllBytes(store.ConfigPath);
            try
            {
                var result = StorageMigration.Run(r,d,Path.Combine(dir,"moved"),pointer,Path.Combine(dir,"launcher"),true);
                var moved = new PanelStore((string)result["root"], (string)result["dataRoot"]);
                File.Delete(moved.ConfigPath);
                Check(!overlap && (bool)result["cleaned"] && !Directory.Exists(d) &&
                    JsonNode.DeepEquals(moved.GetAccounts()[2], imported) && File.ReadAllText(marker) == "{\"original\":true}",
                    "migration and backup preserve independent imported profile with cleanup");
            }
            catch (PanelStoreException)
            {
                Check(overlap && !File.Exists(pointer) && File.ReadAllBytes(store.ConfigPath).SequenceEqual(before) &&
                    File.ReadAllText(marker) == "{\"original\":true}", "migration refuses overlapping imported profile before deleting any data");
            }
        }

        // ---- 迁移后不做任何账号编辑，主文件损坏：要能用新位置的完好副本恢复，且只指向新目录 ----
        foreach (bool cleanup in new[] { false, true })
        foreach (string damage in new[] { "truncated", "garbage", "zeros", "empty", "missing" })
        {
            string baseDir = Path.Combine(root, "mig-recover-" + (cleanup ? "clean-" : "keep-") + damage);
            string r = MakeAccountsFixture(baseDir, lastGood: true), d = Path.Combine(baseDir, "SignalData");
            string target = Path.Combine(baseDir, "Move", "新位置");
            var res = StorageMigration.Run(r, d, target, Path.Combine(baseDir, "lad", "SignalWebPanel", "storage-location.json"), Path.Combine(baseDir, "launcher"), cleanup);
            string newRoot = (string)res["root"], newData = (string)res["dataRoot"];
            string config = Path.Combine(newRoot, "accounts.json");
            bool copyMatches = File.ReadAllText(config + ".last-good") == File.ReadAllText(config);
            byte[] whole = File.ReadAllBytes(config);
            switch (damage)
            {
                case "truncated": File.WriteAllBytes(config, whole.Take(whole.Length / 2).ToArray()); break;
                case "garbage": File.WriteAllText(config, "{\"name\":"); break;
                case "zeros": File.WriteAllBytes(config, new byte[whole.Length]); break;
                case "empty": File.WriteAllBytes(config, Array.Empty<byte>()); break;
                case "missing": File.Delete(config); break;
            }
            var store = new PanelStore(newRoot, newData);
            string err = "";
            JsonArray got = null;
            try { got = store.GetAccounts(); } catch (Exception e) { err = e.Message; }
            var names = got?.Select(a => (string)a["name"]).ToList() ?? new List<string>();
            bool allNew = got != null && got.All(a => PanelPaths.Inside(newData, (string)a["dataDir"]) && Directory.Exists((string)a["dataDir"]));
            bool restored = got != null && File.Exists(config) && PanelStore.Str(store.GetAccounts()[0]?["name"]) == "Account2";
            Check(copyMatches && err == "" && names.SequenceEqual(new[] { "Account2", "Account3" }) && allNew && restored && (string)got[0]["note"] == "主号",
                  "storage migrate + " + (cleanup ? "clean up" : "keep old") + ", accounts.json " + damage + " -> restored from new last-good, all accounts point at new folder" + (err == "" ? "" : " (" + err + ")"));
        }
    }
}
