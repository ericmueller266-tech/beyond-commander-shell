using System.Text.Json.Nodes;

namespace BeyondShell;

internal static partial class Core
{
    sealed record WallpaperFrame(string Stamp,string Image,int Opacity,double Width,double Height,double Left,double Top,double Aspect);
    static WallpaperFrame signalFrame;
    static Bitmap cardWallpaper;

    // The trusted shell WebView already decodes WebP. Keep one small, softly
    // blurred center crop for both kinds of cards, independent of theme.
    static async Task UpdateCardWallpaper(WallpaperFrame frame)
    {
        cardWallpaper?.Dispose();
        cardWallpaper = null;
        RefreshNotificationCards();
        if (frame.Image.Length == 0) return;
        try {
            var script = $$"""
                (async () => {
                  const img = new Image();
                  img.src = {{System.Text.Json.JsonSerializer.Serialize(frame.Image)}};
                  await img.decode();
                  const canvas = document.createElement('canvas');
                  const w = canvas.width = 720, h = canvas.height = 228;
                  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
                  const sw = w / scale, sh = h / scale;
                  const ctx = canvas.getContext('2d');
                  ctx.filter = 'blur(6px)';
                  ctx.drawImage(img, (img.naturalWidth-sw)/2, (img.naturalHeight-sh)/2, sw, sh, 0, 0, w, h);
                  return canvas.toDataURL().split(',')[1];
                })()
                """;
            var args = System.Text.Json.JsonSerializer.Serialize(new { expression = script, awaitPromise = true, returnByValue = true });
            var json = await mainWin.Web.CoreWebView2.CallDevToolsProtocolMethodAsync("Runtime.evaluate", args);
            if (quitting || signalFrame != frame) return;
            string png = JsonNode.Parse(json)?["result"]?["value"]?.GetValue<string>();
            if (string.IsNullOrEmpty(png)) return;
            using var stream = new MemoryStream(Convert.FromBase64String(png));
            using var image = new Bitmap(stream);
            cardWallpaper = new Bitmap(image);
            RefreshNotificationCards();
        } catch (Exception e) { log("notification wallpaper unavailable", e.GetType().Name); }
    }

    static bool wallBusy;
    static string checkedTarget;
    static long nextWallCheck;
    static int verifiedPort;
    static long verifyUntil;

    static long nextNativeCheck;
    static bool nativeCheckBusy;

    // When the user opts out of the shell's tab bar, discover visible Signal
    // pages on the existing connection without changing the active tab.
    static async Task SyncNativeSignalWallpaper(Tab tab)
    {
        var connection=navConn(tab);
        if(tab==null || tab.ordinary || connection==null || connection.Closed || signalFrame==null ||
            nativeCheckBusy || Now<nextNativeCheck)return;
        nativeCheckBusy=true;nextNativeCheck=Now+3000;
        try {
            var pages=J.Get(await connection.Send("Target.getTargets",new {},2000),"targetInfos");
            foreach(var page in J.Items(pages).Where(navPage)){
                if(activeTab()!=tab || appLock.Locked || away())break;
                string url=J.S(page,"url");
                if(!url.StartsWith("http://127.0.0.1:",StringComparison.Ordinal))continue;
                await SyncSignalWallpaper(tab,new JsonObject{["active"]=J.S(page,"targetId"),["url"]=url});
            }
        }catch{nextNativeCheck=Now+10000;}
        finally{nativeCheckBusy=false;}
    }

