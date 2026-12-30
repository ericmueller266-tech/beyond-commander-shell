using System.Diagnostics;
using System.Text;
using System.Text.Json.Nodes;
using BeyondShell.SignalPanel;

// 用法：dotnet run --project tests/signal-panel-store/PanelStoreTest.csproj [-- <SignalPanel.ps1>]
// 给了 SignalPanel.ps1 时，再用 Windows PowerShell 5.1 读 C# 写的文件、C# 读 PowerShell 写的文件。
// 同一个测试程序复制成 Signal.exe / node.exe 时，扮演假的 Signal 桌面版和假的 Node 网页桥（启停账号的测试用）
if (args is ["--contact-safety"] or ["--unicode-safety"]) return await BridgeDiffTests.Safety(args[0]);
if (args is ["--test-flood"]) { Console.Write(new string('x', 256 * 1024)); Console.Error.Write(new string('y', 256 * 1024)); return 0; }
if (args is ["--signal-panel" or "--signal-bridge" or "--guard", "--test-hang"]) { Thread.Sleep(30000); return 1; }
if (args is ["--test-self"])
{
    var places = new PanelPlaces { Here = Path.Combine(AppContext.BaseDirectory, "Signal-web") };
    return new PanelApp(new PanelStore(Path.Combine(AppContext.BaseDirectory, "signalwebapp"),
        Path.Combine(AppContext.BaseDirectory, "SignalData")), places).DefaultTranslatorRunning() ? 1 : 0;
}
if (args is ["--test-hang"]) { Thread.Sleep(30000); return 1; }
if (args is ["--only-audit"]) return HttpTests.Run() + AdultGifTests.Run() + AppTests.Run();
if (args is ["--only-stability"]) { StabilityTests.Run(); return 0; }
string selfName = Path.GetFileNameWithoutExtension(Environment.ProcessPath ?? "");
if (selfName.Equals("Signal", StringComparison.OrdinalIgnoreCase)) return FakeApps.Signal(args);
if (selfName.Equals("node", StringComparison.OrdinalIgnoreCase)) return FakeApps.Node(args);

// 分组参数会提前返回。单跑一组无法覆盖默认流程和另行执行的网页桥对照测试。
if (args is ["--only-account-admin"]) return AccountAdminTests.Run();
if (args is ["--only-update-stops"]) return BackgroundTests.UpdateStops();
if (args.Contains("--only-cdp")) { int f = CdpTests.Run(); Console.WriteLine(f == 0 ? "ALL PASS" : f + " failed"); return f == 0 ? 0 : 1; }
if (args.Contains("--only-app")) { int f = AppTests.Run(); Console.WriteLine(f == 0 ? "ALL PASS" : f + " failed"); return f == 0 ? 0 : 1; }
if (args.Contains("--only-lan")) { int f = LanTests.Run(); Console.WriteLine(f == 0 ? "ALL PASS" : f + " failed"); return f == 0 ? 0 : 1; }
if (args is ["--panel-ui", var panelHtml]) return AppTests.Run(panelHtml);
// 网页桥 C# 版和 Node 版逐条对照：--bridge-diff <打过补丁的 signalwebapp-main.zip 或解压目录> [node.exe]（CI 在 Prepare-SignalBridge.ps1 之后跑）
int diffAt = Array.IndexOf(args, "--bridge-diff");
if (diffAt >= 0) { int f = BridgeDiffTests.Run(args[diffAt + 1], diffAt + 2 < args.Length ? args[diffAt + 2] : "node"); Console.WriteLine(f == 0 ? "ALL PASS" : f + " failed"); return f == 0 ? 0 : 1; }

