using System.Text.Json.Nodes;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Security.Cryptography;
using System.Text;

namespace BeyondShell;

internal static partial class Core
{
    const string SdType="signalDesktop", SdPrefix="signalDesktop:";
    static readonly Dictionary<string,PatchPage> sdLinks=new();
    // UI-thread only. A click promotes a running background attach without launching another process.
    sealed class SdLaunchIntent(long epoch,bool background,bool autoStart)
    {
        public long Epoch=epoch;
        public bool Background=background;
        public bool Quiet=background||autoStart;
        public void Select(long value){Epoch=value;Background=false;Quiet=false;}
        int failedReads;
        public async Task<JsonNode> ReadTargets(Func<Task<JsonNode>> read)
        {
            try{
                var targets=await read();
                failedReads=0;
                return targets;
            }catch(Exception e) when(e is HttpRequestException or OperationCanceledException or System.Text.Json.JsonException){
                // A null result goes back through process and profile validation on the next iteration.
                if(++failedReads<4)return null;
                throw new Exception("Signal 窗口连续四次未响应。请等账号启动完成后重试。",e);
            }
        }
    }
    static readonly Dictionary<string,SdLaunchIntent> sdLaunches=new();
    static readonly HashSet<string> sdChanging=new();
    static bool sdCreating;
    [DllImport("user32.dll",EntryPoint="EnableWindow")] static extern bool SdEnable(nint hwnd,bool on);