    // Only touch our own embedded windows. Never publish local wallpaper bytes to a site.
    static int glassAlpha;
    [System.Runtime.InteropServices.DllImport("user32.dll", SetLastError=true)]
    static extern bool SetLayeredWindowAttributes(nint hwnd, uint key, byte alpha, uint flags);
    static void ApplyGlass(Tab t)
    {
        if (t == null || t.type is not ("chrome" or "ads" or "bit" or SdType) ||
            !t.OwnsWindow || t.parked || t.deferred || t.liftBusy) return;
        nint h=t.hwnd;
        if (W.GetParent(h)!=hostHwnd && W.GetWindow(h,W.GW_OWNER)!=hostHwnd) return;
        long ex=W.ExStyle(h);
        bool applied=t.glassHandle==h && (ex & WS_EX_LAYERED)!=0;
        if (!applied && (glassAlpha==0 || (ex & WS_EX_LAYERED)!=0)) return;
        if (applied && t.glassAlpha==glassAlpha) return;
        if (Now<t.glassRetryAt) return;
        if (!responsive(h) || !t.OwnsWindow) { t.glassRetryAt=Now+1000; return; }
        if (glassAlpha!=0) {
            if (!applied) W.SetExStyle(h, ex | WS_EX_LAYERED);
            if (SetLayeredWindowAttributes(h,0,(byte)glassAlpha,2)) {
                t.glassHandle=h;t.glassAlpha=glassAlpha;return;
            }
            t.glassRetryAt=Now+15000;
            log("wallpaper alpha unavailable",t.type);
        }
        W.SetExStyle(h,ex & ~WS_EX_LAYERED);
        t.glassHandle=0;t.glassAlpha=0;
        W.InvalidateRect(h,0,false);
    }

    static bool SetSignalWallpaper(A args)
    {
        string image=args.Str(0);
        const string prefix="data:image/webp;base64,";
        if (image.Length!=0 && (image.Length>6000000 || !image.StartsWith(prefix,StringComparison.Ordinal)
            || !System.Buffers.Text.Base64.IsValid(image.AsSpan(prefix.Length)))) return false;
        glassAlpha=args.IsTrue(7) ? (int)Math.Round(Math.Clamp(args.Int(8),65,95)*2.55) : 0;
        var current=activeTab();
        if(current!=null) current.glassRetryAt=0;
        ApplyGlass(current);
        if (image.Length==0 && signalFrame==null) return true;
        var previous=signalFrame;
        signalFrame=new WallpaperFrame(Guid.NewGuid().ToString("N"),image,Math.Clamp(args.Int(1),32,88),
            Math.Clamp(args.N0(2),1,16),Math.Clamp(args.N0(3),1,16),Math.Clamp(args.N0(4),0,16),Math.Clamp(args.N0(5),0,16),
            args.N0(6) is > 0.05 and < 20 ? args.N0(6) : 0);   // 显示区域的高/宽：有了就全部按页面宽度换算，切回窗口时页面高度跳一下壁纸也不会被拉伸
        if (previous?.Image != image || (image.Length != 0 && cardWallpaper == null))
            Js.Fire(UpdateCardWallpaper(signalFrame));
        nextWallCheck=nextNativeCheck=0;
        navSoon();
        return true;
    }

