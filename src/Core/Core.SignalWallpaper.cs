using System.Text.Json.Nodes;

namespace BeyondShell;

internal static partial class Core
{
    static string cardFrame;
    static Bitmap cardWallpaper;

    // The trusted shell WebView already decodes WebP. Keep one small, softly
    // blurred center crop for both kinds of cards, independent of theme.
    static async Task UpdateCardWallpaper(string frame)
    {
        cardWallpaper?.Dispose();
        cardWallpaper = null;
        RefreshNotificationCards();
        if (frame.Length == 0) return;
        try {
            var script = $$"""
                (async () => {
                  const img = new Image();
                  img.src = {{System.Text.Json.JsonSerializer.Serialize(frame)}};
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
            if (quitting || cardFrame != frame) return;
            string png = JsonNode.Parse(json)?["result"]?["value"]?.GetValue<string>();
            if (string.IsNullOrEmpty(png)) return;
            using var stream = new MemoryStream(Convert.FromBase64String(png));
            using var image = new Bitmap(stream);
            cardWallpaper = new Bitmap(image);
            RefreshNotificationCards();
        } catch (Exception e) { log("notification wallpaper unavailable", e.GetType().Name); }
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
        glassAlpha=args.IsTrue(1) ? (int)Math.Round(Math.Clamp(args.Int(2),65,95)*2.55) : 0;
        var current=activeTab();
        if(current!=null) current.glassRetryAt=0;
        ApplyGlass(current);
        if (cardFrame != image || (image.Length != 0 && cardWallpaper == null)) {
            cardFrame=image;
            Js.Fire(UpdateCardWallpaper(image));
        }
        return true;
    }

    sealed record PageBrand(string Stamp,string Logo,string Icon);
    static PageBrand pageBrand;
    static bool SetPageBrand(A args)
    {
        var logo=args.Str(0);
        var icon=args.Str(1);
        static bool Valid(string image) => image=="" || (image.Length<=2800000 &&
            System.Text.RegularExpressions.Regex.IsMatch(image,@"^data:image/(?:png|webp|jpeg|x-icon);base64,") &&
            System.Buffers.Text.Base64.IsValid(image.AsSpan(image.IndexOf(',')+1)));
        if(!Valid(logo)||!Valid(icon))return false;
        if((pageBrand?.Logo??"")==logo && (pageBrand?.Icon??"")==icon)return true;
        pageBrand=new PageBrand(Guid.NewGuid().ToString("N"),logo,icon);
        nextBrandCheck=nextNativeCheck=0;
        navSoon();
        return true;
    }
    static bool brandBusy;
    static string checkedTarget;
    static long nextBrandCheck;
    static int verifiedPort;
    static long verifyUntil;

    static long nextNativeCheck;
    static bool nativeCheckBusy;

    // When the user opts out of the shell's tab bar, discover visible managed
    // pages on the existing connection without changing the active tab.
    static async Task SyncNativePageBrand(Tab tab)
    {
        var connection=navConn(tab);
        if(tab==null || tab.ordinary || connection==null || connection.Closed || pageBrand==null ||
            nativeCheckBusy || Now<nextNativeCheck)return;
        nativeCheckBusy=true;nextNativeCheck=Now+3000;
        try {
            var pages=J.Get(await connection.Send("Target.getTargets",new {},2000),"targetInfos");
            foreach(var page in J.Items(pages).Where(navPage)){
                if(activeTab()!=tab || appLock.Locked || away())break;
                string url=J.S(page,"url");
                if(url!=HOME_URL && !url.StartsWith("http://127.0.0.1:",StringComparison.Ordinal))continue;
                await SyncPageBrand(tab,new JsonObject{["active"]=J.S(page,"targetId"),["url"]=url});
            }
        }catch{nextNativeCheck=Now+10000;}
        finally{nativeCheckBusy=false;}
    }

    // Send pixels only to the same live document that passed the checks. A navigation
    // invalidates its objectId, so a replacement document never receives the image.
    static async Task SyncPageBrand(Tab tab,JsonNode view)
    {
        var frame=pageBrand;
        string target=J.S(view,"active");
        if(frame==null || brandBusy || target=="" || (target==checkedTarget && Now<nextBrandCheck))return;
        bool home=J.S(view,"url")==HOME_URL;
        if(!Uri.TryCreate(J.S(view,"url"),UriKind.Absolute,out var url) || !home && (url.Scheme!="http" ||
           url.Host!="127.0.0.1" || url.Port<=1024 || url.Port==7790 || url.AbsolutePath!="/" || url.UserInfo!=""))return;
        var connection=navConn(tab);
        if(connection==null)return;
        brandBusy=true;checkedTarget=target;nextBrandCheck=Now+2500;
        string documentId=null;
        try {
            string match=home ? $"location.href==='{HOME_URL}' && document.querySelector('.brand img')" :
                $"location.origin==='http://127.0.0.1:{url.Port}' && location.pathname==='/' && document.querySelector('#app #thread #messages') && document.querySelector('#conversationList')";
            string probe=$"{match} && !document.hidden && document.documentElement.dataset.cockpitBrand!=='{frame.Stamp}' ? document : null";
            var state=await navCall(connection,target,"Runtime.evaluate",new {expression=probe},1800);
            documentId=J.Str(J.At(state,"result","objectId"));
            if(string.IsNullOrEmpty(documentId))return;
            if(!home && (verifiedPort!=url.Port || Now>=verifyUntil)){
                var panel=await signalPanelCall("/api/state");
                if(!J.Items(J.Get(panel,"accounts")).Any(a=>J.N0(a,"webPort")==url.Port && J.IsTrue(J.Get(a,"running")))){
                    nextBrandCheck=Now+15000;return;
                }
                verifiedPort=url.Port;verifyUntil=Now+30000;
            }
            if(activeTab()!=tab || (navWanted(tab) && tab.navActive!=target) || appLock.Locked || pageBrand!=frame)return;
            var arguments=new object[]{new {value=frame.Stamp},new {value=frame.Logo},new {value=frame.Icon}};
            await navCall(connection,target,"Runtime.callFunctionOn",new {
                objectId=documentId,functionDeclaration=ApplyPageBrand,arguments,returnByValue=true
            });
        }catch { nextBrandCheck=Now+8000; }
        finally {
            if(!string.IsNullOrEmpty(documentId)){
                try{await navCall(connection,target,"Runtime.releaseObject",new {objectId=documentId},1000);}catch{}
            }
            brandBusy=false;
        }
    }
    const string ApplyPageBrand = """
    function(stamp,logo,icon){
      if(this!==document)return;
      const home=location.href==='https://beyond-commander.invalid/home.html';
      if(!home && (location.hostname!=='127.0.0.1'||location.pathname!=='/'||!document.querySelector('#app #thread #messages')))return;
      const swap=(node,attr,value)=>{
        if(!node)return;
        if(node.dataset.originalBrand===undefined)node.dataset.originalBrand=node.getAttribute(attr);
        node.setAttribute(attr,value||node.dataset.originalBrand);
      };
      swap(document.querySelector('link[rel="icon"]'),'href',icon||logo);
      if(home)swap(document.querySelector('.brand img'),'src',logo);
      else for(const n of document.querySelectorAll('#emptyState .empty-logo,.sidebar-header .brand .logo,#bt-rail .bt-rail-brand')){
        if(logo)n.style.setProperty('background-image','url("'+logo+'")','important');
        else n.style.removeProperty('background-image');
      }
      document.documentElement.dataset.cockpitBrand=stamp;
    }
    """;
}