    static JsonObject SdProfiles => config.extra["signalDesktopProfiles"] as JsonObject;
    static string SdIdentity(JsonNode a)
    {
        var name=J.Str(a,"name")??"";
        var dir=J.Str(a,"dataDir")??"";
        if(!Regex.IsMatch(name,@"^Account[0-9]+$")||!Path.IsPathFullyQualified(dir))return "";
        return SdPrefix+name+"-"+Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(Path.GetFullPath(dir).TrimEnd('\\').ToUpperInvariant())))[..16];
    }
    static async Task<JsonNode> SdState()
    {
        await EnsurePanelReady(22);
        var r=await signalPanelCall("/api/desktop-state");
        if(r?["accounts"] is not JsonArray)throw new Exception("信号账号面板未就绪。");
        return r;
    }
    static async Task<object> SdList()
    {
        var r=await SdState();
        // 电脑上用其他方式多开的 Signal（不在面板账号里的资料文件夹），可以直接导入（BT_IMPORT_ACCOUNT_V1）
        JsonNode ext=null;
        try{ext=await signalPanelCall("/api/desktop-external");}catch(Exception e){log("signal external",e.Message);}
        var external=J.Items(ext?["profiles"]).Select(x=>new{dataDir=J.Str(x,"dataDir"),source=J.Str(x,"source"),running=J.IsTrue(x["running"]),isDefault=J.IsTrue(x["isDefault"])}).Where(x=>!string.IsNullOrEmpty(x.dataDir)).ToArray();
        return new {installed=File.Exists(J.Str(r,"signal")),accounts=J.Items(r["accounts"]).Where(a=>SdIdentity(a)!="").Select(a=>new {key=SdIdentity(a),name=J.Str(a,"name"),note=J.Str(a,"note"),running=J.IsTrue(a["running"])}).ToArray(),external};
    }
    static async Task<bool> OpenSignalWebAccount(JsonNode account,string key,string profileName,string note)
    {
        var name=J.S(account,"name");
        int port=(int)J.N0(account,"webPort"), profile=(int)J.N0(account,"cdpPort");
        if(port is <=1024 or >65535 or 7790 || profile is <=1024 or >65535 || name=="")
            throw new Exception("网页端账号端口无效，请重新选择。");
        toast("正在连接信号网页端…");
        await signalPanelCall("/api/start","POST",new {name});
        string origin=$"http://127.0.0.1:{port}";
        long deadline=Now+45000;
        while(!quitting && Now<deadline){
            using var cancel=new CancellationTokenSource(1700);
            JsonNode status=null;
            try{
                using var response=await httpLocal.GetAsync(origin+"/api/status?light=1",cancel.Token);
                if(response.IsSuccessStatusCode)status=JsonNode.Parse(await response.Content.ReadAsStringAsync(cancel.Token));
            }catch(Exception e) when(e is HttpRequestException or TaskCanceledException){}
            if(status!=null){
                if(J.N0(status,"cdpPort")!=profile)throw new Exception("网页端账号端口不匹配，已停止打开。");
                if(J.S(status,"status")=="ready" || J.IsTrue(status["loginAvailable"])){
                    var state=await SdState();
                    if(!J.Items(state["accounts"]).Any(a=>SdIdentity(a)==key && J.N0(a,"webPort")==port && J.N0(a,"cdpPort")==profile))
                        throw new Exception("账号列表已变化，请重新选择。");
                    return !quitting && await CreateChromeWindow(profileName,note,origin+"/?chat=1&panel=http%3A%2F%2F127.0.0.1%3A7790%2F%3Fmanage%3D1");
                }
            }
            await sleep(750);
        }
        if(!quitting)throw new Exception("网页桥暂未就绪，请稍后从添加已有中选择 "+name+"，无需再次新建。");
        return false;
    }
    static async Task<bool> SdAdd(string key,bool web=false,string profileName=null,string note=null)
    {
        if(web && engines.chrome=="")throw new Exception("未检测到谷歌 Chrome。");
        if(web && (!validName(profileName)||Path.Exists(Path.Combine(profilesRoot(),profileName))))throw new Exception("分身名称无效或已存在，请换一个名称。");
        if(sdCreating)return false;
        sdCreating=true;
        try{
            var r=await SdState();
            if(!File.Exists(J.Str(r,"signal")))throw new Exception("未找到 Signal.exe。已安装的话，请先打开一次官方 Signal，再回来添加。");
            if(key.StartsWith("import:",StringComparison.Ordinal)){
                // 导入：资料留在原文件夹；正开着的先由面板关掉一次，再由指挥舱带调试端口重新打开（不用重新登录）
                r=await signalPanelCall("/api/desktop-import","POST",new {dataDir=key[7..],close=true});
                if(!string.IsNullOrEmpty(J.Str(r,"error")))throw new Exception(J.Str(r,"error"));
                var name=J.Str(r,"addedAccountName");
                var added=J.Items(r["accounts"]).SingleOrDefault(a=>J.Str(a,"name")==name);
                if(added==null)throw new Exception("导入后没找到这个账号，请在信号账号管理里确认。");
                key=SdIdentity(added);
                log("signal desktop import",name);
            }
            else if(string.IsNullOrEmpty(key)){
                r=await signalPanelCall("/api/desktop-account","POST",new {});
                var name=J.Str(r,"addedAccountName");
                var added=J.Items(r["accounts"]).SingleOrDefault(a=>J.Str(a,"name")==name);
                if(!Regex.IsMatch(name??"","^Account[0-9]+$"))throw new Exception("未收到新账号编号，请打开账号管理查看创建结果。");
                for(int retry=0;added==null&&retry<4;retry++){
                    await sleep(900);
                    r=await SdState();
                    added=J.Items(r["accounts"]).SingleOrDefault(a=>J.Str(a,"name")==name);
                }
                if(added==null)throw new Exception($"已创建 {name}，列表还没刷新。请稍后在已有账号中选择它。");
                key=SdIdentity(added);
            }
            var account=J.Items(r["accounts"]).SingleOrDefault(a=>SdIdentity(a)==key);
            if(account==null||string.IsNullOrEmpty(key))throw new Exception("账号列表已变化，请重新选择。");
            if(web){
                return await OpenSignalWebAccount(account,key,profileName,note);
            }
            if(SdProfiles==null)config.extra["signalDesktopProfiles"]=new JsonObject();
            SdProfiles[key]=J.Str(account,"name");
            saveConfig();push();
            Js.Fire(SdOpen(key));
            return true;
        }finally{sdCreating=false;}
    }
    // Signal 自己挑调试端口，写在账号目录的 DevToolsActivePort 第一行；cdpPort 只是账号编号
    static int SdPort(JsonNode row)
    {
        try{
            var file=Path.Combine(J.Str(row,"dataDir")??"","DevToolsActivePort");
            if(!File.Exists(file))return 0;
            using var fs=new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete);
            using var rd=new StreamReader(fs);
            return int.TryParse(rd.ReadLine()?.Trim(),out var p)&&p>=1024&&p<=65535?p:0;
        }catch{return 0;}
    }
    static bool SdMatchesProfile(string cmd,string path)
    {
        if(string.IsNullOrWhiteSpace(path)||Regex.Matches(cmd,"--user-data-dir",RegexOptions.IgnoreCase).Count!=1)return false;
        string dir=Regex.Escape(path);
        return Regex.IsMatch(cmd,@"(?:^|\s)(?:""--user-data-dir="+dir+@"""|--user-data-dir(?:=|\s+)(?:"""+dir+@"""|"+dir+@"))(?=\s|$)",RegexOptions.IgnoreCase);
    }
    static uint SdOwner(JsonNode row,string exe)
    {
        int port=SdPort(row);
        if(port==0||!string.Equals(Path.GetFileName(exe),"Signal.exe",StringComparison.OrdinalIgnoreCase))return 0;
        uint pid=ProcNative.TcpListeners()?.Where(r=>r.state==2&&r.port==port).Select(r=>r.pid).Distinct().SingleOrDefault()??0;
        if(pid==0||!string.Equals(W.ProcessImage(pid),exe,StringComparison.OrdinalIgnoreCase))return 0;
        string cmd=W.CommandLineOf(pid)??"";
        if(!SdMatchesProfile(cmd,J.Str(row,"dataDir"))||
           !Regex.IsMatch(cmd,@"(?:^|\s)--remote-debugging-port=\d+(?=\s|$)"))return 0;
        return pid;
    }
    static bool SdUrl(string url)=>Uri.TryCreate(url,UriKind.Absolute,out var u)&&u.IsFile&&u.IsLoopback&&u.AbsolutePath.EndsWith("/background.html",StringComparison.Ordinal);
    static async Task SdReattach(string key)
    {
        // Never start a stopped account: watch only for the bridge's own replacement window.
        // 官方 Signal 自动更新时窗口会消失一两分钟，面板装完后会按原账号重新打开（BT_SIGNAL_UPDATE_WATCH_V1），所以多等一会儿。
        for(int i=0;i<70&&!quitting;i++){
            await sleep(3000);
            if(quitting||SdProfiles?[key]==null||sdChanging.Contains(key)||sdLaunches.ContainsKey(key)||tabs.Any(t=>t.key==key))return;
            try{
                if(!await portOpen(7790))continue;
                var r=await signalPanelCall("/api/desktop-state");
                var row=J.Items(r["accounts"]).SingleOrDefault(a=>SdIdentity(a)==key);
                if(row==null)return;
                var pid=await Task.Run(()=>SdOwner(row,J.Str(r,"signal")));
                if(pid!=0&&win32.mainWindowOf(pid,true)!=0){await SdOpen(key,true);return;}
            }catch{}
        }
    }
    static void SdWake(string exe,string dir)
    {
        // 原来那个（带调试端口、网页端也在用的）Signal 已经退出时，不另起一个：裸启动的 Signal 没有调试端口，
        // 网页端会一直连不上（panel.log：“没有开放调试端口”），要等用户关掉账号重开
        var procs = System.Diagnostics.Process.GetProcessesByName("Signal");
        bool alive;
        try
        {
            alive = procs.Any(p => {
                var cmd = W.CommandLineOf((uint)p.Id) ?? "";
                return SdMatchesProfile(cmd,dir) && cmd.Contains("--remote-debugging-port=",StringComparison.Ordinal);
            });
        }
        finally { foreach (var p in procs) p.Dispose(); }
        if(!alive){log("signal desktop wake skipped: no running instance");return;}
        // The official single-instance handler restores its own tray renderer.
        using var request=System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(exe){
            UseShellExecute=false,ArgumentList={"--user-data-dir="+dir}
        });
    }
    // A tray renderer can keep its whole DOM while Electron has detached the view.
    // Ask the original instance to show itself before stripping its window chrome.
    static async Task<nint> SdRestoreWindow(string exe,string dir,uint pid,Func<bool> current)
    {
        if(!current())return 0;
        SdWake(exe,dir);
        nint last=0;
        int stable=0;
        for(int i=0;i<36 && current();i++){
            await sleep(300);
            if(!current())return 0;
            var live=win32.mainWindowOf(pid,true);
            // Signal can restore the renderer while its HWND is still hidden.
            // Only show the verified account's unowned window after the official wake request.
            if((i==5||i==18)&&live!=0&&W.Pid(live)==pid&&!W.IsHungAppWindow(live)&&
                (!W.IsWindowVisible(live)||W.IsIconic(live))){
                W.ShowWindowAsync(live,W.SW.SHOWNOACTIVATE);
                continue;
            }
            if(live==0||!W.IsWindowVisible(live)||W.IsIconic(live)||W.IsHungAppWindow(live)||!W.GetClientRect(live,out var rc)||rc.right<100||rc.bottom<100){
                stable=0;continue;
            }
            stable=last==live?stable+1:1;
            last=live;
            if(stable>=3)return live;
        }
        return 0;
    }
    // The tray may show a parked HWND even after ShowWindow(HIDE). Keep its surface
    // empty until placement installs the selected tab's rounded region again.
    static void SdMask(Tab t)
    {
        if(!t.OwnsWindow||sdChanging.Contains(t.key)||!responsive(t.hwnd,25))return;
        var region=W.CreateRectRgn(0,0,0,0);
        if(region==0)return;
        if(W.SetWindowRgn(t.hwnd,region,false)==0)W.DeleteObject(region);
        else t.clipKey="sd-hidden";
    }
    // Watch only the embedded main HWND. Ignore the previous selection's
    // asynchronous hide, auxiliary notification windows and released accounts.
    static bool SdRouteTray(Tab t)
    {
        if(t.type!=SdType||quitting||!tabs.Contains(t)||!t.OwnsWindow||sdChanging.Contains(t.key))return false;
        if(activeTab()==t&&!away()){t.signalTrayArmed=false;return false;}
        if((win32.style(t.hwnd)&WS_VISIBLE)==0){
            t.signalTrayArmed=t.wantShown==false&&!overlay&&!themeSyncBusy;
            return false;
        }
        if(!t.signalTrayArmed||overlay||themeSyncBusy||hostGesture||W.IsIconic(t.hwnd))return false;
        t.signalTrayArmed=false;
        SdMask(t);
        if(!workspaceTray.Restore())return false;
        if(tabs.Contains(t)&&t.OwnsWindow&&!sdChanging.Contains(t.key)){
            select(t.id,true);
            log("signal tray selected");
            return true;
        }
        return false;
    }
    static bool SdHideBackground(Tab t,Tab selected)
    {
        if(t.type!=SdType||t==selected||!t.OwnsWindow||sdChanging.Contains(t.key)||!W.IsWindowVisible(t.hwnd))return false;
        SdMask(t);
        t.wantShown=false;
        handoffForegroundToHost(t.hwnd);
        W.ShowWindowAsync(t.hwnd,W.SW.HIDE);
        return true;
    }
    static async Task SdRecoverTray(Tab t)
    {
        var epoch=selectionEpoch;
        bool Current()=>!quitting&&!hostGesture&&!overlay&&!themeSyncBusy&&!away()&&!awaitingHostRect&&
            activeTab()==t&&t.OwnsWindow&&!t.parked&&!t.deferred&&!sdChanging.Contains(t.key)&&selectionEpoch==epoch;
        if(!Current()||t.signalRecovering)return;
        t.signalRecovering=true;
        try{
            if(t.signalWake!=null&&Now>=t.signalWakeAfter){
                t.signalWakeAfter=Now+4000;
                await t.signalWake();
                await sleep(350);
            }
        }catch(Exception e){log("signal tray restore",e.GetType().Name);}
        finally{
            t.signalRecovering=false;
            if(Current()){
                if(W.IsIconic(t.hwnd))W.ShowWindowAsync(t.hwnd,W.SW.SHOWNOACTIVATE);
                t.clipKey="";t.settled=false;t.wantShown=false;
                layout();
                W.InvalidateRect(t.hwnd,0,false);
            }else if(t!=activeTab())SdHideBackground(t,activeTab());
        }
    }
    static async Task<bool> SdContent(PatchPage page)
    {
        try{return J.IsTrue(J.At(await patchEval(page,"(()=>{const root=document.querySelector('#app-container');return !!root&&root.clientHeight>0&&!!(root.innerText.trim()||[...root.querySelectorAll('button,[contenteditable=true],canvas,video')].some(n=>n.getClientRects().length));})()",1600),"result","value"));}
        catch{return false;}
    }
    static async Task SdLaunchSelected()
    {
        foreach(var key in config.autoLaunch.Keys.Where(SdValidShortcut).ToArray()){
            if(quitting||lightStartup)return;
            while(appLock.Locked&&!quitting)await sleep(300);
            if(quitting)return;
            if(config.autoLaunch.GetValueOrDefault(key)&&SdProfiles?[key]!=null)
                await SdOpen(key,autoStart:true);
        }
    }
    static async Task SdOpen(string key,bool background=false,bool autoStart=false)
    {
        if(quitting||SdProfiles?[key]==null)return;
        if(sdChanging.Contains(key)){
            if(!background&&!autoStart)toast("此账号的桌面窗口正在切换，请稍后重试。","warn");
            return;
        }
        var open=tabs.FirstOrDefault(t=>t.key==key);
        bool manual=!background&&!autoStart;
        if(open!=null&&open.OwnsWindow){if(manual)select(open.id,true);return;}
        if(open!=null)vanish(open);
        if(sdLaunches.TryGetValue(key,out var pendingLaunch)){
            if(manual)pendingLaunch.Select(++selectionEpoch);
            return;
        }
        var intent=new SdLaunchIntent(manual?++selectionEpoch:selectionEpoch,background,autoStart);
        sdLaunches.Add(key,intent);
        push();
        PatchPage link=null;
        try{
            var state=background?await signalPanelCall("/api/desktop-state"):await SdState();
            var exe=J.Str(state,"signal");
            JsonNode Find()=>J.Items(state["accounts"]).SingleOrDefault(a=>SdIdentity(a)==key);
            var row=Find()??throw new Exception("找不到原账号，未重新创建。请从加号重新选择。");
            var name=J.Str(row,"name");
            if(!File.Exists(exe))throw new Exception("未找到 Signal.exe。请先打开一次官方 Signal，再点击账号重试。");
            // The web bridge is optional. Only the verified native owner can supply a window.
            bool reuse=J.IsTrue(row["running"]);
            bool requested=false;
            uint pid=0; nint hwnd=0; string endpoint=null;
            for(int i=0;i<65&&!quitting;i++){
                if(i!=0)await sleep(1200);
                if(quitting||SdProfiles?[key]==null)return;
                pid=await Task.Run(()=>SdOwner(row,exe));
                if(pid==0){
                    if(!intent.Background&&!requested){
                        var reply=await signalPanelCall("/api/desktop-start","POST",new {
                            name,dataDir=J.Str(row,"dataDir"),cdpPort=(int)J.N0(row,"cdpPort"),restartOwned=!intent.Background
                        });
                        log("signal desktop step","start requested",name,"reply",J.Str(reply,"error")??(J.IsTrue(reply?["pending"])?"pending":"ok"));
                        if(!string.IsNullOrWhiteSpace(J.Str(reply,"error")))throw new Exception(J.Str(reply,"error"));
                        if(reply?["pending"]==null)throw new Exception("信号账号面板版本不匹配，请重启指挥舱。");
                        requested=!J.IsTrue(reply["pending"]);
                    }
                    continue;
                }
                hwnd=win32.mainWindowOf(pid,true);
                if(i%5==0)log("signal desktop step","owner",name,"pid",pid,"port",SdPort(row),"window",hwnd!=0,"hung",hwnd!=0&&W.IsHungAppWindow(hwnd));
                if(hwnd==0||W.IsHungAppWindow(hwnd))continue;
                int port=SdPort(row);
                if(port==0)continue;
                var targets=await intent.ReadTargets(()=>readLocal(port,"/json/list"));
                if(targets==null)continue;
                var target=J.Items(targets).SingleOrDefault(n=>J.Str(n,"type")=="page"&&SdUrl(J.Str(n,"url")));
                if(target==null)continue;
                if(!Uri.TryCreate(J.Str(target,"webSocketDebuggerUrl"),UriKind.Absolute,out var ws)||ws.Scheme!="ws"||ws.Host!="127.0.0.1"||ws.Port!=port||!ws.AbsolutePath.StartsWith("/devtools/page/"))break;
                endpoint=ws.AbsoluteUri;log("signal desktop step","renderer found",name,"port",port);break;
            }
            if(quitting)return;
            if(endpoint==null)log("signal desktop step","gave up",name,"pid",pid,"port",SdPort(row),"window",hwnd!=0,"requested",requested);
            if(endpoint==null||SdProfiles?[key]==null||W.Pid(hwnd)!=pid||tabs.Any(t=>t.hwnd==hwnd))throw new Exception("无法确认此账号的官方 Signal 窗口，未接管。请检查账号启动状态和其他翻译器是否占用该实例。");
            var c=await Cdp.ForWebSocket(endpoint);
            link=new PatchPage{cdp=c,label="bt_sd_"+Guid.NewGuid().ToString("N"),sid=null};
            sdLinks[key]=link;
            if(await Task.Run(()=>SdOwner(row,exe))!=pid)throw new Exception("信号版本正在切换，请稍后再试。");
            // 绿色模式（BT_SD_GREEN_V1）：只放嵌入要用的最小脚本（报到、心跳、当前会话），不放翻译、发送前检查等
            link.green=greenFor(key);
            var source=await Task.Run(()=>GuardClient.ReadAsset(PATCH_DIR,link.green?4:3));
            await c.Send("Page.enable",new {});
            var id=await c.Send("Page.addScriptToEvaluateOnNewDocument",new {source,worldName=link.label,runImmediately=true},10000);
            link.isoId=J.Str(id,"identifier");
            Js.Fire(SdPump(key,link,source));
            var deadline=Now+18000;
            while(!quitting&&Now<deadline&&!c.Closed&&(!link.chat||!await SdReady(link)))await sleep(250);
            if(quitting||!link.chat||!await SdReady(link)||W.Pid(hwnd)!=pid||!W.IsWindow(hwnd))throw new Exception("桌面端补丁未就绪，没有嵌入。请重新加载桌面端补丁。");
            bool hidden=!W.IsWindowVisible(hwnd)||W.IsIconic(hwnd);
            bool content=await SdContent(link);
            log("signal desktop attach","reuse",reuse,"hidden",hidden,"content",content,"green",link.green);
            if((!intent.Background && reuse) || !content || hidden){
                bool Current()=>!quitting&&!c.Closed&&selectionEpoch==intent.Epoch&&SdProfiles?[key]!=null&&
                    (!intent.Background||(activeTab()==null&&!away()&&(W.GetForegroundWindow()==hostHwnd||W.Pid(W.GetForegroundWindow())==pid)));
                if((intent.Background&&W.GetForegroundWindow()!=hostHwnd)||!Current()||await Task.Run(()=>SdOwner(row,exe))!=pid||W.Pid(hwnd)!=pid)return;
                var restored=await SdRestoreWindow(exe,J.Str(row,"dataDir"),pid,Current);
                if(!Current())return;
                if(restored==0)throw new Exception("未能恢复原信号窗口，已保留账号，请重新加载桌面端补丁。");
                log("signal desktop restored","changed",restored!=hwnd);
                hwnd=restored;
                int consecutive=0;
                for(int i=0;i<36&&Current();i++){
                    consecutive=await SdContent(link)?consecutive+1:0;
                    if(consecutive>=2)break;
                    await sleep(350);
                }
                if(!Current())return;
                if(consecutive<2)throw new Exception("信号桌面端内容尚未恢复，请稍后重试。");
            }
            if(quitting||!await SdContent(link)||!await SdReady(link)||!link.chat||W.Pid(hwnd)!=pid||!W.IsWindowVisible(hwnd)||W.IsIconic(hwnd)||tabs.Any(t=>t.hwnd==hwnd)||await Task.Run(()=>SdOwner(row,exe))!=pid)
                throw new Exception("信号桌面端还没有显示内容，请稍后重试。");
            var p=new Tab{key=key,type=SdType,name="信号桌面端 · "+name,pid=pid,selectionEpoch=intent.Epoch,quiet=intent.Quiet};
            addTab(p,hwnd);
            var tab=tabs.Single(t=>t.key==key&&t.hwnd==hwnd);
            tab.signalWebPort=(int)J.N0(row,"webPort");
            tab.signalProfilePort=(int)J.N0(row,"cdpPort");
            var attached=link;
            tab.signalWake=async ()=>{
                if(await Task.Run(()=>SdOwner(row,exe))==tab.windowPid&&tab.OwnsWindow&&SdAlive(key,attached)&&
                   activeTab()==tab&&!sdChanging.Contains(key)&&!overlay&&!away()&&!themeSyncBusy&&
                   (!W.IsWindowVisible(tab.hwnd)||W.IsIconic(tab.hwnd)))
                    SdWake(exe,J.Str(row,"dataDir"));
            };
            queueUnread(tab);
            Js.Fire(SdTheme(key,link));
            Js.Fire(SdWatch(tab,link));
            link=null;
        }catch(Exception e){log("signal desktop failed",e.GetType().Name,e.Message);if(!intent.Background)alertAction("Signal 桌面端未打开", Friendly.HasChinese(e.Message)?e.Message:"信号桌面端暂不可用，请检查账号面板中的启动状态。", intent.Quiet);}
        finally{if(link!=null)await SdDisconnect(key,link);sdLaunches.Remove(key);push();}
    }
    // Signal 的主题接口和 Quill 绑定都受 contextIsolation 隔离。复用主题同步时的环境列表，
    // 发送核对只认补丁所在帧唯一的 Electron 预加载环境，避免选到旧补丁或子帧。
    static void SdApplyThemeAll(){foreach(var (key,p) in sdLinks.ToList())Js.Fire(SdTheme(key,p));}
    static int SdEditorWorld(IEnumerable<(int id,bool main,string frame,bool electron)> worlds,int patch)
    {
        var frame=worlds.FirstOrDefault(w=>w.id==patch).frame;
        if(string.IsNullOrEmpty(frame))return 0;
        var candidates=worlds.Where(w=>w.frame==frame && !w.main && w.electron && w.id!=patch)
            .Select(w=>w.id).Distinct().ToArray();
        return candidates.Length==1?candidates[0]:0;
    }
    static async Task SdTheme(string key,PatchPage p)
    {
        if(!SdAlive(key,p))return;
        string want=themeValue();
        int patch=p.ctx;
        var ctxs=new List<(int id,bool main,string frame,bool electron)>();
        var off=p.cdp.On(j=>{
            if(J.Str(j,"method")!="Runtime.executionContextCreated")return;
            var c=J.At(j,"params","context");
            int id=(int)J.N0(c,"id");
            bool electron=J.S(c,"name")==SignalBridge.CdpClient.ElectronWorld && J.Str(J.At(c,"auxData","type"))=="isolated";
            if(id>0)lock(ctxs)ctxs.Add((id,J.IsTrue(J.At(c,"auxData","isDefault")),J.Str(J.At(c,"auxData","frameId")),electron));
        });
        try{await p.cdp.Send("Runtime.enable",new{},5000);await sleep(200);}
        catch(Exception e){log("signal desktop theme","enable",e.Message);}
        finally{off();try{await p.cdp.Send("Runtime.disable",new{},3000);}catch{}}
        string js="(async()=>{const E=globalThis.Events;if(!E||typeof E.setThemeSetting!=='function')return 'no-api';let cur='';try{cur=await E.getThemeSetting();}catch{}"+
            "if(cur==='"+want+"')return 'same';await E.setThemeSetting('"+want+"');try{globalThis.reduxActions?.user?.userChanged?.({theme:'"+want+"'});}catch{}return 'set from '+cur;})()";
        if(!SdAlive(key,p)||patch!=p.ctx)return;
        List<(int id,bool main,string frame,bool electron)> list;lock(ctxs)list=ctxs.OrderBy(c=>c.main).ToList();
        if(!p.green)p.signalEditorContext=SdEditorWorld(list,patch);
        p.signalWorlds=list.Select(x=>x.id).Where(id=>id!=p.ctx).Distinct().ToArray();
        foreach(var (id,_,_,_) in list){
            if(!SdAlive(key,p))return;
            try{
                var r=await p.cdp.Send("Runtime.evaluate",new{contextId=id,expression=js,awaitPromise=true,returnByValue=true},5000);
                var v=J.Str(J.At(r,"result","value"));
                if(v==null||v=="no-api")continue;
                if(v!="same")log("signal desktop theme",want,v);
                return;
            }catch{}
        }
        log("signal desktop theme","no settings api",list.Count);
    }
    static bool SdAlive(string key,PatchPage p)=>sdLinks.GetValueOrDefault(key)==p&&!p.cdp.Closed&&!quitting;
    static async Task SdPump(string key,PatchPage p,string source)
    {
        int failures=0, confirmedContext=0;
        string confirmedLoader=null;
        while(SdAlive(key,p)){
            try{
                var tree=await p.cdp.Send("Page.getFrameTree",new {},3000);
                var f=J.At(tree,"frameTree","frame");
                if(!SdAlive(key,p))return;
                if(!SdUrl(J.Str(f,"url"))){p.ctx=0;p.chat=false;return;}
                string loader=J.Str(f,"loaderId");
                var world=await p.cdp.Send("Page.createIsolatedWorld",new {frameId=J.Str(f,"id"),worldName=p.label},4000);
                int ctx=(int)J.N0(world,"executionContextId");
                if(!SdAlive(key,p))return;
                if(ctx<=0)throw new InvalidOperationException("context");
                p.ctx=ctx;
                var init=await patchEval(p,source);
                if(!SdAlive(key,p))return;
                if(init["exceptionDetails"]!=null)throw new InvalidOperationException("init");
                // A renderer reload replaces both the patch and Electron worlds.
                if(failures>0 && !p.green)Js.Fire(SdTheme(key,p));
                // Green mode has a separate minimal pump without handshake replay.
                if(p.green && ctx==confirmedContext && !string.IsNullOrEmpty(loader) && loader==confirmedLoader)
                    p.chat=await SdReady(p,true);
                bool reconnect=!p.green;
                while(SdAlive(key,p)){
                    var r=await patchEval(p,reconnect?"__btPump(true)":"__btPump()",35000);
                    reconnect=false;
                    if(!SdAlive(key,p))return;
                    if(r["exceptionDetails"]!=null || J.At(r,"result","value") is not JsonArray)throw new InvalidOperationException("pump");
                    failures=0;
                    foreach(var m in J.Items(J.At(r,"result","value"))){
                        if(!SdAlive(key,p))return;
                        string op=J.Str(m,"op");
                        if(op=="hello"){confirmedContext=ctx;confirmedLoader=loader;}
                        if(op=="imeState" && p.ctx==ctx){p.composingUntil=J.IsTrue(J.At(m,"data","active"))?Now+15000:0;continue;}
                        if(op is "sdPeek" or "sdCopy" or "sdExport" or "sdAll")
                            Js.Fire(SdTranscript(key,p,ctx,m,op));
                        else if(op is "hello" or "checkDraft" or "verifyDraft" or "sharedReplies" or "storage.get" or "storage.set" or "storage.keys" or "storage.bytes" or "storage.remove" or "fetch" or "bubble" or "petTyping" or "listenStart" or "listenStop" or "listenStatus" or "listenCancel" or "listenInstall" or "dataInfo" or "railLayoutAll" or "replyDue" or "replyRead" or "sdTyping" or "googleTranslate")
                            Js.Fire(Js.Catch(handlePatchMessage(p,ctx,m),e=>log("desktop bridge",e.GetType().Name)));
                        else Js.Fire(patchReply(p,ctx,J.N0(m,"id"),false,JsonValue.Create("此操作不适用于信号桌面端")));
                    }
                }
            }catch(Exception e){
                if(!SdAlive(key,p))return;
                failures=Math.Min(failures+1,4);
                if(failures==1)log("Signal bridge recovery",e.GetType().Name);
            }
            p.ctx=0;p.chat=false;p.signalWorlds=Array.Empty<int>();
            await sleep(300 << Math.Max(0,failures-1));
        }
    }
    static async Task<bool> SdReady(PatchPage p,bool guardOnly=false)
    {
        try{return p.ctx>0&&J.IsTrue(J.At(await patchEval(p,guardOnly?"globalThis.__sdGate?.beat(true)===true":"globalThis.__sdGate?.beat()===true",1500),"result","value"));}catch{return false;}
    }
    // Electron's menu occupies client space. Measure the renderer after layout settles,
    // even when the user has hidden the menu or moved between displays.
    static async Task SdMeasureFrame(Tab t, PatchPage p)
    {
        bool Current()=>t.OwnsWindow && !t.parked && !t.deferred && activeTab()==t &&
            sdLinks.GetValueOrDefault(t.key)==p && W.IsWindowVisible(t.hwnd) && Now-t.placedAt>=VP_SETTLE_MS;
        if(!Current())return;
        try{
            var placed=t.placedAt;
            if(!W.GetClientRect(t.hwnd,out var cr)||cr.right<100||cr.bottom<100)return;
            var v=J.At(await patchEval(p,"({w:innerWidth*devicePixelRatio,h:innerHeight*devicePixelRatio,fs:!!document.fullscreenElement})",1200),"result","value");
            if(!Current()||placed!=t.placedAt||v==null||J.IsTrue(v["fs"])||Math.Abs(J.N0(v,"w")-cr.right)>3)return;
            var pt=new W.POINT();
            if(!W.GetClientRect(t.hwnd,out var after)||after.bottom!=cr.bottom||after.right!=cr.right||
               !W.ClientToScreen(t.hwnd,ref pt)||!W.GetWindowRect(t.hwnd,out var rect))return;
            if(BrowserRegion.SignalTop(pt.y-rect.top,cr.bottom,J.N0(v,"h"),W.GetDpiForWindow(t.hwnd)) is not int h)return;
            if(Math.Abs((t.topH??0)-h)<=1){t.topCand=null;return;}
            if(t.topCand!=h){t.topCand=h;return;}
            t.topH=h;t.topCand=null;t.clipKey="";t.settled=false;scheduleLayout();
        }catch{ /* Keep last good bounds while the renderer restarts. */ }
    }
    static EventWaitHandle SdTrayLease(Tab t)
    {
        try {return new EventWaitHandle(false,EventResetMode.ManualReset,@"Local\BeyondShell.Signal."+t.windowPid);}
        catch {return null;} // no badge if the session object is unavailable
    }
    static async Task SdWatch(Tab t,PatchPage p)
    {
        int misses=0;
        using var ownership=SdTrayLease(t);
        while(tabs.Contains(t)&&t.OwnsWindow&&sdLinks.GetValueOrDefault(t.key)==p&&!quitting){
            await sleep(950);
            bool ok=await SdReady(p,true);
            if(!tabs.Contains(t)||!t.OwnsWindow||sdLinks.GetValueOrDefault(t.key)!=p)return;
            if(!ok&&misses++==0){
                handoffForegroundToHost(t.hwnd);
                SdEnable(t.hwnd,false);
            }
            if(ok&&misses>0){misses=0;SdEnable(t.hwnd,true);}
            if(ok && !sdChanging.Contains(t.key)){
                await SdMeasureFrame(t,p);
                if(activeTab()==t && !quitting && !away() && !overlay && !awaitingHostRect && !themeSyncBusy &&
                   !hostGesture && !sdChanging.Contains(t.key) && t.OwnsWindow && sdLinks.GetValueOrDefault(t.key)==p &&
                   appLock?.Locked!=true && (t.pendingReveal ? Now-t.pendingRevealAt>1200 : t.clipKey=="sd-hidden" || !W.IsWindowVisible(t.hwnd)))layout();
            }
            if(ok && t==activeTab() && !sdChanging.Contains(t.key) && !t.signalSyncing && Now>=t.signalSyncAt){
                t.signalSyncAt=Now+4000;
                Js.Fire(SdFollowup(t,p));
            }
            if(misses>=8){
                toast("信号桌面端保护未就绪，已退出嵌入。账号资料已保留。","warn");
                await closeTab(t);return;
            }
        }
    }
    static async Task SdDisconnect(string key,PatchPage p)
    {
        if(sdLinks.GetValueOrDefault(key)==p)sdLinks.Remove(key);
        try{
            if(!p.cdp.Closed&&p.isoId!=null)await p.cdp.Send("Page.removeScriptToEvaluateOnNewDocument",new {identifier=p.isoId},1500);
            if(!p.cdp.Closed&&p.ctx>0)await patchEval(p,"globalThis.__sdGate?.stop()",1200);
        }catch{}finally{p.cdp.Close();}
    }
    static async Task SdRelease(Tab t,bool show)
    {
        if(!sdChanging.Add(t.key))return;
        try{
            if(t.OwnsWindow){
                handoffForegroundToHost(t.hwnd);
                SdEnable(t.hwnd,false);
                W.ShowWindowAsync(t.hwnd,0);
                unclip(t);
            }
            if(sdLinks.TryGetValue(t.key,out var p))await SdDisconnect(t.key,p);
            if(t.OwnsWindow){
                W.SetWindowRgn(t.hwnd,0,true);
                if(t.mode=="dock"||t.lifted)W.SetOwner(t.hwnd,0);
                win32.release(t.hwnd,t.style,t.exstyle,t.home,show);
                SdEnable(t.hwnd,true);
            }
            vanish(t);
        }finally{sdChanging.Remove(t.key);}
    }
    static async Task SdAction(string key,string op)
    {
        if(!SdValidShortcut(key)||SdProfiles?[key]==null)return;
        if(op=="shortcut"){
            try{
                // 和网页端账号面板里的「桌面快捷方式」是同一个：直接打开官方 Signal 的这个多开账号，不经过指挥舱。
                // 由面板来建，文件名、图标、标记都和面板一致，面板换存储位置时也会一起更新。
                var state=await SdState();
                var row=J.Items(state["accounts"]).SingleOrDefault(a=>SdIdentity(a)==key)??throw new Exception("找不到这个账号，请刷新后重试。");
                var r=await signalPanelCall("/api/desktop-shortcut","POST",new{name=J.Str(row,"name")});
                if(!string.IsNullOrWhiteSpace(J.Str(r,"error")))throw new Exception(J.Str(r,"error"));
                toast("已添加到桌面："+J.Str(r,"fileName")+(J.IsTrue(r?["usesPanelProxy"])?"。这个账号在面板里设了代理，从桌面快捷方式打开时不走这个代理。":""),"ok");
            }catch(Exception e){toast("创建快捷方式失败："+Friendly.Why(e),"warn");}
            return;
        }
        if(op is not ("reload" or "hide" or "release" or "remove")||sdLaunches.ContainsKey(key)||sdChanging.Contains(key))return;
        var t=tabs.FirstOrDefault(t=>t.key==key&&t.type==SdType);
        if(t!=null)await SdRelease(t,op=="release");
        if(op=="remove"){SdProfiles.Remove(key);config.autoLaunch.Remove(key);config.mutedBrowsers.Remove(key);saveConfig();push();}
        if(op=="reload")await SdOpen(key);
    }
}