if (OperatingSystem.IsWindows())
{
    Process StartHelper() => Process.Start(new ProcessStartInfo(Environment.ProcessPath, "--test-hang") {
        UseShellExecute = false, CreateNoWindow = true
    });
    using var managed = StartHelper();
    using var other = StartHelper();
    using var job = new BeyondShell.BackgroundJob();
    try
    {
        if (!job.Attach(managed)) throw new Exception("job assignment failed");
        job.Dispose();
        if (!managed.WaitForExit(4000) || other.HasExited || job.Attach(other))
            throw new Exception("unexpected child lifetime");
        Console.WriteLine("PASS Win32 job closes only the assigned child and rejects a closed handle");
    }
    finally
    {
        if (!managed.HasExited) managed.Kill();
        if (!other.HasExited) other.Kill();
    }
}
if (args is ["--only-job"]) return 0;
BridgeDiffTests.CheckDesktopWindow().GetAwaiter().GetResult();
BridgeDiffTests.CheckPolish().GetAwaiter().GetResult();
if (args is ["--only-polish"]) return 0;
StabilityTests.Run();
int fails = 0;
void Check(bool ok, string name) { Console.WriteLine((ok ? "PASS " : "FAIL ") + name); if (!ok) fails++; }

string baseDir = Path.Combine(Path.GetTempPath(), "bt-panel-store-cs-" + Guid.NewGuid().ToString("N"));
string dataRoot = Path.Combine(baseDir, "SignalData"), root = Path.Combine(baseDir, "signalwebapp");
Directory.CreateDirectory(root);
Directory.CreateDirectory(Path.Combine(dataRoot, "Account2"));
Directory.CreateDirectory(Path.Combine(dataRoot, "Account3"));
var store = new PanelStore(root, dataRoot);

JsonObject Acct(string name, int web, int cdp, string dir) => new()
{
    ["name"] = name, ["dataDir"] = dir, ["webPort"] = web, ["cdpPort"] = cdp,
    ["showWindow"] = false, ["autoStart"] = true, ["note"] = "备注", ["proxy"] = ""
};
JsonArray Two() => new(Acct("Account2", 7802, 9302, Path.Combine(dataRoot, "Account2")), Acct("Account3", 7803, 9303, Path.Combine(dataRoot, "Account3")));
void Zero(string path, int n) => File.WriteAllBytes(path, new byte[n]);
int Broken(string path) => Directory.GetFiles(Path.GetDirectoryName(path), Path.GetFileName(path) + ".broken-*").Length;
string LogText() => File.Exists(store.LogPath) ? File.ReadAllText(store.LogPath) : "";
string Name(JsonNode n) => (string)n["name"];

