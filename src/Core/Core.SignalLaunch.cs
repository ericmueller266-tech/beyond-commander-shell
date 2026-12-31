using System.Text.Json.Nodes;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Security.Cryptography;
using System.Text;

namespace BeyondShell;

internal static partial class Core
{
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
}
