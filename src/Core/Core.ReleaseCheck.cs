using System.Globalization;
using System.Net.Http;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

internal static partial class Core
{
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


    const string PublicRepo="ericmueller266-tech/beyond-commander-releases";
    // Manual downloads must also work when the release API is unreachable.
    // The installer still uses a pinned build, expected size and digest.
    const string LatestInstallerUrl="https://github.com/"+PublicRepo+"/releases/latest/download/BeyondCommander-Setup.exe";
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
}
