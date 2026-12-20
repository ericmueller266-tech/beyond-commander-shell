using System.Globalization;
using System.Net.Http;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// main.js 第 5181~5347 行：R51 维护（一键更新 / 撤销、导出诊断、每天自动备份）、版本号、资料与备份、窗口按钮
internal static partial class Core
{
    static readonly SemaphoreSlim shortcutNameLock = new(1, 1);
    // C# 版自己的版本号（设置里显示、诊断包里带上）。翻译补丁、界面、Signal 网页桥的版本照旧从各自的文件读
    public const string BUILD = "commander-r67-csharp-a2";

    // 第几次编译（编译时写进程序：67.0.<次数>），日志和设置里显示，分得清你装的是哪一版
    static string buildRun()
    {
        try
        {
            string v = typeof(Core).Assembly.GetCustomAttributes(typeof(System.Reflection.AssemblyInformationalVersionAttribute), false)
                .OfType<System.Reflection.AssemblyInformationalVersionAttribute>().FirstOrDefault()?.InformationalVersion ?? "";
            var m = Regex.Match(v, @"^\d+\.\d+\.(\d+)");
            return m.Success && m.Groups[1].Value != "0" ? m.Groups[1].Value : "";
        }
        catch { return ""; }
    }

    static UpdatePlan pendingUpdate;

    const string PublicRepo="ericmueller266-tech/beyond-commander-releases";
    static string InstallerUrl(int build)=>$"https://github.com/{PublicRepo}/releases/download/build-{build}/BeyondCommander-Setup.exe";
    static int PublishedBuild(JsonNode release)
    {
        if(release?["draft"]?.GetValue<bool>()!=false || release["prerelease"]?.GetValue<bool>()!=false)return 0;
        var tag=J.S(release,"tag_name");
        if(!Regex.IsMatch(tag??"",@"\Abuild-[1-9][0-9]*\z")||!int.TryParse(tag[6..],out int build))return 0;
        return J.Items(release["assets"]).Any(a=>J.S(a,"name")=="BeyondCommander-Setup.exe"&&
            J.S(a,"state")=="uploaded"&&J.N0(a,"size")>0&&J.S(a,"browser_download_url")==InstallerUrl(build))?build:0;
    }
    static ReleaseAsset offeredRelease;
    static readonly object releaseCheckLock=new();
    static Task<object> activeReleaseCheck;
    static Task<object> CheckPublicRelease()=>SharedReleaseCheck(QueryPublicRelease);
    static Task<object> SharedReleaseCheck(Func<Task<object>> query)
    {
        lock(releaseCheckLock){
            if(activeReleaseCheck is { IsCompleted:false })return activeReleaseCheck;
            return activeReleaseCheck=query();
        }
    }
    static int ReleaseTag(Uri location)
    {
        if(location==null || !location.IsAbsoluteUri)return 0;
        string prefix=$"https://github.com/{PublicRepo}/releases/tag/build-";
        string url=location.AbsoluteUri;
        return url.StartsWith(prefix,StringComparison.Ordinal) && Regex.IsMatch(url[prefix.Length..],@"\A[1-9][0-9]*\z") &&
            int.TryParse(url[prefix.Length..],out int n)?n:0;
    }

    static async Task<object> CheckReleasePage(int current,string error)
    {
        // The public API is rate limited per IP. Only accept GitHub's own latest-release redirect.
        try{
            using var timeout=new CancellationTokenSource(14000);
            var ct=timeout.Token;
            using var client=new HttpClient(new SocketsHttpHandler{Proxy=CurrentSystemProxy.Create(),AllowAutoRedirect=false,UseCookies=false});
            client.DefaultRequestHeaders.UserAgent.ParseAdd("BeyondCommander/67");
            client.DefaultRequestHeaders.CacheControl=new System.Net.Http.Headers.CacheControlHeaderValue{NoCache=true};
            using var page=await client.GetAsync($"https://github.com/{PublicRepo}/releases/latest",HttpCompletionOption.ResponseHeadersRead,ct);
            if((int)page.StatusCode!=302)return new{error};
            int latest=ReleaseTag(page.Headers.Location);
            if(latest==0)return new{error};
            if(latest<=current)return new{current,latest};
            async Task<HttpResponseMessage> Asset(HttpMethod method,string url){
                using var req=new HttpRequestMessage(method,url);
                using var redirect=await client.SendAsync(req,HttpCompletionOption.ResponseHeadersRead,ct);
                var to=redirect.Headers.Location;
                if((int)redirect.StatusCode!=302||to is not {IsAbsoluteUri:true,Scheme:"https",IsDefaultPort:true,UserInfo:""}||
                    to.Host!="release-assets.githubusercontent.com")throw new InvalidDataException();
                using var fetch=new HttpRequestMessage(method,to);
                return await client.SendAsync(fetch,HttpCompletionOption.ResponseHeadersRead,ct);
            }
            using var checksum=await Asset(HttpMethod.Get,$"https://github.com/{PublicRepo}/releases/download/build-{latest}/installer-sha256.txt");
            if(!checksum.IsSuccessStatusCode)return new{error};
            await checksum.Content.LoadIntoBufferAsync(128).WaitAsync(ct);
            string digest=(await checksum.Content.ReadAsStringAsync(ct)).Trim();
            if(!Regex.IsMatch(digest,@"\A[a-fA-F0-9]{64}\z"))return new{error};
            using var installer=await Asset(HttpMethod.Head,InstallerUrl(latest));
            if((int)installer.StatusCode!=200||installer.Content.Headers.ContentLength is not long size||size<=0||size>2_000_000_000)return new{error};
            offeredRelease=new ReleaseAsset(latest,size,digest);
            return new{current,latest};
        }catch(Exception e){log("release page",e.GetType().Name);return new{error};}
    }

