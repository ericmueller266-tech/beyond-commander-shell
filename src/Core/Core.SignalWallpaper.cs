using System.Text.Json.Nodes;

namespace BeyondShell;

internal static partial class Core
{
    sealed record WallpaperFrame(string Stamp,string Image,int Opacity,double Width,double Height,double Left,double Top);
    static WallpaperFrame signalFrame;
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

    static bool SetSignalWallpaper(A args)
    {
        string image=args.Str(0);
        const string prefix="data:image/webp;base64,";
        if (image.Length!=0 && (image.Length>6000000 || !image.StartsWith(prefix,StringComparison.Ordinal)
            || !System.Buffers.Text.Base64.IsValid(image.AsSpan(prefix.Length)))) return false;
        if (image.Length==0 && signalFrame==null) return true;
        signalFrame=new WallpaperFrame(Guid.NewGuid().ToString("N"),image,Math.Clamp(args.Int(1),32,88),
            Math.Clamp(args.N0(2),1,16),Math.Clamp(args.N0(3),1,16),Math.Clamp(args.N0(4),0,16),Math.Clamp(args.N0(5),0,16));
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
                new {value=frame.Width}, new {value=frame.Height}, new {value=frame.Left}, new {value=frame.Top}};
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
    function(stamp,image,opacity,w,h,x,y){
      if(this!==document || location.hostname!=='127.0.0.1' || !document.querySelector('#app #thread #messages'))return;
      const sheets=document.adoptedStyleSheets.filter(s=>!s.cockpitWall);
      if(image){
        const sheet=new CSSStyleSheet();
        sheet.cockpitWall=true;
        sheet.replaceSync(`
          :root { --cockpit-paper:#111c32 }
          :root[data-theme="light"] { --cockpit-paper:#edf4ff }
          html:root[data-theme], html:root[data-theme] body, :root body #app {
            background:url("${image}") ${-x*100}vw ${-y*100}vh / ${w*100}vw ${h*100}vh no-repeat fixed !important;
          }
          @media (min-width:820px) and (min-height:500px) {
            :root body #app {
              margin:10px 14px 14px 5px; width:calc(100vw - 19px); height:calc(100vh - 24px);
              box-sizing:border-box;border:1px solid rgba(255,255,255,.5);
              border-radius:16px;overflow:hidden;
              box-shadow:inset 0 1px 2px #ffffffab,0 4px 14px #192e6024;
            }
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
