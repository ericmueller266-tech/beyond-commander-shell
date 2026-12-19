using System.Diagnostics;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

internal static partial class Core
{
    sealed record ReleaseAsset(int Build,long Size,string Hash);
    static ReleaseAsset VerifiedAsset(JsonNode release)
    {
        int build=PublishedBuild(release);
        if(build<=0)return null;
        var asset=J.Items(release["assets"]).First(a=>J.S(a,"browser_download_url")==InstallerUrl(build)
            && J.S(a,"name")=="BeyondCommander-Setup.exe" && J.S(a,"state")=="uploaded" && J.N0(a,"size")>0);
        var digest=J.S(asset,"digest")??"";
        long size=(long)J.N0(asset,"size");
        if(size<=0||size>2_000_000_000||!Regex.IsMatch(digest,@"\Asha256:[0-9a-fA-F]{64}\z"))return null;
        return new(build,size,digest[7..]);
    }

    static string ReleaseCache=>Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"BeyondCommander","Updates");
    static string ReleaseMarker=>Path.Combine(ROOT,"uninstall","update-ready.txt");
    static string UpdateNotice(string seen)
    {
        var build=buildRun();
        if(build==""||appLock?.Locked==true)return "";
        try{
            if(!File.Exists(ReleaseMarker)||File.ReadAllText(ReleaseMarker).Trim()!="67.0."+build)return "";
            if(seen==build){File.Delete(ReleaseMarker);return "";}
            return build;
        }catch(Exception e){log("release notice",e.GetType().Name);return "";}
    }

    static async Task CleanUpdateCache()
    {
        if(!int.TryParse(buildRun(),out var build))return;
        // Inno's outer process can hold the installer open for a few seconds after restart.
        foreach(int delay in new[]{1500,4000,15000,45000}){
            await Task.Delay(delay);
            if(quitting)return;
            bool retry=false;
            try{
                if(!Directory.Exists(ReleaseCache))return;
                foreach(string path in Directory.EnumerateFiles(ReleaseCache,"setup-*")){
                    if(!OwnedUpdate(path,build))continue;
                    try{File.Delete(path);}catch(IOException){retry=true;}catch(UnauthorizedAccessException){retry=true;}
                }
            }catch(Exception e){log("release cleanup",e.GetType().Name);return;}
            if(!retry)return;
        }
    }
    static bool OwnedUpdate(string path,int build)
    {
        var m=Regex.Match(Path.GetFileName(path),@"\Asetup-([1-9][0-9]*)-[a-f0-9]{32}\.(exe|part)\z");
        return m.Success&&int.TryParse(m.Groups[1].Value,out var version)&&
            (version<=build||(path.EndsWith(".part")&&File.GetLastWriteTimeUtc(path)<DateTime.UtcNow.AddDays(-2)));
    }

    static string Receipt=>Path.Combine(ReleaseCache,"prepared.dat");
    static (ReleaseAsset asset,string path) Prepared()
    {
        try{
            var data=JsonNode.Parse(SecureFile.ReadText(Receipt,out bool plain));
            if(plain||J.S(data,"root")!=ROOT||!int.TryParse(buildRun(),out int current))return default;
            int build=(int)data["build"];
            string id=J.S(data,"id"),hash=J.S(data,"hash");
            if(build<=current||!Guid.TryParseExact(id,"N",out _)||!Regex.IsMatch(hash,@"\A[0-9A-Fa-f]{64}\z"))return default;
            var path=Path.Combine(ReleaseCache,$"setup-{build}-{id}.exe");
            if(File.Exists(path))return(new(build,(long)data["size"],hash),path);
        }catch(Exception){ }
        return default;
    }
    static object ReleaseState()
    {
        if(releaseCancel==null&&releaseProgress==idleState&&Prepared().asset is {} a)return new{phase="ready",build=a.Build};
        return releaseProgress;
    }
    static readonly object idleState=new{phase="idle"};
    static int installOnExit;
    internal static int AfterUpdateExit(int pid,int build)
    {
        try{
            try{
                using var parent=Process.GetProcessById(pid);
                if(!parent.WaitForExit(60000))throw new TimeoutException();
            }catch(ArgumentException){}
            var (asset,path)=Prepared();
            if(asset?.Build!=build)throw new InvalidDataException();
            using var file=File.OpenRead(path);
            VerifyRelease(file,asset,CancellationToken.None).GetAwaiter().GetResult();
            using var setup=Process.Start(SetupCommand(path,ROOT))??throw new IOException();
            return 0;
        }catch{
            MessageBox.Show("更新未启动。请重新打开指挥舱，再次检查更新。","指挥舱更新");
            return 1;
        }
    }
    static async Task<object> ConfirmRelease(string value)
    {
        var (asset,path)=Prepared();
        if(asset==null||value!=asset.Build.ToString()||releaseCancel!=null||installingRelease||quitting||appLock?.Locked==true)
            return new{phase="error",error="安装包不可用，请重新检查更新。"};
        installingRelease=true;
        try{
            using var file=File.OpenRead(path);
            await VerifyRelease(file,asset,CancellationToken.None);
            if(quitting||appLock?.Locked==true)throw new OperationCanceledException();
            installOnExit=asset.Build;
            releaseProgress=new{phase="install",build=asset.Build};
            Js.Fire(shutdown());
            return releaseProgress;
        }catch{
            installingRelease=false;
            return releaseProgress=new{phase="error",error="无法确认安装包，请解锁后重新检查更新。"};
        }
    }
    static CancellationTokenSource releaseCancel;
    static volatile object releaseProgress=idleState;
    static object BeginRelease(string value)
    {
        var asset=offeredRelease;
        if(releaseCancel!=null||installingRelease)return releaseProgress;
        if(asset==null||value!=asset.Build.ToString()||quitting||appLock?.Locked==true)
            return new{phase="error",error="请重新检查更新。"};
        releaseCancel=new CancellationTokenSource();
        releaseProgress=new{phase="download",build=asset.Build,bytes=0,total=asset.Size};
        Js.Fire(InstallRelease(asset,releaseCancel));
        return releaseProgress;
    }
    static bool CancelRelease()
    {
        if(releaseCancel==null||installingRelease)return false;
        releaseCancel.Cancel();
        return true;
    }
    static bool installingRelease;
    static async Task CopyRelease(Stream source,Stream output,ReleaseAsset asset,Action<long> report,CancellationToken ct)
    {
        byte[] buffer=new byte[131072];
        long bytes=0,last=0,reportedAt=Environment.TickCount64;
        while(true){
            int n=await source.ReadAsync(buffer.AsMemory(),ct).ConfigureAwait(false);
            if(n==0)break;
            bytes+=n;
            if(bytes>asset.Size)throw new InvalidDataException();
            await output.WriteAsync(buffer.AsMemory(0,n),ct).ConfigureAwait(false);
            long now=Environment.TickCount64;
            if(bytes==asset.Size || (bytes-last>=262144 && now-reportedAt>=100))
            {
                report(bytes); last=bytes; reportedAt=now;
            }
        }
        if(bytes!=asset.Size)throw new InvalidDataException();
    }
    static async Task VerifyRelease(Stream file,ReleaseAsset asset,CancellationToken ct)
    {
        if(file.Length!=asset.Size||!Convert.ToHexString(await SHA256.HashDataAsync(file,ct).ConfigureAwait(false))
            .Equals(asset.Hash,StringComparison.OrdinalIgnoreCase))throw new InvalidDataException();
    }
    static ProcessStartInfo SetupCommand(string exe,string directory)
    {
        var start=new ProcessStartInfo(exe){UseShellExecute=false,WorkingDirectory=directory};
        foreach(var arg in new[]{"/SILENT","/SP-","/NORESTART","/CLOSEAPPLICATIONS","/BTUPDATE","/DIR="+directory})
            start.ArgumentList.Add(arg);
        return start;
    }
    static async Task InstallRelease(ReleaseAsset asset,CancellationTokenSource user)
    {
        int build=asset.Build;
        string part=null,exe=null;
        try{
            Directory.CreateDirectory(ReleaseCache);
            var previous=Prepared();
            if(previous.asset==asset){
                try{
                    using var existing=File.OpenRead(previous.path);
                    await VerifyRelease(existing,asset,user.Token);
                    releaseProgress=new{phase="ready",build};return;
                }catch(InvalidDataException){}
            }
            string id=Guid.NewGuid().ToString("N");
            string prefix=Path.Combine(ReleaseCache,$"setup-{build}-{id}");
            part=prefix+".part";exe=prefix+".exe";
            using var timeout=CancellationTokenSource.CreateLinkedTokenSource(user.Token);
            timeout.CancelAfter(TimeSpan.FromMinutes(30));
            var ct=timeout.Token;
            using var req=new HttpRequestMessage(HttpMethod.Get,InstallerUrl(build));
            req.Headers.UserAgent.ParseAdd("BeyondCommander/67");
            using var response=await Task.Run(()=>httpNet.SendAsync(req,HttpCompletionOption.ResponseHeadersRead,ct),ct);
            response.EnsureSuccessStatusCode();
            if(response.RequestMessage?.RequestUri?.Scheme!="https"||
                response.Content.Headers.ContentLength is long length&&length!=asset.Size)throw new InvalidDataException();
            await using(var source=await response.Content.ReadAsStreamAsync(ct))
            await using(var output=new FileStream(part,FileMode.CreateNew,FileAccess.Write,FileShare.None,131072,true)){
                await CopyRelease(source,output,asset,bytes=>releaseProgress=new{phase="download",build,bytes,total=asset.Size},ct);
            }
            releaseProgress=new{phase="verify",build};
            File.Move(part,exe);
            using var file=new FileStream(exe,FileMode.Open,FileAccess.Read,FileShare.Read,131072,true);
            await VerifyRelease(file,asset,ct);
            ct.ThrowIfCancellationRequested();
            var receipt=SecureFile.Protect(System.Text.Json.JsonSerializer.Serialize(new{root=ROOT,build,id,size=asset.Size,hash=asset.Hash}));
            File.WriteAllBytes(part,receipt);
            File.Move(part,Receipt,true);
            exe=null; // Retain the verified file until installation or replacement.
            if(previous.path!=null)try{File.Delete(previous.path);}catch(IOException){}catch(UnauthorizedAccessException){}
            releaseProgress=new{phase="ready",build};
        }catch(OperationCanceledException){
            releaseProgress=user.IsCancellationRequested?new{phase="cancelled"}:new{phase="error",error="下载超时，请检查网络后重试。"};
        }catch(InvalidDataException){
            releaseProgress=new{phase="error",error="安装包校验失败，已停止安装。请重新检查更新。"};
        }catch(Exception e){
            log("release install",e.GetType().Name);
            releaseProgress=new{phase="error",error=installingRelease?"无法启动安装程序，请检查系统权限。":
                e is HttpRequestException?"无法下载新版，请检查 GitHub 连接后重试。":"下载未完成，请检查网络、磁盘空间和写入权限。"};
        }finally{
            foreach(var path in new[]{part,exe})if(path!=null)try{File.Delete(path);}catch(IOException){}catch(UnauthorizedAccessException){}
            installingRelease=false;releaseCancel=null;user.Dispose();
        }
    }
}