    static async Task<object> QueryPublicRelease()
    {
        if(!int.TryParse(buildRun(),out int current)||current<=0)return new{error="无法识别当前安装版本。"};
        try{
            using var timeout=new CancellationTokenSource(12000);
            using var request=new HttpRequestMessage(HttpMethod.Get,$"https://api.github.com/repos/{PublicRepo}/releases/latest");
            request.Headers.UserAgent.ParseAdd("BeyondCommander/67");
            request.Headers.CacheControl=new System.Net.Http.Headers.CacheControlHeaderValue{NoCache=true};
            using var response=await httpNet.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,timeout.Token);
            if((int)response.StatusCode is 403 or 429)return await CheckReleasePage(current,"GitHub 暂时限制访问，请稍后再试。");
            response.EnsureSuccessStatusCode();
            await response.Content.LoadIntoBufferAsync(1024*1024).WaitAsync(timeout.Token);
            var release=JsonNode.Parse(await response.Content.ReadAsStringAsync(timeout.Token));
            var latest=PublishedBuild(release);
            if(latest==0)return new{error="发布页暂时没有完整的正式安装包，请稍后再试。"};
            offeredRelease=latest>current?VerifiedAsset(release):null;
            if(latest>current&&offeredRelease==null)return new{error="新版安装包还没有可用的校验信息，请稍后再试。"};
            return new{current,latest};
        }catch(OperationCanceledException){return await CheckReleasePage(current,"检查更新超时，请稍后重试。");}
        catch(Exception e){log("release check",e.GetType().Name);return await CheckReleasePage(current,"无法连接 GitHub，请检查网络和系统代理后再点「检查更新」。");}
    }

    // JS 的 a.localeCompare(b, 'en', { numeric: true })：数字按大小比，其它按字母
    static int naturalCompare(string a, string b)
    {
        var ra = Regex.Matches(a ?? "", @"[0-9]+|[^0-9]+"); var rb = Regex.Matches(b ?? "", @"[0-9]+|[^0-9]+");
        for (int i = 0; i < Math.Min(ra.Count, rb.Count); i++)
        {
            string x = ra[i].Value, y = rb[i].Value; int c;
            if (char.IsAsciiDigit(x[0]) && char.IsAsciiDigit(y[0]))
            {
                x = x.TrimStart('0'); y = y.TrimStart('0');
                c = x.Length.CompareTo(y.Length);
                if (c == 0) c = string.CompareOrdinal(x, y);
            }
            else c = string.Compare(x, y, CultureInfo.InvariantCulture, CompareOptions.IgnoreCase);
            if (c != 0) return c;
        }
        return ra.Count.CompareTo(rb.Count);
    }

    static string pickFile(string title, string filterName, string ext)
    {
        using var dlg = new OpenFileDialog { Title = title, Filter = $"{filterName} (*.{ext})|*.{ext}", Multiselect = false, CheckFileExists = true };
        return dlg.ShowDialog(mainWin) == DialogResult.OK && !string.IsNullOrEmpty(dlg.FileName) ? dlg.FileName : null;
    }
    static string saveFile(string title, string defaultPath, string filterName, string ext)
    {
        using var dlg = new SaveFileDialog { Title = title, Filter = $"{filterName} (*.{ext})|*.{ext}", FileName = Path.GetFileName(defaultPath), InitialDirectory = string.IsNullOrEmpty(config?.downloadFolder) ? Path.GetDirectoryName(defaultPath) : DownloadFolder(), OverwritePrompt = true, AddExtension = true, DefaultExt = ext };
        return dlg.ShowDialog(mainWin) == DialogResult.OK && !string.IsNullOrEmpty(dlg.FileName) ? dlg.FileName : null;
    }

    // R67：设置里显示版本号
    static string versionLabel(string build)
    {
        var m = Regex.Match(build ?? "", "^commander-r(\\d+)([a-z]?)(?:-(.*))?$");
        if (!m.Success) return !string.IsNullOrEmpty(build) ? build : "未知";
        var fix = Regex.Match(m.Groups[3].Value, "(?:^|-)fix(\\d+)$");
        return "R" + m.Groups[1].Value + m.Groups[2].Value + (fix.Success ? "." + fix.Groups[1].Value : "");
    }
    static string osRelease() { var v = Environment.OSVersion.Version; return v.Major + "." + v.Minor + "." + v.Build; }
    static string webviewVersion() { try { return mainWin?.Env?.BrowserVersionString ?? Microsoft.Web.WebView2.Core.CoreWebView2Environment.GetAvailableBrowserVersionString(); } catch { return ""; } }

    static string DisplayReleaseVersion(int run) => run >= 600 ? $"v1.0.{run - 600}" : $"67.0.{run}";

    static object versionInfo()
    {
        string patch = ""; try { patch = J.Str(J.Get(JsonNode.Parse(File.ReadAllText(Path.Combine(PATCH_DIR, "manifest.json"), Encoding.UTF8)), "version")) ?? ""; } catch { }
        int bridge = bridgeVersionOf(Path.Combine(ROOT, "Signal-web", "signalwebapp-main.zip"));
        JsonObject lu = null; try { lu = Maint.lastUpdate(ROOT); } catch { }
        string from = J.S(lu, "from"), to = J.S(lu, "to");
        return new
        {
            build = BUILD, label = int.TryParse(buildRun(), out var run) ? DisplayReleaseVersion(run) : versionLabel(BUILD),
            patch, bridge = bridge != 0 ? "media." + bridge : "",
            lastUpdate = lu != null && J.Truthy(J.Get(lu, "at")) ? new { at = J.Clone(J.Get(lu, "at")), from, to, fromLabel = from != "" ? versionLabel(from) : "", toLabel = to != "" ? versionLabel(to) : "" } : null,
            electron = "C#/.NET " + Environment.Version, chromium = "WebView2 " + webviewVersion(), os = "Windows " + osRelease(),
        };
    }

    static JsonObject diagState()
    {
        var o = new JsonObject
        {
            ["at"] = Js.IsoNow(),
            ["versions"] = new JsonObject { ["electron"] = Environment.Version.ToString(), ["chrome"] = webviewVersion(), ["node"] = "", ["os"] = osRelease(), ["dpi"] = mainWin != null && !mainWin.IsDestroyed ? mainWin.ScaleFactor : 0 },
            ["theme"] = config.theme, ["engines"] = J.Node(engines),
        };
        try { o["hy"] = J.Node(hyState()); } catch { o["hy"] = null; }
        o["tabs"] = new JsonArray(tabs.Select(t => (JsonNode)new JsonObject
        {
            ["id"] = t.id, ["type"] = t.type, ["name"] = t.name, ["mode"] = t.mode, ["parked"] = t.parked, ["deferred"] = t.deferred, ["topH"] = t.topH.HasValue ? t.topH.Value : null,
            ["nativeBar"] = t.nativeBar, ["inL"] = t.inL, ["conn"] = (t.pipe ?? t.cdp) != null, ["themePages"] = (t.cdp ?? t.pipe)?.pages != null ? (t.cdp ?? t.pipe).pages.Count : null,
        }).ToArray());
        o["workspaces"] = config.adsWorkspaces.Count + " ADS / " + config.bitWorkspaces.Count + " 比特";
        o["activeId"] = activeId;
        try { var hub = crmHub(); o["crmSync"] = new JsonObject { ["contacts"] = (J.Get(hub, "contacts") as JsonObject)?.Count ?? 0, ["browsers"] = (J.Get(hub, "bases") as JsonObject)?.Count ?? 0, ["rev"] = J.Clone(J.Get(hub, "rev")) }; } catch { o["crmSync"] = null; }
        return o;
    }

    internal static bool ExpiredScratch(string name,DateTime modified,DateTime now) =>
        modified < now.AddDays(-2) && Regex.IsMatch(name,@"\A(?:upload-[0-9a-f]{32}\.(?:ico|png|jpg|jpeg|bmp)|\.beyond-[0-9a-f]{32}\.tmp)\z");
    static void PruneScratchFiles()
    {
        var now=DateTime.UtcNow;
        foreach(var dir in new[]{ROOT,PatchStore.Dir,Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"BeyondCommander","Appearance")}){
            try{
                var directory=new DirectoryInfo(dir);
                if(!directory.Exists||directory.Attributes.HasFlag(FileAttributes.ReparsePoint))continue;
                foreach(var f in directory.EnumerateFiles()){
                    try{
                        if(!ExpiredScratch(f.Name,f.LastWriteTimeUtc,now)||f.Attributes.HasFlag(FileAttributes.ReparsePoint))continue;
                        if(f.Name.StartsWith("upload-",StringComparison.Ordinal)&&directory.Name!="Appearance")continue;
                        using var file=new FileStream(f.FullName,FileMode.Open,FileAccess.Read,FileShare.None,1,FileOptions.DeleteOnClose);
                    }catch(IOException){}catch(UnauthorizedAccessException){}
                }
            }catch(IOException){}catch(UnauthorizedAccessException){}
        }
    }

    // 每天自动备份（启动时一次，之后每 6 小时看一次日期）
    static async void autoBackup()
    {
        try {
            if (quitting || !flushCrm()) return;
            if(!await PatchStore.FlushForBackup()||quitting)return;
            var backup = await Task.Run(() => {
                var result=Maint.dailyBackup(ROOT);
                Log.PruneOldLog();
                PruneScratchFiles();
                return result;
            });
            if (!backup.skipped) log("daily backup", backup.dir, backup.files);
        } catch (Exception e) { log("daily backup failed", e.Message); }
    }

    // ---- 资料与备份：指挥舱自己的设置（ADS 环境列表、备注、主题等）。不含 API Key 和本机路径（换电脑不适用）
    static readonly string[] BACKUP_KEYS = { "mutedBrowsers", "autoLaunch", "bgModes", "bgSaver", "pinnedTabs", "ordinaryChrome", "notes", "aliases", "icons", "groups", "groupOf", "sidebarOrder", "adsWorkspaces", "adsHidden", "bitWorkspaces", "restoreOnStart", "theme" };

    // UI thread. A successful restore hands the guard over to finishExit.
    static bool changingBackup;
    internal static bool BackupProtected => changingBackup || !string.IsNullOrEmpty(pendingRestore);
    static async Task<object> WithBackupGuard(Func<Task<object>> action)
    {
        if (quitting || BackupProtected) return new { ok = false, error = "正在处理备份，请稍候" };
        changingBackup = true;
        try { return await action(); }
        finally { changingBackup = false; }
    }

    static void relaunchSoon(bool restoring = false) => setTimeout(() => { relaunchAfterQuit = true; Js.Fire(shutdown(restoring)); }, 600);   // 关掉浏览器、重新打开指挥舱

    static CommanderPet desktopPet;

    static void registerIpcMaint()
    {
        h("updatePick", a =>
        {
            string file = pickFile("选择出海指挥舱更新包", "更新包", "zip");
            if (file == null) return new { cancelled = true };
            try
            {
                var plan = Maint.planUpdate(file, ROOT); pendingUpdate = plan;
                log("update plan", Path.GetFileName(plan.zipFile), plan.count, "files", plan.from, "->", plan.to);
                return new
                {
                    ok = true, zip = Path.GetFileName(plan.zipFile), count = plan.count, from = plan.from, to = plan.to, signal = plan.signal, kept = plan.skipped.Count,
                    older = plan.from != "" && plan.to != "" && naturalCompare(plan.to, plan.from) < 0,
                };
            }
            catch (Exception e) { log("update plan failed", e.Message); return new { ok = false, error = Friendly.Why(e) }; }
        });
        h("updateApply", a =>
        {
            var plan = pendingUpdate; pendingUpdate = null;
            if (plan == null) return new { ok = false, error = "请重新选择更新包" };
            try
            {
                var res = Maint.applyUpdate(plan, ROOT);
                try { Maint.pruneUpdates(ROOT); } catch { }
                File.WriteAllText(Path.Combine(ROOT, "backups", "last-update.json"), J.Stringify(new { at = Now, from = res.from, to = res.to, signal = res.signal, readme = res.readme, shown = false }), new UTF8Encoding(false));
                log("update applied", res.replaced, "replaced", res.added, "added", res.from, "->", res.to, res.dir);
                relaunchSoon();
                return new { ok = true, dir = res.dir, replaced = res.replaced, added = res.added, from = res.from, to = res.to, signal = res.signal, readme = res.readme };
            }
            catch (Exception e) { log("update failed", e.Message); return new { ok = false, error = Friendly.Why(e) }; }
        });
        h("versionInfo", a => versionInfo());
        h("releaseCheck", _ => CheckPublicRelease());
        h("releaseDownload", a => BeginRelease(a.Str(0)));
        h("releaseProgress", _ => ReleaseState());
        h("releaseInstall", a => ConfirmRelease(a.Str(0)));
        h("releaseCancel", _ => CancelRelease());
        h("releaseNotes", a => UpdateNotice(a.Str(0)));
        h("copyText", a =>
        {
            string text = Js.Slice(a.Str(0), 0, 4000);
            return clipboardSet(text);
        });
        h("updateLast", a =>
        {
            var u = Maint.lastUpdate(ROOT);
            return u == null ? null : new { at = J.Clone(J.Get(u, "at")), zip = J.Clone(J.Get(u, "zip")), from = J.Clone(J.Get(u, "from")), to = J.Clone(J.Get(u, "to")), count = J.Arr(u, "replaced").Count + J.Arr(u, "added").Count };
        });
        h("updateRollback", a =>
        {
            var u = Maint.lastUpdate(ROOT); if (u == null) return new { ok = false, error = "没有可以撤销的更新" };
            try { Maint.rollback(J.Str(J.Get(u, "dir")), ROOT); log("update rolled back", J.Str(J.Get(u, "zip")), J.Str(J.Get(u, "to")), "->", J.Str(J.Get(u, "from"))); relaunchSoon(); return new { ok = true, from = J.Str(J.Get(u, "to")), to = J.Str(J.Get(u, "from")) }; }
            catch (Exception e) { log("rollback failed", e.Message); return new { ok = false, error = Friendly.Why(e) }; }
        });
        // 更新后重启：提示一下装好了；网页桥也有新版本的，问要不要现在更新
        h("updateNotice", a =>
        {
            string f = Path.Combine(ROOT, "backups", "last-update.json");
            try
            {
                var n = JsonNode.Parse(File.ReadAllText(f, Encoding.UTF8)) as JsonObject;
                if (n == null || J.Truthy(n["shown"]) || Now - J.Num(n["at"]) > 30 * 60000 || !double.IsFinite(J.Num(n["at"]))) return null;
                n["shown"] = true; File.WriteAllText(f, n.ToJsonString(J.Opts), new UTF8Encoding(false)); return n;
            }
            catch { return null; }
        });
        h("signalUpdateRun", a =>
        {
            string bat = Path.Combine(ROOT, "Signal-web", "更新并检查.bat");
            if (!File.Exists(bat)) return new { ok = false, error = "找不到 Signal 更新脚本。" };
            string error = openPath(bat);
            return error != "" ? new { ok = false, error } : (object)new { ok = true };
        });
        h("diagExport", _ => ExportDiagnostic());
        async Task<object> ExportDiagnostic()
        {
            var d = DateTime.Now;
            string file = saveFile("导出诊断包", Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), $"出海指挥舱-诊断-{d:yyyyMMdd-HHmm}.zip"), "诊断包", "zip");
            if (file == null) return new { cancelled = true };
            Log.FlushSync();
            JsonObject extra;
            try
            {
                extra = new JsonObject
                {
                    ["state"] = diagState(), ["health"] = J.Node(Health.Mon.ExportSafe()), ["gpuResets"] = J.Node(gpuReset.list.ToList()), ["gpuChecked"] = gpuReset.at,
                    ["versions"] = new JsonObject { ["bridge"] = bridgeVersionOf(Path.Combine(ROOT, "Signal-web", "signalwebapp-main.zip")), ["panel"] = panelBuildOf(Path.Combine(ROOT, "Signal-web", "SignalPanel.ps1")), ["shell"] = buildRun() != "" ? BUILD + "+" + buildRun() : BUILD },
                };
            }
            catch (Exception e) { extra = new JsonObject { ["state"] = new JsonObject { ["error"] = e.Message } }; }
            await Task.Run(() => DurableFile.Write(file, Maint.diagnosticZip(ROOT, extra)));
            log("diagnostic exported", file);
            return new { ok = true, file };
        }
        h("backupNow", _ => SaveManualBackup());
        async Task<object> SaveManualBackup()
        {
            if (!flushCrm(true)) return new { ok = false, error = "客户跟进仍未写入磁盘，未创建备份。" };
            saveConfig();
            if (!await PatchStore.FlushForBackup().ConfigureAwait(true)) return new { ok = false, error = "翻译资料仍未写入磁盘，请稍后重试备份。" };
            var r = await Task.Run(() => Maint.dailyBackup(ROOT, manual: true));
            log("manual backup", r.dir); return new { ok = true, name = Path.GetFileName(r.dir) };
        }
        h("backupList", a => Maint.listBackups(ROOT).Select(b => new { name = b.name, files = b.files, at = b.at }).ToList());
        h("backupRestore", a => WithBackupGuard(() => RestoreWhenSaved(a)));
        async Task<object> RestoreWhenSaved(A a)
        {
            // 设置还在内存里、退出过程中还会写：等指挥舱收完、最后一刻再把备份放回去，然后重新打开
            string name = a.Str(0);
            if (!Maint.listBackups(ROOT).Any(b => b.name == name && b.files.Count > 0)) return new { ok = false, error = "没找到可恢复的备份文件" };
            if (!await PatchStore.FlushForBackup().ConfigureAwait(true)) return new { ok = false, error = "翻译资料尚未写入磁盘，未开始恢复。请稍后重试。" };
            if (quitting) return new { ok = false, error = "正在退出，未开始恢复。" };
            pendingRestore = name;
            try { relaunchSoon(restoring:true); }
            catch { pendingRestore = ""; throw; }
            return new { ok = true };
        }
        h("backupOpen", a => { string d = Path.Combine(ROOT, "backups", "daily"); Directory.CreateDirectory(d); openPath(d); return true; });
        h("signalWallpaper", a => SetSignalWallpaper(a));
        h("petModels",a=>PetPortrait.ListModels(a.Str(0)));
        h("generatePetPortrait", a => PetPortrait.Generate(a.Str(0),a.Str(1),PetPortrait.Style(a.Str(2)),selectedModel:a.Str(3)));
        h("generatePetAction", a => PetPortrait.GenerateAction(a.Str(0),a.Str(1),a.Str(2),a.Str(3)));
        h("openPetGallery", a => {
            using var process = System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("https://pets.ydb-qdrant.tech/") { UseShellExecute = true });
            return process != null;
        });
        h("petNoticeAt",a=>{
            if (!away() && !overlay && appLock?.Locked!=true && unreadTotal>0)desktopPet?.NoticeAt(a.Int(0),a.Int(1));
            return true;
        });
        h("configurePet", a => {
            if (lightStartup || !a.IsTrue(0)) { desktopPet?.Dispose(); desktopPet = null; return true; }
            desktopPet ??= new CommanderPet(mainWin, Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "BeyondCommander", "pet-state.json"), () => unreadTotal, () => select(tabs.FirstOrDefault(t => t.unread > 0)?.id, true, sendSelection), () => activeTab()?.hwnd ?? 0,
                (items, at) => showMenuAt(items, at.X, at.Y, themeValue()));
            desktopPet.CloseRequested=()=>mainWin.Send("petOff",true);
            desktopPet.Performance=comfortMode;
            desktopPet.SuspendPet(appLock?.Locked == true);
            // 第 7 个参数：桌宠包里的自定义动作和右键菜单（JSON；null 表示不变）
            desktopPet.Configure(a.Str(1), a.Int(2), a.IsTrue(3), a.S(4), a.IsTrue(5), a.S(6), a.S(7));
            return true;
        });
        async Task<object> syncName(A a)
        {
            var name = a.Str(0).Trim();
            if (name.Length is 0 or > 40 || name.Any(char.IsControl)) return false;
            mainWin.SetDisplayName(name);
            workspaceTray.RefreshAppearance();
            await shortcutNameLock.WaitAsync();
            try
            {
                if (name != mainWin.DisplayName) return true;
                string marker = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "BeyondCommander", "Appearance", "shortcut-name.txt");
                if (File.Exists(marker) && File.ReadAllText(marker) == name) return true;
                try
                {
                    await DesktopShortcut.ApplyAppearance(Path.Combine(ROOT,"出海指挥舱.exe"),Path.GetDirectoryName(marker),name);
                    return true;
                }
                catch (Exception e) { log("shortcut rename", e.Message); return false; }
            }
            finally { shortcutNameLock.Release(); }
        }
        h("syncCommanderName", a => syncName(a));
        static async Task RefreshAfterPicker(System.Diagnostics.Process process)
        {
            using(process){
                await process.WaitForExitAsync();
                if(mainWin is { IsDestroyed:false })mainWin.RefreshWindowIcon();
            }
        }
        h("openShortcutAppearance", a =>
        {
            var script = Path.Combine(ROOT, "Signal-web", "ShortcutAppearance.ps1");
            if (!File.Exists(script)) return false;
            // 不建控制台窗口就看不到黑框，不需要再加「-WindowStyle Hidden」
            var start = new System.Diagnostics.ProcessStartInfo(PS_EXE) { UseShellExecute = false, CreateNoWindow = true };
            foreach (string arg in psFileArgs(script, new[] { "-NoProfile", "-STA" }))
                start.ArgumentList.Add(arg);
            var process = System.Diagnostics.Process.Start(start);
            if(process==null)return false;
            Js.Fire(RefreshAfterPicker(process));
            return true;
        });
        // 设置面板里换桌面快捷方式 / 任务栏图标：{op:"get"} 取当前图标预览；{op:"set", data, name} 用面板里选的图片；{op:"reset"} 恢复默认
        h("shortcutIcon", a => shortcutIcon(a));
        static async Task<object> shortcutIcon(A a)
        {
            string op = J.S(a[0], "op"), dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "BeyondCommander", "Appearance");
            if (op == "get")
            {
                string marker = Path.Combine(dir, "window-icon.txt"), leaf = File.Exists(marker) ? File.ReadAllText(marker).Trim() : "";
                string file = leaf is "" or "default" || leaf.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ? "" : Path.Combine(dir, leaf);
                return file != "" && File.Exists(file) && new FileInfo(file).Length < 2_000_000 ? new { icon = "data:image/x-icon;base64," + Convert.ToBase64String(File.ReadAllBytes(file)) } : new { icon = (string)null };
            }
            byte[] bytes = null;
            bool ico = false;
            if (op == "set")
            {
                string data = J.S(a[0], "data"), ext = Path.GetExtension(J.S(a[0], "name")).ToLowerInvariant();
                if (ext is not (".ico" or ".png" or ".jpg" or ".jpeg" or ".bmp")) throw new Exception("请选 ICO、PNG、JPG 或 BMP 图片。");
                ico = ext == ".ico";
                int comma = data.IndexOf(',');
                try { bytes = Convert.FromBase64String(comma >= 0 ? data[(comma + 1)..] : data); }
                catch { throw new Exception("图片读不出来，请换一张。"); }
                if (bytes.Length is 0 or > 8_000_000) throw new Exception("图片太大了（最大 8 MB）。");
            }
            else if (op != "reset") throw new Exception("图标操作无效。");
            await shortcutNameLock.WaitAsync();
            try
            {
                await DesktopShortcut.ApplyAppearance(Path.Combine(ROOT,"出海指挥舱.exe"),dir,null,bytes,ico);
                if(mainWin is { IsDestroyed:false })mainWin.RefreshWindowIcon();
                return await shortcutIcon(new A(new JsonArray(new JsonObject { ["op"] = "get" })));
            }
            finally { shortcutNameLock.Release(); }
        }
        h("exportThemeDiagnostic", a =>
        {
            string file = saveFile("导出主题诊断", Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "Beyond-theme-diagnostic.json"), "主题诊断", "json");
            if (file == null) return new { ok = false, cancelled = true };
            File.WriteAllText(file, J.Stringify(themeDiagnostic(), true), new UTF8Encoding(false));
            return new { ok = true };
        });
        // 右键菜单：系统菜单（显示在嵌入的浏览器上面）。返回点了哪一项（没点就是 null）
        h("ctxMenu", a =>
        {
            var tcs = new TaskCompletionSource<object>(TaskCreationOptions.RunContinuationsAsynchronously);
            bool done = false; void finish(object v) { if (!done) { done = true; tcs.TrySetResult(v); } }
            ToolStripItem[] build(JsonNode list) => J.Items(list).Take(40).Select(it =>
            {
                if (J.Truthy(J.Get(it, "sep"))) return (ToolStripItem)new ToolStripSeparator();
                if (J.Get(it, "sub") is JsonArray sub) { var m = new ToolStripMenuItem(J.S(it, "label")) { Enabled = !J.IsFalse(J.Get(it, "enabled")) }; m.DropDownItems.AddRange(build(sub)); return m; }
                var mi = new ToolStripMenuItem(J.S(it, "label")) { Enabled = !J.IsFalse(J.Get(it, "enabled")), Checked = J.Truthy(J.Get(it, "checked")) };
                string id = J.Str(J.Get(it, "id")) ?? "undefined";
                mi.Click += (_, _) => finish(id);
                return mi;
            }).ToArray();
            var tpl = build(a[0]);
            if (tpl.Length == 0 || mainWin == null || mainWin.IsDestroyed) { finish(null); return tcs.Task; }
            var menu = new ContextMenuStrip();
            menu.Items.AddRange(tpl);
            menu.Closed += (_, _) => setTimeout(() => { finish(null); try { menu.Dispose(); } catch { } }, 0);
            menu.Show(Cursor.Position);
            return tcs.Task;
        });
        h("exportConfig", a =>
        {
            var d = DateTime.Now;
            string file = saveFile("导出指挥舱设置", Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), $"出海指挥舱-设置备份-{d:yyyyMMdd}.json"), "指挥舱设置备份", "json");
            if (file == null) return null;
            var all = config.ToJson(); var picked = new JsonObject();
            foreach (var k in BACKUP_KEYS) if (all.TryGetPropertyValue(k, out var v) && v != null) picked[k] = v.DeepClone();
            var data = new JsonObject { ["app"] = "出海指挥舱", ["kind"] = "settings-backup", ["version"] = 1, ["exportedAt"] = Js.IsoNow(), ["config"] = picked };
            File.WriteAllText(file, data.ToJsonString(J.Pretty), new UTF8Encoding(false));
            toast($"已导出：{Path.GetFileName(file)}（ADS 环境 {config.adsWorkspaces.Count} 个，备注 {config.notes.Count} 条）", "ok");
            return null;
        });
        h("importConfig", a => {
            if (quitting || BackupProtected) return new { ok = false, error = "正在处理备份，请稍候" };
            string file = pickFile("导入指挥舱设置", "指挥舱设置备份", "json");
            if (file == null) return null;
            return WithBackupGuard(() => {
                importConfig(file);
                return Task.FromResult<object>(null);
            });
        });
        // 翻译器的“资料与备份”页：翻译设置、话术、客户资料存在每个浏览器自己的扩展里，所以在当前窗口里打开那一页
        h("openDataPage", a => OpenDataPage());
        async Task<object> OpenDataPage()
        {
            var t = activeTab() ?? tabs.FirstOrDefault(x => x.type is "chrome" or "ads" or "bit");
            if (t == null || !(t.type is "chrome" or "ads" or "bit")) { toast("先打开一个 Chrome 分身、ADS 或比特环境：资料存在每个窗口自己里面，在哪个窗口打开就是哪个窗口的资料。", "warn"); return null; }
            if (activeId != t.id) select(t.id, true);
            if (t.ordinary)
            {
                // 兼容模式（普通 Chrome）没有指挥舱提供的内置页面：打开手动装的翻译补丁里的同一页
                openOrdinaryPage(t, "chrome-extension://" + EXT_ID + "/beyond-shell-v2/data.html");
                toast("已在这个分身里打开“资料与备份”页。如果 Chrome 提示找不到页面，请先在左侧右键这个分身，选“手动装翻译补丁”。"); return null;
            }
            if (t.type == "chrome" && t.pipe != null) await t.pipe.Send("Target.createTarget", new { url = DATA_URL }, 8000);
            else if ((t.type is "ads" or "bit") && t.port != 0)
            {
                var res = await fetch($"http://127.0.0.1:{t.port}/json/new?{DATA_URL}", "PUT", 4000);
                if (!res.ok) throw new Exception("没能在这个环境里打开资料页。");
            }
            else throw new Exception("这个窗口打不开资料页（不是指挥舱启动的）。");
            toast($"已在「{t.name}」里打开“资料与备份”页。", "ok");
            return null;
        }
        h("setEmbedMode", a => { config.embedMode = a.Str(0) == "child" ? "child" : "dock"; saveConfig(); push(); toast(config.embedMode == "child" ? "已切到兼容模式，之后打开的窗口生效。" : "已切回默认的停靠模式，之后打开的窗口生效。", "ok"); return null; });
        h("win", a =>
        {
            string action = a.Str(0);
            if (action == "tray") return workspaceTray.Hide();
            if (action == "min") { log("host minimize from window control"); mainWin.Minimize(); }
            else if (action == "max") { if (mainWin.IsMaximized) mainWin.Unmaximize(); else mainWin.Maximize(); }
            return null;
        });
        h("quit", a => shutdown());
    }

    static void importConfig(string file)
    {
        JsonNode data;
        try { if (new FileInfo(file).Length > 10 * 1024 * 1024) throw new Exception("备份文件过大"); data = JsonNode.Parse(File.ReadAllText(file, Encoding.UTF8)); }
        catch { throw new Exception("这个文件打不开，或者不是指挥舱的设置备份。"); }
        if (data == null || J.Str(J.Get(data, "kind")) != "settings-backup" || !(J.Get(data, "config") is JsonObject || J.Get(data, "config") is JsonArray)) throw new Exception("这个文件不是指挥舱的设置备份。");
        var c = J.Get(data, "config");
        if (c is JsonArray) throw new Exception("备份配置格式无效。");
        if (J.Get(c, "aliases") is JsonObject al)
            foreach (var (k, v) in al) if (isWsKey(k) && J.IsStr(v)) config.aliases[k] = Js.Slice(J.Str(v).Trim(), 0, 60);
        // 合并，不覆盖：已有的保留，备份里多出来的加进来；同一条备注以备份为准
        int addedAds = 0, notes = 0;
        if (J.Get(c, "notes") is JsonObject nt)
            foreach (var (k, v) in nt) if (isWsKey(k) && J.IsStr(v) && J.Str(v) != "") { config.notes[k] = Js.Slice(J.Str(v), 0, 80); notes++; }
        if (J.Get(c, "adsWorkspaces") is JsonArray aw)
            foreach (var x in aw)
            {
                if (x == null || !J.Truthy(J.Get(x, "userId"))) continue;
                string uid = J.Str(J.Get(x, "userId"));
                if (config.adsWorkspaces.Any(w => w.userId == uid)) continue;
                config.adsWorkspaces.Add(new AdsWs { userId = uid, name = J.S(x, "name"), serial = J.Str(J.Get(x, "serial")) ?? "" }); addedAds++;
            }
        if (J.Get(c, "bitWorkspaces") is JsonArray bw)
            foreach (var x in bw)
            {
                if (x == null || !J.Truthy(J.Get(x, "id"))) continue;
                string id = J.Str(J.Get(x, "id"));
                if (config.bitWorkspaces.Any(w => w.id == id)) continue;
                config.bitWorkspaces.Add(new BitWs { id = id, name = J.S(x, "name"), seq = J.Str(J.Get(x, "seq")) ?? "", remark = J.S(x, "remark") });
            }
        if (J.Get(c, "adsHidden") is JsonArray ah)
            config.adsHidden = config.adsHidden.Concat(ah.Select(x => J.Str(x) ?? "null")).Distinct().Where(id => !config.adsWorkspaces.Any(w => w.userId == id)).ToList();
        if (J.Get(c, "icons") is JsonObject ic)
            foreach (var (k, v) in ic)
            {
                if (!isWsKey(k) || v is not JsonObject) continue;
                string bg = J.S(v, "bg"), img = J.Str(J.Get(v, "img"));
                config.icons[k] = new WsIcon
                {
                    bg = Regex.IsMatch(bg, "^#[0-9a-f]{6}$", RegexOptions.IgnoreCase) ? bg : "",
                    text = Js.Chars(J.S(v, "text"), 2),
                    img = J.IsStr(J.Get(v, "img")) && img.Length < 120000 && Regex.IsMatch(img, "^data:image/png;base64,[A-Za-z0-9+/=]+$") ? img : "",
                };
            }
        if (J.Get(c, "groups") is JsonArray gs)
            foreach (var g in gs)
            {
                if (g == null || !J.Truthy(J.Get(g, "id"))) continue;
                string id = J.Str(J.Get(g, "id"));
                if (config.groups.Any(x => x.id == id)) continue;
                string nm = groupName(J.S(g, "name"));
                config.groups.Add(new Group { id = id, name = nm != "" ? nm : "未命名分组" });
            }
        if (J.Get(c, "groupOf") is JsonObject go)
            foreach (var (k, v) in go) { string gid = J.Str(v) ?? "null"; if (isWsKey(k) && config.groups.Any(g => g.id == gid)) config.groupOf[k] = gid; }
        if (J.Get(c, "mutedBrowsers") is JsonArray mb) config.mutedBrowsers = Config.CleanMuted(mb);
        if (J.Get(c, "pinnedTabs") is JsonObject pt) foreach (var (k, v) in PinnedTabs.CleanGroups(pt)) config.pinnedTabs[k] = v;
        if (J.Get(c, "sidebarOrder") is JsonObject so) foreach (var (k, v) in SidebarOrder.Clean(so, config.groups)) config.sidebarOrder[k] = v;
        if (J.Get(c, "ordinaryChrome") is JsonArray oc)
        {
            var known = new HashSet<string>(listProfiles().Select(n => "chrome:" + n.ToLowerInvariant()));
            config.ordinaryChrome = oc.Select(J.Str).Where(k => k != null && known.Contains(k)).Distinct().ToList();
        }
        if (J.Get(c, "autoLaunch") is JsonObject alc)
            foreach (var (k, v) in alc) if (J.IsTrue(v) && isWsKey(k)) config.autoLaunch[k] = true;
        var ros = J.Get(c, "restoreOnStart"); if (J.IsTrue(ros) || J.IsFalse(ros)) config.restoreOnStart = J.IsTrue(ros);
        string th = J.Str(J.Get(c, "theme"));
        if (th is "dark" or "light") { config.theme = th; RefreshNotificationCards(); try { mainWin.BackColor = th == "dark" ? Color.FromArgb(2, 5, 13) : Color.FromArgb(232, 238, 247); } catch { } }
        saveConfig(); syncAdsWorkspaces(); updateUnreadIndicator(Now, true); push();
        toast($"已导入：新加 ADS 环境 {addedAds} 个，备注 {notes} 条。", "ok");
    }
}