    // Send pixels only to the same live document that passed the checks. A navigation
    // invalidates its objectId, so a replacement document never receives the image.
    static async Task SyncSignalWallpaper(Tab tab,JsonNode view)
    {
        var frame=signalFrame;
        string target=J.S(view,"active");
        if(frame==null || wallBusy || target=="" || (target==checkedTarget && Now<nextWallCheck))return;
        if(!Uri.TryCreate(J.S(view,"url"),UriKind.Absolute,out var url) || url.Scheme!="http" ||
           url.Host!="127.0.0.1" || url.Port<=1024 || url.Port==7790 || url.AbsolutePath!="/" || url.UserInfo!="")return;
        var connection=navConn(tab);
        if(connection==null)return;
        wallBusy=true;checkedTarget=target;nextWallCheck=Now+2500;
        string documentId=null;
        try {
            string probe=$"location.origin==='http://127.0.0.1:{url.Port}' && location.pathname==='/' && !document.hidden && document.querySelector('#app #thread #messages') && document.querySelector('#conversationList') && document.documentElement.dataset.cockpitWall!=='{frame.Stamp}' ? document : null";
            var state=await navCall(connection,target,"Runtime.evaluate",new {expression=probe},1800);
            documentId=J.Str(J.At(state,"result","objectId"));
            if(string.IsNullOrEmpty(documentId))return;
            if(verifiedPort!=url.Port || Now>=verifyUntil){
                var panel=await signalPanelCall("/api/state");
                if(!J.Items(J.Get(panel,"accounts")).Any(a=>J.N0(a,"webPort")==url.Port && J.IsTrue(J.Get(a,"running")))){
                    nextWallCheck=Now+15000;return;
                }
                verifiedPort=url.Port;verifyUntil=Now+30000;
            }
            if(activeTab()!=tab || (navWanted(tab) && tab.navActive!=target) || appLock.Locked || signalFrame!=frame)return;
            var arguments=new object[]{new {value=frame.Stamp}, new {value=frame.Image}, new {value=frame.Opacity},
                new {value=frame.Width}, new {value=frame.Height}, new {value=frame.Left}, new {value=frame.Top}, new {value=frame.Aspect}};
            await navCall(connection,target,"Runtime.callFunctionOn",new {
                objectId=documentId,functionDeclaration=ApplySignalWallpaper,arguments,returnByValue=true
            });
        }catch { nextWallCheck=Now+8000; }
        finally {
            if(!string.IsNullOrEmpty(documentId)){
                try{await navCall(connection,target,"Runtime.releaseObject",new {objectId=documentId},1000);}catch{}
            }
            wallBusy=false;
        }
    }

    const string ApplySignalWallpaper = """
    function(stamp,image,opacity,w,h,x,y,aspect){
      if(this!==document || location.hostname!=='127.0.0.1' || !document.querySelector('#app #thread #messages'))return;
      const sheets=document.adoptedStyleSheets.filter(s=>!s.cockpitWall);
      if(image){
        // 只按页面宽度（vw）换算并保持原比例：切回窗口那一下浏览器页面高度会短暂变化，按 vh 算壁纸就会被竖着拉伸（看起来像抖一下）
        const pos=aspect>0?`${-x*100}vw ${-y*aspect*100}vw`:`${-x*100}vw ${-y*100}vh`;
        const size=aspect>0?`${w*100}vw ${h*aspect*100}vw`:`${w*100}vw ${h*100}vh`;
        const sheet=new CSSStyleSheet();
        sheet.cockpitWall=true;
        sheet.replaceSync(`
          :root { --cockpit-paper:#111c32 }
          :root[data-theme="light"] { --cockpit-paper:#edf4ff }
          html:root[data-theme], html:root[data-theme] body, :root body #app {
            background:url("${image}") ${pos} / ${size} no-repeat fixed !important;
          }
          :root body #app {
            margin:0;width:100vw;height:100vh;box-sizing:border-box;
            border:none;border-radius:0;overflow:hidden;
          }
          :root body #app #thread {
            background:color-mix(in srgb,var(--cockpit-paper) ${opacity}%,transparent) !important;
          }
          :root body #app #thread :is(#messages,#messagesInner,#emptyState,#conversationView) {
            background:transparent !important;backdrop-filter:none !important;
          }
          :root body #app .sidebar {
            background:color-mix(in srgb,var(--cockpit-paper) ${Math.min(96,opacity+12)}%,transparent) !important;
            backdrop-filter:none !important;
          }
          :root body #app #thread :is(.thread-header,.composer),
          :root body #app .sidebar :is(.sidebar-header,#btSettingsFooter) {
            background:color-mix(in srgb,var(--cockpit-paper) 44%,transparent) !important;
            box-shadow:none !important;
            backdrop-filter:none !important;
          }
        `);
        sheets.push(sheet);
      }
      document.adoptedStyleSheets=sheets;
      document.documentElement.dataset.cockpitWall=stamp;
    }
    """;
}
