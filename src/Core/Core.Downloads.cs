using System.Text.Json.Nodes;

namespace BeyondShell;

internal static partial class Core
{
    internal static string DownloadFolder()
    {
        var path=config?.downloadFolder;
        if(!string.IsNullOrEmpty(path) && Path.IsPathFullyQualified(path) && Directory.Exists(path))return path;
        return DownloadFiles.WindowsDownloads();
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
            var target=await Task.Run(()=>DownloadFiles.DownloadLocation(item.Path));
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
            item.Path=await Task.Run(()=>DownloadFiles.FinishDownload(item.Folder,id,item.Name));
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
        var folder=reset?DownloadFiles.WindowsDownloads():path;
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
}
