using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace BeyondShell;

// main.js 第 4650~5180 行：主题跟浏览器一起变
// 网页：让每个网页以为系统是浅色 / 深色（prefers-color-scheme）。浏览器自己的边框、标签栏：用设置页改“外观 → 模式”。
internal static partial class Core
{
    [System.Runtime.InteropServices.DllImport("shell32.dll", ExactSpelling=true, PreserveSig=false)]
    static extern void SHGetKnownFolderPath(in Guid id, uint flags, nint token,
        [System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.LPWStr)] out string path);

    static string WindowsDownloads()
    {
        // FOLDERID_Downloads follows the user's Location setting, including redirected folders.
        SHGetKnownFolderPath(new Guid("374DE290-123F-4565-9164-39C4925E467B"), 0x4000, 0, out var folder);
        if (!Path.IsPathFullyQualified(folder)) throw new IOException("Downloads unavailable");
        return folder;
    }

    internal static string DownloadFolder()
    {
        var path=config?.downloadFolder;
        if(!string.IsNullOrEmpty(path) && Path.IsPathFullyQualified(path) && Directory.Exists(path))return path;
        return WindowsDownloads();
    }

    // The Chromium "allow" mode silently overwrites downloads from other windows.
    // Stage under a browser-generated GUID, then claim the final name without replacing anything.
    static string FinishDownload(string folder,string id,string name)
    {
        if(!Guid.TryParseExact(id,"D",out _)||!Path.IsPathFullyQualified(folder))throw new InvalidDataException();
        string path=Path.Combine(folder,id);
        if(string.IsNullOrWhiteSpace(name)||name!=Path.GetFileName(name)||name.IndexOfAny(Path.GetInvalidFileNameChars())>=0||
           name.EndsWith(' ')||name.EndsWith('.')||Regex.IsMatch(name,@"^(con|prn|aux|nul|com[1-9]|lpt[1-9])\s*(\.|$)",RegexOptions.IgnoreCase))
            throw new InvalidDataException();
        string stem=Path.GetFileNameWithoutExtension(name),ext=Path.GetExtension(name);
        for(int i=0;i<10000;i++){
            string dest=Path.Combine(folder,i==0?name:$"{stem} ({i}){ext}");
            try{File.Move(path,dest,false);return dest;}
            catch(IOException) when(File.Exists(dest)||Directory.Exists(dest)){}
        }
        throw new IOException();
    }

    internal static System.Diagnostics.ProcessStartInfo DownloadLocation(string path)
    {
        if(!Path.IsPathFullyQualified(path)||!File.Exists(path))throw new FileNotFoundException();
        return new System.Diagnostics.ProcessStartInfo(
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"explorer.exe"))
        {
            UseShellExecute=false,
            Arguments="/select,\""+Path.GetFullPath(path)+"\""
        };
    }

    static Cdp downloadMenu;
    static JsTimer downloadRefresh;
    static bool CanShowDownloads(Cdp conn) => conn != null && !conn.Closed && !quitting && !overlay &&
        appLock?.Locked != true && !away() && navConn(activeTab()) == conn;

    // 目录和最终路径只留在宿主。菜单只能选中这条连接实际完成的文件。
    static JsonNode DownloadRows(Cdp conn) => J.Node(conn.recentDownloads.Select(item => new {
        id=item.Id, name=item.Path==null ? item.Name : Path.GetFileName(item.Path),
        state=item.State, received=item.Received, total=item.Total
    }).ToArray());

    static void PostDownloads(Cdp conn, bool update)
    {
        menuWin.Post(J.Node(new { k="menu", request=menuRequest,
            v=new { downloads=DownloadRows(conn), theme=themeValue(), update, available=conn.downloadFolder!=null } }).AsObject());
    }

    static void DownloadChanged(Cdp conn)
    {
        // 只更新正在看的菜单，避免每个数据块触发一次网页或顶栏重绘。
        if(downloadMenu!=conn || downloadRefresh!=null || menuWin?.Loading!=false)return;
        downloadRefresh=setTimeout(()=>{
            downloadRefresh=null;
            if(downloadMenu!=conn)return;
            if(!CanShowDownloads(conn)) { finishMenu(null); return; }
            PostDownloads(conn,true);
        },150);
    }

    static async Task<bool> ShowDownloads(Tab tab,JsonNode arg)
    {
        var conn=navConn(tab);
        if(!CanShowDownloads(conn))return false;
        if(downloadMenu==conn){finishMenu(null);return true;}
        var p=new W.POINT();
        W.ClientToScreen(mainWin.Handle,ref p);
        double scale=mainWin.ScaleFactor*mainWin.ZoomFactor;
        var choice=await showMenuAt(null,R(p.x+J.N0(arg,"x")*scale),R(p.y+J.N0(arg,"y")*scale),themeValue(),conn);
        if(!CanShowDownloads(conn) || activeTab()!=tab)return false;
        if(choice is JsonObject){toast("下载列表暂时无法显示，请稍后再试。","warn");return false;}
        if(choice is not string id || string.IsNullOrEmpty(id))return true;
        var item=conn.recentDownloads.FirstOrDefault(v=>v.Id==id && v.State=="completed");
        if(item?.Path==null)return false;
        try {
            var target=await Task.Run(()=>DownloadLocation(item.Path));
            if(!CanShowDownloads(conn) || activeTab()!=tab)return false;
            await Task.Run(()=>System.Diagnostics.Process.Start(target)?.Dispose());
            return true;
        } catch {
            if(CanShowDownloads(conn))toast("找不到下载的文件，可能已移动或删除。","warn");
            return false;
        }
    }

    static async Task DownloadEvent(Cdp cdp,string method,JsonNode data)
    {
        string id=J.S(data,"guid");
        if(!Guid.TryParseExact(id,"D",out _))return;
        if(method=="Browser.downloadWillBegin"){
            if(cdp.downloadFolder==null || cdp.recentDownloads.Any(v=>v.Id==id))return;
            var row=new Cdp.Download(id,cdp.downloadFolder,J.S(data,"suggestedFilename"));
            cdp.downloads.Add(id,row);
            cdp.recentDownloads.Insert(0,row);
            DownloadChanged(cdp);
            return;
        }
        if(method!="Browser.downloadProgress" || !cdp.downloads.TryGetValue(id,out var item))return;
        string state=J.S(data,"state");
        item.Received=Math.Max(0,J.N0(data,"receivedBytes"));
        item.Total=Math.Max(0,J.N0(data,"totalBytes"));
        if(state=="inProgress"){ DownloadChanged(cdp);return; }
        cdp.downloads.Remove(id);
        try{
            if(state!="completed"){item.State="canceled";return;}
            item.State="saving";
            var reported=J.S(data,"filePath");
            if(!string.IsNullOrEmpty(reported)&&!string.Equals(Path.GetFullPath(reported),Path.Combine(item.Folder,id),StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException();
            item.Path=await Task.Run(()=>FinishDownload(item.Folder,id,item.Name));
            item.State="completed";
        }catch{
            item.State="failed";
            if(!quitting)toast("下载已结束，未能恢复文件名。请在下载目录中查找 "+id,"warn");
        }finally{
            int finished=0;
            cdp.recentDownloads.RemoveAll(v=>v.State is not ("inProgress" or "saving") && ++finished>30);
            cdp.newDownload=true;
            DownloadChanged(cdp);
        }
    }

    static async Task<bool> RouteDownloads(Cdp cdp,string folder)
    {
        try {
            await cdp.Send("Browser.setDownloadBehavior", new { behavior="allowAndName", downloadPath=folder, eventsEnabled=true }, 5000);
            cdp.downloadFolder=folder;
            return true;
        } catch { log("shared downloads unavailable"); return false; }
    }

    static async Task<object> ChangeDownloadFolder(bool reset)
    {
        string path="";
        if(!reset){
            using var dlg=new FolderBrowserDialog {Description="选择下载和导出的默认文件夹",UseDescriptionForTitle=true,
                SelectedPath=DownloadFolder(),ShowNewFolderButton=true};
            if(dlg.ShowDialog(mainWin)!=DialogResult.OK)return null;
            path=dlg.SelectedPath;
        }
        var folder=reset?WindowsDownloads():path;
        if(!Path.IsPathFullyQualified(folder)||!Directory.Exists(folder))throw new IOException("文件夹不可用，请重新选择。");
        try {
            using var probe=new FileStream(Path.Combine(folder,Guid.NewGuid().ToString("N")+".tmp"),
                FileMode.CreateNew,FileAccess.Write,FileShare.None,1,FileOptions.DeleteOnClose);
        } catch { throw new IOException("无法写入此文件夹，请选择可写的位置。"); }
        string previous=config.downloadFolder;
        config.downloadFolder=path;
        try{saveConfig();}catch{config.downloadFolder=previous;throw;}
        bool partial=false;
        try{mainWin.Web.CoreWebView2.Profile.DefaultDownloadFolderPath=folder;}catch{partial=true;}
        push();
        var connected=tabs.Select(navConn).Concat(pending.Select(p=>p.pipe??p.cdp))
            .Where(c=>c!=null&&!c.Closed).Distinct().ToArray();
        var results=await Task.WhenAll(connected.Select(c=>RouteDownloads(c,folder)));
        return new {path,partial=partial||results.Contains(false)};
    }

    static string themeValue() => config.theme == "dark" ? "dark" : "light";

    // 仅在受管分身启动前设置，普通模式沿用浏览器偏好。
    static bool writeChromeScheme(string dir)
    {
        string f = Path.Combine(dir, lastProfileDir(dir), "Preferences");
        try
        {
            int v = themeValue() == "dark" ? 2 : 1;
            Directory.CreateDirectory(Path.GetDirectoryName(f));
            var j = exists(f)?JsonNode.Parse(File.ReadAllText(f, Encoding.UTF8)) as JsonObject ?? throw new Exception("Preferences 格式不对"):new JsonObject();
            var before=j.ToJsonString(J.Opts);
            // Suppress new requests without erasing any existing site exceptions.
            if(j["profile"] is not JsonObject profile) j["profile"]=profile=new JsonObject();
            if(profile["default_content_setting_values"] is not JsonObject defaults)
                profile["default_content_setting_values"]=defaults=new JsonObject();
            if(J.N0(defaults,"notifications")!=1) defaults["notifications"]=2;
            j["translate_enabled"]=false;
            // 浏览器只知道暂存名。改名后由指挥舱的下载按钮定位最终文件，保留安全提示。
            if(j["download_bubble"] is not JsonObject bubble) j["download_bubble"]=bubble=new JsonObject();
            bubble["partial_view_enabled"]=false;
            if (j["browser"] is not JsonObject browser) j["browser"] = browser = new JsonObject();
            if (browser["theme"] is not JsonObject theme) browser["theme"] = theme = new JsonObject();
            theme["color_scheme2"] = v; theme["color_scheme"] = v;
            // 谷歌的偏好文件：先完整写好、落盘再替换（直接覆盖写到一半断电，分身的设置会被谷歌整个重置）
            var next=j.ToJsonString(J.Opts);
            if(before!=next) DurableFile.WriteText(f, next);
            return true;
        }
        catch (Exception e) { log("chrome scheme", e.Message); return false; }
    }

    // 已运行的受管内核只复用现有设置页，不额外打开标签或改写正在使用的偏好文件。
    const string QuietDownloadBubble = """
        async function quietDownloadBubble() {
          if(location.protocol!=='chrome:' || location.hostname!=='settings')return false;
          const api=window.chrome?.settingsPrivate, key='download_bubble.partial_view_enabled';
          if(!api?.getPref || !api?.setPref)return false;
          return new Promise(resolve=>{
            let done=false;
            const finish=ok=>{done=true;clearTimeout(timer);resolve(ok)};
            const timer=setTimeout(()=>finish(false),500);
            try {
              api.getPref(key,pref=>{
                if(done || chrome.runtime?.lastError || typeof pref?.value!=='boolean')return finish(false);
                if(!pref.value)return finish(true);
                if(pref.enforcement==='ENFORCED' || pref.userControlDisabled)return finish(false);
                try { api.setPref(key,false,'',ok=>finish(!chrome.runtime?.lastError && ok===true)); }
                catch { finish(false); }
              });
            } catch { finish(false); }
          });
        }
        """;

    const string SCHEME_JS = "matchMedia('(prefers-color-scheme: dark)').matches";
    static async Task assertScheme(Cdp cdp, string sid)
    {
        JsonNode r = null; try { r = await cdp.Send("Runtime.evaluate", new { expression = SCHEME_JS, returnByValue = true }, 3000, sid); } catch { }
        var v = J.At(r, "result", "value");
        if ((J.IsTrue(v) || J.IsFalse(v)) && J.IsTrue(v) != (themeValue() == "dark")) { Js.Fire(emulate(cdp, sid)); if (!cdp.schemeFixLogged) { cdp.schemeFixLogged = true; log("scheme re-asserted", themeValue()); } }
    }
    static Task emulate(Cdp cdp, string sessionId) => Js.Catch(cdp.Send("Emulation.setEmulatedMedia", new { features = new[] { new { name = "prefers-color-scheme", value = themeValue() } } }, 5000, sessionId));

    // R66：网页的渲染进程崩溃了：只记录并通知，避免未经确认刷新页面
    static readonly Dictionary<string, List<long>> crashReloads = new();
    static readonly List<string> crashOrder = new();
    static void pageCrashed(Cdp cdp, string sid, string label)
    {
        string target = cdp.pageTarget.TryGetValue(sid, out var tg) ? tg : sid; long now = Now;
        var recent = (crashReloads.TryGetValue(target, out var l) ? l : new List<long>()).Where(at => now - at < 600000).ToList();
        if (recent.Count >= 3) { log("page crashed", label, "gave up"); return; }
        if (!crashReloads.ContainsKey(target)) crashOrder.Add(target);
        crashReloads[target] = recent.Append(now).ToList();
        if (crashReloads.Count > 200) { crashReloads.Remove(crashOrder[0]); crashOrder.RemoveAt(0); }
        log("page crashed",label,"manual recovery required");
        if(recent.Count==0)toast("浏览器页面已崩溃，请确认当前页面后手动刷新。","warn");
    }

    static async Task logKernel(Cdp c, string type)
    {
        var v = await c.Send("Browser.getVersion", new { }, 3000);
        log("patch status kernel", type, J.Str(J.Get(v, "product")) ?? "?");
    }

    // 跟着一个浏览器的所有网页：现有的和以后新开的
    static async Task followTheme(Cdp cdp, string label, bool schemeReady = false)
    {
        if (cdp == null || cdp.themeFollowing) return;
        cdp.themeFollowing = true; cdp.pages = new HashSet<string>(); cdp.pageTarget = new Dictionary<string, string>();
        cdp.On(m =>
        {
            string method = J.Str(J.Get(m, "method"));
            var p = J.Get(m, "params");
            if(method is "Browser.downloadWillBegin" or "Browser.downloadProgress"){Js.Fire(DownloadEvent(cdp,method,p));return;}
            // 调试会话断开后网页仍可能重连，只有目标销毁才能丢弃修复冷却和连续缺失计数。
            if (method == "Target.targetDestroyed" && J.S(p,"targetId") is { Length: > 0 } closedTarget)
            {
                injectRepairs.Remove(closedTarget);
                guardMisses.Remove(closedTarget);
            }
            if (((method is "Target.targetInfoChanged" or "Target.targetCreated") && J.S(J.Get(p, "targetInfo"), "type") == "page") ||
                method == "Target.targetDestroyed") unreadTargetChanged(cdp);
            if (method == "Target.attachedToTarget" && J.Str(J.At(p, "targetInfo", "type")) == "page")
            {
                string sid = J.Str(J.Get(p, "sessionId")); cdp.pages.Add(sid); cdp.pageTarget[sid] = J.Str(J.At(p, "targetInfo", "targetId")); Js.Fire(emulate(cdp, sid));
                Js.Fire(Js.Catch(cdp.Send("Inspector.enable", new { }, 4000, sid)));   // R66：网页崩溃时能收到通知
                Js.Fire(Js.Catch(injectPage(cdp, sid, label), e => log("patch inject", label, e.Message)));   // R80：补丁由指挥舱直接注入网页
            }
            else if (method == "Fetch.requestPaused" && J.Truthy(J.Get(m, "sessionId")) && cdp.pages.Contains(J.Str(J.Get(m, "sessionId")))) patchPageRequest(cdp, J.Str(J.Get(m, "sessionId")), p);
            else if (method == "Inspector.targetCrashed" && J.Truthy(J.Get(m, "sessionId")) && cdp.pages.Contains(J.Str(J.Get(m, "sessionId")))) pageCrashed(cdp, J.Str(J.Get(m, "sessionId")), label);
            else if (method == "Target.detachedFromTarget")
            {
                // R50：同一个网页上任何一个调试会话一断开，浏览器就把深浅色模拟清掉：让还连着的会话马上再设一次
                string sid = J.Str(J.Get(p, "sessionId")) ?? "";
                string target = cdp.pageTarget.TryGetValue(sid, out var tg) ? tg : J.Str(J.Get(p, "targetId"));
                cdp.pages.Remove(sid); cdp.pageTarget.Remove(sid);
                if(inputLocks.TryGetValue(cdp,out var locks))locks.Remove(sid);
                if (!string.IsNullOrEmpty(target)) setTimeout(() => { foreach (var (s2, t2) in cdp.pageTarget.ToList()) if (t2 == target && cdp.pages.Contains(s2)) Js.Fire(emulate(cdp, s2)); }, 30);
            }
        });
        Js.Fire(Js.Catch(cdp.Send("Target.setDiscoverTargets", new { discover = true, filter = new[] { new { type = "page" } } }, 4000)));
        // 每次新连接时应用当前目录，设置变动时同步刷新。
        try
        {
            var downloads = DownloadFolder();
            Directory.CreateDirectory(downloads);
            Js.Fire(RouteDownloads(cdp,downloads));
        }
        catch (Exception e) { log("shared downloads unavailable", e.GetType().Name); }
        // R66：只挂网页。旧内核不认 filter 就按老办法
        try { await cdp.Send("Target.setAutoAttach", new { autoAttach = true, waitForDebuggerOnStart = false, flatten = true, filter = new[] { new { type = "page" } } }, 8000); }
        catch
        {
            try { await cdp.Send("Target.setAutoAttach", new { autoAttach = true, waitForDebuggerOnStart = false, flatten = true }, 8000); }
            catch (Exception e2) { log("theme follow", label, e2.Message); }
        }
        if (!schemeReady) queueThemePrep(cdp, label, "ads");     // 启动前已经写好的（Chrome 分身）就不用再开设置页了
    }

    // ---- 新开 / 恢复的浏览器：在后台把顶栏主题对上（R14）
    sealed class ThemeJob { public string label, type; public AbortCtl run; public bool runVisible, visible; public int tries; public long notBefore; }
    static readonly Dictionary<Cdp, ThemeJob> themePrep = new();
    static readonly List<Cdp> themePrepOrder = new();
    static readonly HashSet<Cdp> nativeThemePreparing = new();
    static JsTimer themePrepTimer; static long themePrepAt, themePrepQuietUntil;
    const int THEME_PREP_PARALLEL = 2;
    static Cdp themeConn(Tab t) => t == null ? null : (t.cdp ?? t.pipe);

    static void themePrepSet(Cdp c, ThemeJob j) { if (!themePrep.ContainsKey(c)) themePrepOrder.Add(c); themePrep[c] = j; }
    static void themePrepDel(Cdp c) { themePrep.Remove(c); themePrepOrder.Remove(c); }

    static void queueThemePrep(Cdp connection, string label, string type = "ads")
    {
        if (connection == null || quitting) return;
        if (themePrep.TryGetValue(connection, out var job)) job.label = !string.IsNullOrEmpty(label) ? label : job.label;
        else themePrepSet(connection, new ThemeJob { label = label, type = type });
        kickThemePrep(400);
    }

    static void kickThemePrep(long delay = 0)
    {
        long at = Now + delay;
        if (themePrepTimer != null && !themePrepTimer.Cancelled && themePrepAt <= at) return;
        clearTimeout(themePrepTimer);
        themePrepAt = at; themePrepTimer = setTimeout(runThemePrep, delay);
    }

    static void runThemePrep()
    {
        themePrepTimer = null;
        if (quitting || mainWin == null || mainWin.IsDestroyed) { themePrep.Clear(); themePrepOrder.Clear(); return; }
        if (themePrep.Count == 0) return;
        if (themeSyncBusy || themeCoordinator.busy) { kickThemePrep(500); return; }   // 手动切换进行中：等它结束
        if (Now < themePrepQuietUntil) { kickThemePrep(themePrepQuietUntil - Now); return; }
        var shown = themeConn(activeTab()); var owners = new HashSet<Cdp>(tabs.Concat(pending).Select(themeConn).Where(c => c != null)); long now = Now;
        int running = 0; bool waiting = false; long retryAt = long.MaxValue;
        foreach (var job in themePrep.Values) if (job.run != null && !job.runVisible) running++;
        foreach (var connection in themePrepOrder.ToList())
        {
            if (!themePrep.TryGetValue(connection, out var job)) continue;
            if (job.run != null) continue;
            if (!owners.Contains(connection)) { themePrepDel(connection); continue; }       // 浏览器已经关了
            if (job.visible && connection != shown) job.visible = false;                    // 还没开始就被切走了：按藏着的做
            if (job.visible) { startThemePrep(connection, job, true); continue; }           // 正显示着、颜色明显不对：当场换
            if (connection == shown) continue;                                              // 正在看的窗口：切走后再做
            if (job.notBefore > now) { retryAt = Math.Min(retryAt, job.notBefore); continue; }   // 刚失败过：过一会儿再试
            // 启动时恢复窗口那一阵先不做；同时最多做 2 个
            if (restoringSession || running >= THEME_PREP_PARALLEL) { waiting = true; continue; }
            startThemePrep(connection, job, false); running++;
        }
        if (waiting) kickThemePrep(800);
        else if (retryAt < long.MaxValue) kickThemePrep(retryAt - now);
    }

    static void startThemePrep(Cdp connection, ThemeJob job, bool visible)
    {
        var controller = new AbortCtl();
        job.run = controller; job.runVisible = visible; job.visible = false;
        nativeThemePreparing.Add(connection);
        if (visible) log("theme prep visible", job.type);
        else { foreach (var t in tabs) if (themeConn(t) == connection) guardThemeActivation(t); }
        void finished(JsonNode result)
        {
            if (job.run != controller) return;
            job.run = null; job.runVisible = false;
            nativeThemePreparing.Remove(connection);
            releaseThemeActivationFor(connection);
            if (!themePrep.TryGetValue(connection, out var cur) || cur != job || quitting) return;
            if (controller.Aborted) { kickThemePrep(1000); return; }      // 让给了用户 / 手动切换：还在队里，稍后再做
            string code = J.S(result, "code");
            if (J.IsTrue(J.Get(result, "verified")) || code == "superseded" || code == "policy-controlled" || ++job.tries > 1) themePrepDel(connection);
            else job.notBefore = Now + 3000;                               // 失败：3 秒后再试一次
            if (visible)
            {                                                              // 顶栏颜色变了：马上重新取一次
                foreach (var t in tabs) if (themeConn(t) == connection) t.capColorAt = 0;
                setTimeout(() => updateCaption(true), 150);
            }
            kickThemePrep(0);
        }
        Js.Fire(Run());
        async Task Run()
        {
            JsonNode r;
            try { r = await setBrowserScheme(connection, job.label, controller, job.type == "chrome", visible); }
            catch { r = new JsonObject { ["verified"] = false, ["code"] = "failed" }; }
            finished(r);
        }
    }

    // 点开 / 切回一个窗口时：它要是正在后台换主题（还没显示），让它停下，窗口马上显示
    static void yieldThemePrep(Tab t)
    {
        var connection = themeConn(t);
        if (connection == null || !themePrep.TryGetValue(connection, out var job) || job.run == null || job.runVisible) return;
        job.run.Abort(new Exception("theme-prep-yield"));
        releaseThemeActivationFor(connection);
        log("theme prep yield", job.type);
    }

    static void abortThemePreps(string reason) { foreach (var job in themePrep.Values.ToList()) job.run?.Abort(new Exception(reason)); }

    // 窗口显示出来后取到了标签栏颜色：和指挥舱主题明显相反——当场换
    static void checkShownTheme(Tab t, uint px)
    {
        var connection = themeConn(t);
        if (connection == null || !themePrep.TryGetValue(connection, out var job) || job.run != null || job.visible || themeSyncBusy || t.revealedAt == 0 || Now - t.revealedAt < 600) return;
        double light = ((px & 255) * 299 + ((px >> 8) & 255) * 587 + ((px >> 16) & 255) * 114) / 1000.0;   // GetPixel：0x00BBGGRR
        bool wrong = themeValue() == "dark" ? light > 170 : light < 90; long now = Now;
        if (t.themeCheckFor != t.revealedAt) { t.themeCheckFor = t.revealedAt; t.themeWrongAt = 0; }
        if (!wrong) { t.themeWrongAt = 0; return; }
        // 隔 0.3 秒以上连续两次都明显不对才算
        if (t.themeWrongAt == 0) { t.themeWrongAt = now; return; }
        if (now - t.themeWrongAt >= 300) { job.visible = true; kickThemePrep(0); }
    }

    // 手动切换主题结束后：没确认成功的浏览器在后台再补一次，每个主题只补一次
    static void queueThemeRetries()
    {
        string scheme = themeValue(); var seen = new HashSet<Cdp>();
        foreach (var t in tabs.Concat(pending).ToList())
        {
            var connection = themeConn(t);
            if (connection == null || seen.Contains(connection) || !(t.type is "chrome" or "ads" or "bit")) continue;
            seen.Add(connection);
            var r = connection.browserSchemeResult;
            if ((J.IsTrue(J.Get(r, "verified")) && J.Str(J.Get(r, "scheme")) == scheme) || J.Str(J.Get(r, "code")) == "policy-controlled" || connection.themeRetryScheme == scheme) continue;
            connection.themeRetryScheme = scheme;
            queueThemePrep(connection, t.name, t.type);
        }
    }

    static readonly TaskLimiter limitNativeTheme = new(2);

    static Task<JsonNode> setBrowserScheme(Cdp cdp, string label, AbortCtl signal = null, bool nativeWindowCheck = false, bool priority = false, long deadline = 0)
    {
        if (cdp == null) return Task.FromResult<JsonNode>(new JsonObject { ["verified"] = false, ["code"] = "no-connection" });
        string scheme = themeValue();
        // priority：正显示着的窗口当场换主题，不排在后台那些窗口后面
        Task<JsonNode> run() => priority ? updateBrowserScheme(cdp, label, scheme, signal, nativeWindowCheck, deadline) : limitNativeTheme.Run(() => updateBrowserScheme(cdp, label, scheme, signal, nativeWindowCheck, deadline), signal);
        var prev = cdp.schemeTask ?? Task.CompletedTask;
        var task = Chain();
        cdp.schemeTask = task;
        return task;
        async Task<JsonNode> Chain()
        {
            try { await prev; } catch { }
            try { return await run(); }
            catch { return new JsonObject { ["verified"] = false, ["code"] = signal?.Aborted == true ? "cancelled" : "protocol-unavailable" }; }
        }
    }

    static async Task<JsonNode> updateBrowserScheme(Cdp cdp, string label, string scheme, AbortCtl signal, bool nativeWindowCheck, long deadlineIn = 0)
    {
        if (signal?.Aborted == true || scheme != themeValue()) return new JsonObject { ["verified"] = false, ["code"] = "superseded" };
        var bsr = cdp.browserSchemeResult;
        if (J.IsTrue(J.Get(bsr, "verified")) && J.Str(J.Get(bsr, "scheme")) == scheme) return bsr;
        long deadline = Math.Min(deadlineIn > 0 ? deadlineIn : long.MaxValue, Now + 15000);
        Task<JsonNode> call(string method, object prms = null, int timeout = 3000, string sessionId = null)
        {
            if (signal?.Aborted == true || scheme != themeValue()) throw new Exception("theme-cancelled");
            long remaining = deadline - Now;
            if (remaining <= 0) throw new Exception("theme-deadline");
            return cdp.Send(method, prms ?? new { }, (int)Math.Min(timeout, remaining), sessionId);
        }
        int value = scheme == "dark" ? 2 : 1;
        string targetId = "", stage = "create-settings", product = "unknown"; Task cleanup = null;
        Task closeOwned() => targetId != "" ? (cleanup ??= Js.Catch(cdp.Send("Target.closeTarget", new { targetId }, 3000))) : Task.CompletedTask;
        Action abortOwned = () => Js.Fire(closeOwned());
        signal?.OnAbort(abortOwned);
        JsonNode remember(JsonObject result)
        {
            result["stage"] = stage; result["product"] = product;
            if (signal?.Aborted != true) { var stored = (JsonObject)result.DeepClone(); stored["scheme"] = scheme; cdp.browserSchemeResult = stored; }
            log("browser scheme", scheme, J.Truthy(result["backend"]) ? J.Str(result["backend"]) : "-", J.Str(result["code"]), stage, product); return result;
        }
        try
        {
            JsonNode version = null; try { version = await call("Browser.getVersion"); } catch { }
            if (Regex.IsMatch(J.S(version, "product"), @"^[A-Za-z .-]+/[0-9.]+$")) product = J.S(version, "product");
            // 直接在“正常的后台标签页”里打开设置页（不用隐藏页面、不先开空白页再跳转）
            var created = await call("Target.createTarget", new { url = "chrome://settings/appearance", background = true }, 5000);
            targetId = J.S(created, "targetId");
            if (nativeWindowCheck)
            {
                stage = "check-window-context";
                var owner = await call("Browser.getWindowForTarget", new { targetId }, 3000);
                var wid = J.Get(owner, "windowId");
                if (!J.IsNum(wid) || J.Num(wid) != Math.Floor(J.Num(wid))) return remember(new JsonObject { ["verified"] = false, ["code"] = "no-window-context" });
            }
            stage = "attach-settings";
            string sessionId = J.Str(J.Get(await call("Target.attachToTarget", new { targetId, flatten = true }, 5000), "sessionId"));
            stage = "load-settings";
            bool ready = false;
            for (int attempt = 0; attempt < 60 && Now < deadline && signal?.Aborted != true && scheme == themeValue(); attempt++)
            {
                // 页面还在加载、刚换过进程时，询问会临时报错：等一下再问，不算失败
                JsonNode state = null;
                try { state = await call("Runtime.evaluate", new { expression = "location.protocol === 'chrome:' && location.hostname === 'settings' && document.readyState !== 'loading'", returnByValue = true }, 1500, sessionId); } catch { }
                if (J.IsTrue(J.At(state, "result", "value"))) { ready = true; break; }
                await sleep(Math.Min(120, Math.Max(0, deadline - Now)));
            }
            if (signal?.Aborted == true || scheme != themeValue()) return new JsonObject { ["verified"] = false, ["code"] = "cancelled" };
            if (!ready) return remember(new JsonObject { ["verified"] = false, ["code"] = "settings-not-ready" });
            stage = "apply-theme";
            string expression = "(" + ThemeJs.ApplyNativeColorScheme + ")(" + value + ")";
            if(cdp.downloadFolder!=null)
                expression = "Promise.all([" + expression + ",(" + QuietDownloadBubble + ")()]).then(([theme])=>theme)";
            var output = await call("Runtime.evaluate", new { expression, awaitPromise = true, returnByValue = true }, 10000, sessionId);
            var result = J.Get(output, "exceptionDetails") == null ? J.At(output, "result", "value") as JsonObject : null;
            return remember(result != null && (J.IsTrue(result["verified"]) || J.IsFalse(result["verified"])) ? (JsonObject)result.DeepClone() : new JsonObject { ["verified"] = false, ["code"] = "runtime-error" });
        }
        catch { return remember(new JsonObject { ["verified"] = false, ["code"] = signal?.Aborted == true ? "cancelled" : Now >= deadline ? "theme-timeout" : "protocol-unavailable" }); }
        finally { signal?.Off(abortOwned); await closeOwned(); }
    }

    // R25：手动切换主题：遮罩下面只换正在看的那个浏览器（最多等 6 秒）；其它浏览器掀开遮罩以后在后台换
    const int THEME_FRONT_WAIT = 6000;
    static async Task<JsonObject> applyThemeEverywhere(ThemeOpts options)
    {
        SdApplyThemeAll();   // 信号桌面端用 Signal 自己的主题设置跟着换
        var front = activeTab(); var frontConn = front != null && (front.type is "chrome" or "ads" or "bit") ? themeConn(front) : null;
        var seen = new HashSet<Cdp>();
        int background = 0; Tab frontTab = null;
        foreach (var t in tabs.Concat(pending).ToList())
        {
            if (!(t.type is "chrome" or "ads" or "bit")) continue;
            var cdp0 = themeConn(t);
            if (cdp0 == null || seen.Contains(cdp0)) continue;
            seen.Add(cdp0);
            if (cdp0 == frontConn) { frontTab = t; continue; }
            foreach (var sid in cdp0.pages?.ToList() ?? new List<string>()) Js.Fire(emulate(cdp0, sid));
            queueThemePrep(cdp0, t.name, t.type); background++;
        }
        JsonObject done(JsonArray details, int failures = 0, int pageFailures = 0) => new JsonObject { ["total"] = details.Count, ["failures"] = failures, ["pageFailures"] = pageFailures, ["background"] = background, ["nextOpen"] = 0, ["details"] = details };
        if (frontTab == null) return done(new JsonArray());
        string browser = frontTab.type == "ads" ? "ADS" : frontTab.type == "bit" ? "Bit" : "Chrome"; var cdp = frontConn;
        var pages = cdp.pages?.ToList() ?? new List<string>();
        var runCtl = new AbortCtl(); Action stop = () => runCtl.Abort(options.signal?.Reason);
        options.signal?.OnAbort(stop);
        JsonNode result;
        try
        {
            var sch = setBrowserScheme(cdp, frontTab.name, runCtl, frontTab.type == "chrome", true, options.deadline);
            var w = await Task.WhenAny(sch, sleep(THEME_FRONT_WAIT));
            result = w == sch ? await sch : null;
        }
        finally { options.signal?.Off(stop); }
        if (options.signal?.Aborted == true) return done(new JsonArray(new JsonObject { ["browser"] = browser, ["verified"] = false, ["code"] = "cancelled" }));
        if (result == null)
        {
            // 正在看的这个浏览器回应慢：先掀开遮罩，它显示着接着换
            runCtl.Abort(new Exception("theme-front-slow"));
            queueThemePrep(cdp, frontTab.name, frontTab.type);
            if (themePrep.TryGetValue(cdp, out var job)) job.visible = true;
            log("theme front slow", frontTab.type);
            result = new JsonObject { ["verified"] = false, ["code"] = "deferred" };
        }
        int pageFailures = 0;
        await Task.WhenAll(pages.Where(sid => cdp.pages?.Contains(sid) == true).Select(async sid =>
        {
            try
            {
                int remaining() => (int)Math.Max(1, Math.Min(1200, (options.deadline > 0 ? options.deadline : Now + 1200) - Now));
                await cdp.Send("Emulation.setEmulatedMedia", new { features = new[] { new { name = "prefers-color-scheme", value = themeValue() } } }, remaining(), sid);
                if (options.signal?.Aborted == true) throw new Exception("theme-cancelled");
                var read = await cdp.Send("Runtime.evaluate", new { expression = "matchMedia('(prefers-color-scheme: " + themeValue() + ")').matches", returnByValue = true }, remaining(), sid);
                if (!J.IsTrue(J.At(read, "result", "value"))) pageFailures++;
            }
            catch { pageFailures++; }
        }));
        string code = J.S(result, "code");
        bool failed = !J.IsTrue(J.Get(result, "verified")) && !(code is "superseded" or "deferred" or "cancelled");
        var detail = new JsonObject { ["browser"] = browser };
        if (result is JsonObject ro) foreach (var (k, v) in ro) detail[k] = v?.DeepClone();
        detail["pageFailures"] = pageFailures;
        return done(new JsonArray(detail), failed ? 1 : 0, pageFailures);
    }

    static JsonObject lastThemeTransition = new() { ["scheme"] = "light", ["stage"] = "idle" };

    static object themeDiagnostic()
    {
        var seen = new HashSet<object>(); var browsers = new List<object>();
        static string safeCode(string value) => Regex.IsMatch(value ?? "", "^[a-z0-9-]{1,60}$") ? value : "unknown";
        foreach (var t in tabs.Concat(pending).ToList())
        {
            if (!(t.type is "chrome" or "ads" or "bit")) continue;
            var cdp = t.pipe ?? t.cdp; object key = (object)cdp ?? (object)t.key ?? t;
            if (seen.Contains(key)) continue; seen.Add(key);
            var result = cdp?.browserSchemeResult;
            string sch = J.Str(J.Get(result, "scheme"));
            browsers.Add(new
            {
                browser = t.type == "ads" ? "ADS" : t.type == "bit" ? "Bit" : "Chrome",
                scheme = sch is "dark" or "light" ? sch : null,
                verified = J.IsTrue(J.Get(result, "verified")),
                code = safeCode(t.ordinary ? "browser-managed" : (J.Truthy(J.Get(result, "code")) ? J.Str(J.Get(result, "code")) : (cdp != null ? "not-checked" : "no-connection"))),
                stage = safeCode(J.Truthy(J.Get(result, "stage")) ? J.Str(J.Get(result, "stage")) : "connect"), backend = safeCode(J.Str(J.Get(result, "backend"))),
                product = Regex.IsMatch(J.S(result, "product"), @"^[A-Za-z .-]+/[0-9.]+$") ? J.S(result, "product") : "unknown",
            });
        }
        var transition = new JsonObject { ["mode"] = "coordinated" };
        foreach (var (k, v) in lastThemeTransition) transition[k] = v?.DeepClone();
        return new { app = "Beyond", build = "R12", theme = themeValue(), transition, browsers };
    }

    // ADS 环境：用 AdsPower 返回的浏览器调试地址（ws://…/devtools/browser/…）连上去
    static Task<Cdp> wsCdp(string url) => Cdp.ForWebSocket(url, 8000);

    // 主题切换时给浏览器窗口加“不抢焦点”保护
    static readonly Dictionary<nint, (uint pid, bool hadNoActivate)> themeActivationGuards = new();
    static bool validThemeWindow(Tab t) => t != null && t.windowPid > 0 && W.IsWindow(t.hwnd) && win32.pid(t.hwnd) == t.windowPid;
    static void guardThemeActivation(Tab t)
    {
        if (!validThemeWindow(t) || !(t.type is "chrome" or "ads" or "bit") || themeActivationGuards.ContainsKey(t.hwnd)) return;
        var saved = setNoActivate(t.hwnd);                 // R25：正忙的不去改
        if (saved != null) themeActivationGuards[t.hwnd] = (saved.Value.pid, saved.Value.had);
    }
    static void releaseThemeGuard(nint hwnd, (uint pid, bool hadNoActivate) saved)
    {
        try { if (W.IsWindow(hwnd) && win32.pid(hwnd) == saved.pid && !saved.hadNoActivate) clearNoActivate(hwnd, saved.pid); } catch { log("theme activation restore failed"); }
    }
    static void releaseThemeActivation()
    {
        foreach (var (hwnd, saved) in themeActivationGuards.ToList()) releaseThemeGuard(hwnd, saved);
        themeActivationGuards.Clear();
    }
    // 只放开某一个浏览器的窗口；手动切换进行中时由切换结束统一放开
    static void releaseThemeActivationFor(Cdp connection)
    {
        if (themeSyncBusy || connection == null) return;
        foreach (var t in tabs)
        {
            if (themeConn(t) != connection) continue;
            if (themeActivationGuards.TryGetValue(t.hwnd, out var saved)) { releaseThemeGuard(t.hwnd, saved); themeActivationGuards.Remove(t.hwnd); }
        }
    }

    static long themePaintSerial;
    static readonly Dictionary<long, Action<bool>> themePaintWaiters = new();

    static Task<bool> commitThemePaint(string mode, JsonObject state)
    {
        if (mainWin == null || mainWin.IsDestroyed) return Task.FromResult(false);
        long token = ++themePaintSerial;
        var tcs = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        JsTimer timer = null;
        themePaintWaiters[token] = value => { clearTimeout(timer); tcs.TrySetResult(value); };
        timer = setTimeout(() => { themePaintWaiters.Remove(token); tcs.TrySetResult(false); }, 1500);
        mainWin.Send("themeCommit", new JsonObject { ["token"] = token, ["theme"] = mode, ["state"] = state });
        return tcs.Task;
    }

    static void RestoreThemeClip(Tab tab,int width,int height)
    {
        // Signal can retain a mask even when there is no browser caption.
        int inset=topInset(tab);
        if(tab.type==SdType || inset!=0)topClip(tab,width,height,inset);
    }

    static async Task presentTheme(string mode, JsonObject result, ThemeOpts options)
    {
        options.check();
        result["paintConfirmed"] = await commitThemePaint(mode, snapshot());
        options.check();
        sampledThemeColor = null;
        var t = activeTab();
        bool current() => !options.signal.Aborted && activeTab() == t && validThemeWindow(t) && !quitting && !away() && !awaitingHostRect;
        if (current() && !t.loose && !W.IsHungAppWindow(t.hwnd) &&
            (!t.lifted || (responsive(t.hwnd, 25) && current())))
        {
            unparkTab(t);
            var r = targetRect(t);
            if (r != null && !t.deferred && !t.parked)
            {
                if (t.lifted && !lowerNow(t, "theme")) placeLiftedNow(t, r);
                else
                {
                    var f = embedFrame(t, r);
                    RestoreThemeClip(t,f.w,f.h);
                    win32.place(t.hwnd, f);
                }
                showTab(t, true); nudgeVisibility(t);
                await sleep(120);
                if (current() && clipWanted(t) && topInset(t) == 0)
                {
                    double k = (W.GetDpiForWindow(t.hwnd) is uint d && d > 0 ? d : 96) / 96.0;
                    W.GetWindowRect(t.hwnd, out var rc);
                    var point = new W.POINT { x = rc.right - R(144 * k), y = rc.top + R(2 * k) };
                    string previousColor = null; int stableSamples = 0;
                    for (int attempt = 0; attempt < 8; attempt++)
                    {
                        if (!current()) break;
                        sampledThemeColor = null;
                        await themeCurtain.sample(point, () => updateCaptionAsync(true, true), options);
                        if (!current()) break;
                        if (sampledThemeColor != null && t.capTheme == mode) { string col = sampledThemeColor; stableSamples = col == previousColor ? stableSamples + 1 : 1; previousColor = col; if (stableSamples >= 2) break; }
                        await sleep(40);
                    }
                    result["captionConfirmed"] = sampledThemeColor != null && t.capTheme == mode && stableSamples >= 2;
                }
                options.check();
                if (validThemeWindow(t) && (overlay || !current())) showTab(t, false);
            }
        }
        options.check();
        result["paintConfirmed"] = (await commitThemePaint(mode, null)) && J.IsTrue(result["paintConfirmed"]);
        options.check();
        lastThemeTransition = new JsonObject { ["scheme"] = mode, ["stage"] = "complete", ["nativeFailures"] = result["failures"]?.DeepClone(), ["pageFailures"] = result["pageFailures"]?.DeepClone(), ["paintConfirmed"] = result["paintConfirmed"]?.DeepClone(), ["captionConfirmed"] = !J.IsFalse(result["captionConfirmed"]) };
    }

    static void prepareThemeWindow(Tab t)
    {
        if (!t.lifted || t.liftBusy || !t.OwnsWindow) return;
        var h = t.hwnd;
        bool ready = responsive(h, 25);
        if (!t.lifted || t.liftBusy || !t.OwnsWindow || t.hwnd != h) return;
        // 目标停泵时换父窗口也会等待。让原窗口保留归属，恢复后由正常布局接管。
        if (!ready)
        {
            t.wantShown = false;
            if (W.IsWindowVisible(h)) hideOwnedWindow(t);
            return;
        }
        handoffForegroundToHost(h);
        if (W.IsWindowVisible(h)) W.ShowWindow(h, W.SW.HIDE);
        lowerNow(t, "theme");
    }

    static ThemeCurtain themeCurtain;
    static ThemeCoordinator _themeCoordinator;
    static ThemeCoordinator themeCoordinator => _themeCoordinator ??= new ThemeCoordinator(
        begin: async options =>
        {
            options.check();
            if (quitting || mainWin == null || mainWin.IsDestroyed) throw new Exception("theme-owner-closed");
            abortThemePreps("theme-manual-transition");
            themeSyncBusy = true; sampledThemeColor = null; windowGroup?.Cancel(); placementQueue?.Clear();
            foreach (var t in tabs.ToList()) if (t.frozen) await setFrozen(t, false);   // R60：冻着的网页换不了主题：先解冻
            themeCurtain ??= new ThemeCurtain(mainWin);
            await themeCurtain.begin(themeValue(), options);
            options.check();
            foreach (var t in tabs) prepareThemeWindow(t);
            // R25：只有正在看的那个浏览器在遮罩下面换主题，只给它加“不抢焦点”保护
            var front = activeTab();
            foreach (var t in tabs.ToList()) { if ((t.type is "chrome" or "ads" or "bit") && validThemeWindow(t)) { if (t == front) guardThemeActivation(t); showTab(t, false); parkTab(t); } }
        },
        apply: async (mode, options) =>
        {
            options.check();
            config.theme = mode; RefreshNotificationCards(); saveConfig();
            mainWin.SetSurfaceTheme(mode=="dark");
            var r = await applyThemeEverywhere(options);
            var o = new JsonObject { ["ok"] = true };
            foreach (var (k, v) in r) o[k] = v?.DeepClone();
            return o;
        },
        present: presentTheme,
        end: async error =>
        {
            // 先把遮罩收掉，再做任何跨进程的窗口操作
            try { themeCurtain?.end(); }
            finally
            {
                themeSyncBusy = false;
                try { releaseThemeActivation(); } finally { layout(); push(); }
                if(activeTab() is Tab current && current.type==SdType)ScheduleSignalRestore(current);
                // 切完了把焦点还给你正在用的那个，不然要先点一下才能打字
                setTimeout(() => { var t = activeTab(); if (t != null && !overlay && mainWin != null && !mainWin.IsDestroyed && mainWin.IsFocused && cursorInHost()) activate(t); }, 60);
            }
            if (error != null) { string code = Regex.IsMatch(error.Message ?? "", "^[a-z-]{1,60}$") ? error.Message : "unknown"; lastThemeTransition = new JsonObject { ["scheme"] = themeValue(), ["stage"] = "failed", ["code"] = code }; log("theme transition failed", code); }
            // R14：这次没确认成功的浏览器，后台再补一次
            try { queueThemeRetries(); } catch (Exception e) { log("theme retry queue", e.Message); }
            themePrepQuietUntil = Now + 1200;               // R25：刚掀开遮罩：后台的等 1.2 秒再开始
            kickThemePrep(1200);
        });

    static void registerIpcTheme()
    {
        h("setTheme", a => themeCoordinator.request(a.S(0)));
        h("themePainted", a =>
        {
            if (!a.IsInt(0)) return false;
            long token = (long)a.N(0);
            if (themePaintWaiters.TryGetValue(token, out var done)) { themePaintWaiters.Remove(token); done(true); }
            return true;
        });
    }
}

// 切换主题时盖住整个显示区的那层“正在同步主题…”（照 theme-curtain.js：归属指挥舱、不抢焦点、不置顶的窗口，能盖住嵌进来的浏览器）
internal sealed class ThemeCurtain
{
    readonly MainForm owner;
    CurtainForm window; Task ready; bool active; long generation;

    sealed class CurtainForm : Form
    {
        public WebView2 Web;
        public CurtainForm(Color bg)
        {
            FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual; BackColor = bg;
            Web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = bg };
            Controls.Add(Web);
        }
        protected override bool ShowWithoutActivation => true;
        protected override CreateParams CreateParams { get { var cp = base.CreateParams; cp.ExStyle |= (int)(W.WS_EX_NOACTIVATE | W.WS_EX_TOOLWINDOW); return cp; } }
        const int WM_MOUSEACTIVATE = 0x21, MA_NOACTIVATE = 3;
        protected override void WndProc(ref Message m) { if (m.Msg == WM_MOUSEACTIVATE) { m.Result = MA_NOACTIVATE; return; } base.WndProc(ref m); }
    }

    public ThemeCurtain(MainForm owner)
    {
        this.owner = owner;
        owner.Move += (_, _) => sync(); owner.Resize += (_, _) => sync(); owner.VisibleChanged += (_, _) => sync();
    }

    bool live => window != null && !window.IsDisposed;

    Rectangle contentBounds()
    {
        W.GetClientRect(owner.Handle, out var c); var p = new W.POINT(); W.ClientToScreen(owner.Handle, ref p);
        return new Rectangle(p.x, p.y, c.right, c.bottom);
    }

    void sync()
    {
        if (!live || !active) return;
        if (owner.IsDestroyed || !owner.Visible || owner.IsMinimized) { window.Hide(); return; }
        var b = contentBounds();
        // 放在同一个主人名下所有窗口的最上面（抬起来的浏览器也是归属指挥舱的弹出窗口）
        W.SetWindowPos(window.Handle, 0 /* HWND_TOP */, b.X, b.Y, b.Width, b.Height, W.SWP.NOACTIVATE | W.SWP.NOOWNERZORDER);
        if (!window.Visible) { W.ShowWindow(window.Handle, W.SW.SHOWNOACTIVATE); window.Visible = true; }
    }

    static async Task<T> bounded<T>(Task<T> t, int ms, string code) { var w = await Task.WhenAny(t, Task.Delay(ms)); if (w != t) throw new Exception(code); return await t; }
    static async Task bounded(Task t, int ms, string code) { var w = await Task.WhenAny(t, Task.Delay(ms)); if (w != t) throw new Exception(code); await t; }

    public async Task begin(string theme, ThemeOpts options)
    {
        long ticket = ++generation;
        void check() { options?.check(); if (ticket != generation) throw new Exception("theme-curtain-cancelled"); }
        check();
        var bg = theme == "dark" ? Color.FromArgb(2, 5, 13) : Color.FromArgb(232, 238, 247);
        if (!live)
        {
            window = new CurtainForm(bg) { Owner = owner };
            var b = contentBounds(); window.Bounds = b;
            var win = window;
            ready = Init();
            async Task Init()
            {
                _ = win.Handle; _ = win.Web.Handle;           // 藏着也先把窗口建好，WebView2 才能初始化
                await win.Web.EnsureCoreWebView2Async(owner.Env);
                win.Web.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
                win.Web.CoreWebView2.Settings.AreDevToolsEnabled = false;
                win.Web.CoreWebView2.Settings.AreHostObjectsAllowed = false;
                win.Web.CoreWebView2.Settings.IsWebMessageEnabled = false;
                win.Web.CoreWebView2.SetVirtualHostNameToFolderMapping("beyond.ui", Paths.UI_DIR, CoreWebView2HostResourceAccessKind.Deny);
                var loaded = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                win.Web.CoreWebView2.NavigationCompleted += (_, _) => loaded.TrySetResult();
                win.Web.CoreWebView2.NavigationStarting += (_, e) => { if (!TrustedUi.IsPage(e.Uri,"theme-transition.html")) e.Cancel = true; };
                win.Web.CoreWebView2.NewWindowRequested += (_, e) => e.Handled = true;
                win.Web.CoreWebView2.Navigate("https://beyond.ui/theme-transition.html");
                await loaded.Task;
            }
        }
        try
        {
            await bounded(ready, 4000, "theme-curtain-timeout"); check();
            if (owner.IsDestroyed || !live) throw new Exception("theme-owner-closed");
            window.BackColor = bg; try { window.Web.DefaultBackgroundColor = bg; } catch { }
            await bounded(window.Web.CoreWebView2.ExecuteScriptAsync("document.documentElement.dataset.theme=" + (theme == "dark" ? "\"dark\"" : "\"light\"")), 1000, "theme-curtain-unresponsive");
        }
        catch
        {
            if (ticket == generation) { try { if (live) window.Dispose(); } catch { } window = null; ready = null; }
            throw;
        }
        check(); active = true; sync();
        // 让合成器先把遮罩画出来，再去停放浏览器
        await Task.Delay(40); check();
    }

    public async Task sample(W.POINT point, Func<Task> read, ThemeOpts options)
    {
        long ticket = generation;
        void check() { options?.check(); if (ticket != generation) throw new Exception("theme-curtain-cancelled"); }
        check();
        if (!live || !window.Visible) { await read(); return; }
        W.GetWindowRect(window.Handle, out var rc);
        int x = point.x - rc.left, y = point.y - rc.top;
        if (x < 0 || y < 0 || x >= rc.right - rc.left || y >= rc.bottom - rc.top) { await read(); return; }
        // 只露出读颜色要用的那一个像素
        nint full = W.CreateRectRgn(0, 0, rc.right - rc.left, rc.bottom - rc.top), cut = W.CreateRectRgn(x, y, x + 1, y + 1);
        W.CombineRgn(full, full, cut, 4); W.DeleteObject(cut);
        if (W.SetWindowRgn(window.Handle, full, true) == 0) W.DeleteObject(full);
        try { await Task.Delay(40); check(); await read(); check(); }
        finally { if (ticket == generation) clearRegion(); }
    }

    void clearRegion() { if (live) W.SetWindowRgn(window.Handle, 0, true); }

    public void end() { generation++; active = false; try { clearRegion(); } finally { if (live) window.Hide(); } }
    public void destroy() { generation++; active = false; try { if (live) window.Dispose(); } catch { } window = null; ready = null; }
}