try
{
    // 1. runtime.json 全是 0 字节：当作空的、改写成 []、备份一份、记日志
    Zero(store.RuntimePath, 96);
    Check(store.GetRuntime().Count == 0, "zero-filled runtime.json reads as empty");
    Check(File.ReadAllText(store.RuntimePath).Trim() == "[]", "zero-filled runtime.json rewritten as []");
    Check(Broken(store.RuntimePath) == 1, "zero-filled runtime.json backed up once");
    Check(LogText().Contains("runtime.json 内容损坏"), "runtime corruption logged");

    // 2. runtime.json 是别的乱码
    File.WriteAllText(store.RuntimePath, "<html>oops</html>");
    Check(store.GetRuntime().Count == 0, "garbage runtime.json reads as empty");
    Check(File.ReadAllText(store.RuntimePath).Trim() == "[]", "garbage runtime.json rewritten");
    Check(Broken(store.RuntimePath) == 2, "two distinct broken runtime files backed up without delay");

    // 3. 完好的 accounts.json：照常读；没有完好副本 → 第一次读成功时补一份
    PanelStore.WriteJsonList(store.ConfigPath, Two());
    var a = store.GetAccounts();
    Check(a.Count == 2 && Name(a[0]) == "Account2" && (string)a[1]["note"] == "备注", "valid accounts.json reads");
    Check(File.Exists(store.ConfigPath + ".last-good"), "last-good copy seeded on first good read");

    // 4. accounts.json 全是 0 字节：用完好副本恢复，并写回主文件
    Zero(store.ConfigPath, 300);
    a = store.GetAccounts();
    Check(a.Count == 2 && Name(a[1]) == "Account3", "zero-filled accounts.json restored from last-good");
    Check(JsonNode.Parse(File.ReadAllText(store.ConfigPath)) is JsonArray { Count: 2 }, "restored accounts written back to accounts.json");
    Check(LogText().Contains("完好副本恢复"), "accounts restore logged");

    // 5. accounts.json 变成空文件（0 字节）：同样恢复，不当成“没有账号”
    File.WriteAllBytes(store.ConfigPath, Array.Empty<byte>());
    Check(store.GetAccounts().Count == 2, "empty accounts.json restored from last-good");

    File.Delete(store.ConfigPath);
    store.MutateAccounts(items => items.Add(Acct("Account4", 7804, 9304, Path.Combine(dataRoot, "Account4"))));
    Check(store.GetAccounts().Select(Name).SequenceEqual(new[] { "Account2", "Account3", "Account4" }),
        "missing accounts.json must not discard previous accounts on next edit");
    File.Delete(store.ConfigPath);
    File.WriteAllText(store.ConfigPath + ".last-good", "null");
    bool blocked = false;
    try { store.MutateAccounts(_ => { }); } catch (PanelStoreException) { blocked = true; }
    Check(blocked && !File.Exists(store.ConfigPath) && File.ReadAllText(store.ConfigPath + ".last-good") == "null",
        "missing primary and damaged backup block edits");
    var swapped = Two();
    swapped[0]["dataDir"] = (string)swapped[1]["dataDir"];
    PanelStore.WriteJsonList(store.ConfigPath + ".last-good", swapped);
    blocked = false;
    try { store.GetAccounts(); } catch (PanelStoreException) { blocked = true; }
    Check(blocked && !File.Exists(store.ConfigPath), "backup cannot restore a different account's directory");
    string ledger = Path.Combine(root, "deleted-accounts.json");
    PanelStore.WriteJsonList(ledger, Two());
    PanelStore.WriteJsonList(store.ConfigPath + ".last-good", Two());
    blocked = false;
    try { store.GetAccounts(); } catch (PanelStoreException) { blocked = true; }
    Check(blocked && !File.Exists(store.ConfigPath), "backup cannot revive a retired account");
    File.Delete(ledger);
    store.SaveAccounts(Two());

    foreach (string invalid in new[] { "null", "false", "[null]", "{}", "[{},{}]" })
    {
        File.WriteAllText(store.ConfigPath, invalid);
        Check(store.GetAccounts().Count == 2 && JsonNode.Parse(File.ReadAllText(store.ConfigPath)) is JsonArray { Count: 2 },
            "invalid account structure restored: " + invalid);
    }
    foreach (string invalid in new[] { "", "null", "[null]" })
    {
        File.WriteAllText(store.ConfigPath, invalid);
        File.WriteAllText(store.ConfigPath + ".last-good", "null");
        bool mutated = false, rejected = false;
        try { store.MutateAccounts(_ => mutated = true); } catch (PanelStoreException) { rejected = true; }
        Check(rejected && !mutated && File.ReadAllText(store.ConfigPath) == invalid &&
              File.ReadAllText(store.ConfigPath + ".last-good") == "null", "unrecoverable accounts reject mutation: " + invalid);
    }
    File.WriteAllText(store.ConfigPath, Two()[0].ToJsonString());
    Check(store.GetAccounts().Count == 1, "legacy single account object readable");
    File.WriteAllText(store.ConfigPath, "[" + Two().ToJsonString() + "]");
    Check(store.GetAccounts().Count == 2, "legacy nested account list readable");
    store.SaveAccounts(new JsonArray());
    File.WriteAllText(store.ConfigPath, "null");
    Check(store.GetAccounts().Count == 0 && File.ReadAllText(store.ConfigPath) == "[]", "valid empty backup restores as an explicit list");

    // 6. 只有一个账号：保存、弄坏、恢复后仍是一个账号
    store.SaveAccounts(new JsonArray(Acct("Account2", 7802, 9302, Path.Combine(dataRoot, "Account2"))));
    Zero(store.ConfigPath, 120);
    a = store.GetAccounts();
    Check(a.Count == 1 && Name(a[0]) == "Account2", "single-account last-good restore");

    // 7. 完好副本里的数据目录不在当前数据目录下（迁移过存储位置）：不能用它恢复，报出文件名
    PanelStore.WriteJsonList(store.ConfigPath + ".last-good", new JsonArray(Acct("Account9", 7809, 9309, @"C:\Elsewhere\Account9")));
    Zero(store.ConfigPath, 120);
    string msg = "";
    try { store.GetAccounts(); } catch (PanelStoreException e) { msg = e.Message; }
    Check(msg.Contains("accounts.json 内容损坏") && msg.Contains(".broken-"), "stale last-good rejected; error names the file");
    int before = Broken(store.ConfigPath);
    for (int i = 0; i < 3; i++) { try { store.GetAccounts(); } catch (PanelStoreException) { } }
    Check(Broken(store.ConfigPath) == before, "same broken file is backed up only once");

    // 8. 写文件：内容完全一致、UTF-8 无 BOM、替换已有文件、不留临时文件
    string f = Path.Combine(root, "atomic.json");
    PanelStore.WriteAtomicText(f, "{\"a\":\"中文\"}");
    PanelStore.WriteAtomicText(f, "{\"b\":\"第二次\"}");
    byte[] bytes = File.ReadAllBytes(f);
    Check(bytes[0] != 0xEF && Encoding.UTF8.GetString(bytes) == "{\"b\":\"第二次\"}", "atomic write: exact UTF-8 content, no BOM, replaces");
    var left = Directory.GetFiles(root).Select(Path.GetFileName).Where(n => n.StartsWith("atomic.json") && n != "atomic.json").ToList();
    Check(left.Count == 0, "atomic write leaves no temp files " + string.Join(",", left));

    // 9. 运行记录：同名替换、删除，别的账号不动
    File.Delete(store.RuntimePath);
    store.UpdateRuntime("Account2", new JsonObject { ["name"] = "Account2", ["nodePid"] = 11 });
    store.UpdateRuntime("Account3", new JsonObject { ["name"] = "Account3", ["nodePid"] = 12 });
    store.UpdateRuntime("Account2", new JsonObject { ["name"] = "Account2", ["nodePid"] = 21 });
    var rt = store.GetRuntime();
    Check(rt.Count == 2 && rt.Any(r => Name(r) == "Account2" && (int)r["nodePid"] == 21) && rt.Any(r => Name(r) == "Account3"), "runtime row replaced by name");
    store.UpdateRuntime("Account3", null);
    rt = store.GetRuntime();
    Check(rt.Count == 1 && Name(rt[0]) == "Account2", "runtime row removed by name");

    // 10. 账号配置锁：别人拿着锁时 5 秒后报“正在保存”，不会一直卡住
    using (new FileStream(store.ConfigPath + ".lock", FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None))
    {
        var sw = Stopwatch.StartNew();
        string err = "";
        try { store.SaveAccounts(Two()); } catch (PanelStoreException e) { err = e.Message; }
        Check(err == "账号配置正在保存，请稍后重试" && sw.Elapsed.TotalSeconds is > 4 and < 8, "accounts lock times out with message");
    }

    // 11. 代理地址
    Check(PanelStore.ToProxyUrl("") == "", "proxy: empty");
    Check(PanelStore.ToProxyUrl(" socks5://u:p@1.2.3.4:1080/ ") == "socks5://u:p@1.2.3.4:1080", "proxy: url kept, trailing slash trimmed");
    Check(PanelStore.ToProxyUrl("1.2.3.4:8000:user:p@ss") == "http://user:p%40ss@1.2.3.4:8000", "proxy: vendor format escapes password");
    Check(PanelStore.ToProxyUrl("user:pass@proxy.example:3128") == "http://user:pass@proxy.example:3128", "proxy: user:pass@host:port");
    Check(PanelStore.ToProxyUrl("proxy.example:3128") == "http://proxy.example:3128", "proxy: host:port");
    foreach (var invalid in new[]{"host:0","host:65536","host:99999:user:pass","socks5://host:00000/","user:pass@host:65536"})
    {
        bool rejected=false;
        try { PanelStore.ToProxyUrl(invalid); } catch(PanelStoreException) { rejected=true; }
        Check(rejected,"proxy: reject out-of-range port");
    }
    Check(PanelStore.ToProxyUrl("host:65535")=="http://host:65535","proxy: upper bound");
    string perr = "";
    try { PanelStore.ToProxyUrl("not a proxy"); } catch (PanelStoreException e) { perr = e.Message; }
    Check(perr.StartsWith("代理格式无法识别"), "proxy: invalid rejected");

    // 12. 命令行参数转义（CommandLineToArgvW 规则）
    Check(PanelStore.QuoteWindowsArgument(@"C:\a\b") == @"C:\a\b", "quote: no spaces unchanged");
    Check(PanelStore.QuoteWindowsArgument(@"C:\Program Files\x\") == "\"C:\\Program Files\\x\\\\\"", "quote: trailing backslash doubled");
    Check(PanelStore.QuoteWindowsArgument("say \"hi\"") == "\"say \\\"hi\\\"\"", "quote: inner quotes escaped");

    // 13. 存储位置：迁移锁、配置无效、目录不在 → 报错，不回退
    string lad = Path.Combine(baseDir, "LocalAppData"), profile = Path.Combine(baseDir, "Profile");
    Directory.CreateDirectory(Path.Combine(lad, "SignalWebPanel"));
    var opened = PanelStore.Open(lad, profile);
    Check(opened.Root == Path.Combine(profile, "signalwebapp") && Directory.Exists(opened.DataRoot), "storage: default location created");
    string pointer = Path.Combine(lad, "SignalWebPanel", "storage-location.json");
    File.WriteAllText(pointer, "{\"version\":1,\"root\":\"" + root.Replace("\\", "\\\\") + "\",\"dataRoot\":\"" + dataRoot.Replace("\\", "\\\\") + "\"}");
    opened = PanelStore.Open(lad, profile);
    Check(opened.Root == root && opened.DataRoot == dataRoot, "storage: pointer honored");
    File.WriteAllText(pointer, "{\"version\":1,\"root\":\"Z:\\\\missing\",\"dataRoot\":\"Z:\\\\missing2\"}");
    string serr = "";
    try { PanelStore.Open(lad, profile); } catch (PanelStoreException e) { serr = e.Message; }
    Check(serr.StartsWith("数据磁盘或目录不可用"), "storage: missing disk rejected");
    File.WriteAllText(pointer + ".migration-lock", "");
    serr = "";
    try { PanelStore.Open(lad, profile); } catch (PanelStoreException e) { serr = e.Message; }
    Check(serr.StartsWith("数据迁移尚未结束"), "storage: migration lock blocks start");

    // 14. 和 PowerShell 版互相读写（给了 SignalPanel.ps1 时）
    if (args.Length > 0 && File.Exists(args[0]))
    {
        string ps1 = Path.GetFullPath(args[0]);
        File.Delete(store.ConfigPath);
        File.Delete(store.ConfigPath + ".last-good");
        store.SaveAccounts(Two());
        string psOut = RunPs(ps1, root, dataRoot, "@(Get-Accounts) | ForEach-Object { $_.name + '|' + $_.note + '|' + $_.webPort }");
        Check(psOut.Trim() == "Account2|备注|7802\r\nAccount3|备注|7803".Replace("\r\n", "\n").Replace("\n", Environment.NewLine), "interop: PowerShell reads C#-written accounts.json");
        RunPs(ps1, root, dataRoot, "Save-Accounts @((Get-Accounts) | Select-Object -First 1)");
        a = store.GetAccounts();
        Check(a.Count == 1 && Name(a[0]) == "Account2" && (string)a[0]["note"] == "备注" && (int)a[0]["webPort"] == 7802, "interop: C# reads PowerShell-written single-account list");
    }
    else Console.WriteLine("SKIP interop (pass the path to SignalPanel.ps1 to run it)");

    // 15. 网页服务（门禁规则、请求体、页面、真开端口）
    fails += HttpTests.Run();

    // 16. 找 Signal / Node、认进程、网页桥状态、开机自启
    fails += ProcessTests.Run();

    // 17. 启动 / 停止账号、启动队列、设置、更新网页桥（假 Signal / 假 Node 真进程）
    fails += AccountTests.Run();

    // 18. 面板接口（账号列表、启动、停止、修改、设置）
    fails += AppTests.Run();

    // 19. 新建 / 删除账号、桌面快捷方式、导入、桌面模式
    fails += AccountAdminTests.Run();

    // 20. 页面、工作台绑定、数据位置、通道库、迁移存储
    fails += ExtrasTests.Run();

    // 21. 后台任务：跟着指挥舱退出、Signal 更新后恢复、托盘编号
    fails += BackgroundTests.Run();

    // 21b. 网页桥 CDP 客户端：在假 Signal 调试端口上选对隔离环境（指挥舱内嵌后网页桥重启）
    fails += CdpTests.Run(testListener:true);

    // 21c. 成人动图与媒体格式转换（安全过滤、Host 白名单、GIF 多帧校验、路由与常用持久化）
    fails += AdultGifTests.Run();

    // 21d. 局域网共享与认证（RFC 7914 scrypt 兼容、子网校验、HTTPS 登录/Cookie/退出/管理路由隔离）
    fails += LanTests.Run();

    // 22. 用安装包内的 Signal-web 对照原 JS 实现，迁移后的恢复副本按新目录单独核验。
    if (args.Length > 0 && File.Exists(args[0])) fails += DataTests.Run(Path.GetDirectoryName(Path.GetFullPath(args[0])));
    else Console.WriteLine("SKIP data compare (pass the path to SignalPanel.ps1 to run it)");
}
finally { try { Directory.Delete(baseDir, true); } catch { } }

if (fails > 0) { Console.WriteLine(fails + " Signal panel store test(s) failed"); return 1; }
Console.WriteLine("ALL PASS");
return 0;

// 用 Windows PowerShell 5.1 只加载 SignalPanel.ps1 里存储相关的函数，再跑一段命令
static string RunPs(string ps1, string root, string dataRoot, string command)
{
    string script = Path.Combine(Path.GetTempPath(), "bt-panel-interop-" + Guid.NewGuid().ToString("N") + ".ps1");
    File.WriteAllText(script, @"$ErrorActionPreference = 'Stop'
$names = 'Write-Log','Read-JsonList','Read-LastGoodAccounts','Restore-Accounts','Write-AtomicText','Write-JsonList','Acquire-AccountsLock','Save-Accounts','Get-Accounts','Test-SignalProfileDir','Assert-AccountPorts'
$t = $null; $e = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile('" + ps1.Replace("'", "''") + @"', [ref]$t, [ref]$e)
foreach ($d in @($ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $names -contains $n.Name }, $true))) { . ([scriptblock]::Create($d.Extent.Text)) }
$Root = '" + root.Replace("'", "''") + @"'
$DataRoot = '" + dataRoot.Replace("'", "''") + @"'
$ConfigPath = Join-Path $Root 'accounts.json'; $RuntimePath = Join-Path $Root 'runtime.json'; $LogPath = Join-Path $Root 'panel.log'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
" + command, new UTF8Encoding(true));
    try
    {
        var psi = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "WindowsPowerShell", "v1.0", "powershell.exe"))
        { UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8, CreateNoWindow = true };
        foreach (var x in new[] { "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-File", script }) psi.ArgumentList.Add(x);
        using var p = Process.Start(psi);
        string output = p.StandardOutput.ReadToEnd(), error = p.StandardError.ReadToEnd();
        p.WaitForExit();
        if (p.ExitCode != 0) throw new Exception("PowerShell failed: " + error);
        return output;
    }
    finally { File.Delete(script); }
}
