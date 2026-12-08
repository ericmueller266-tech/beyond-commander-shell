using System.Net;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Diagnostics;

namespace BeyondShell;

// Read-only snapshots. No packets, DNS lookups, remote probes or uploaded telemetry.
internal static class ConnectionWatch
{
    // Check Point Research, Chasing the Silver Fox, Appendix B (2025);
    // Atos TRC SilverFox / ValleyRAT AnyDesk campaign (2026), §§8.3, 8.7.
    // Do NOT include legitimate tools or vulnerable signed drivers as malware.
    internal static readonly HashSet<string> Samples = new(StringComparer.OrdinalIgnoreCase) {
        "d24fffc34e45c168ea4498f51a7d9f7f074d469c8d4317e8e2205c33a99b5364",
        "fc97ad46767a45f4e59923f96d15ec5b680a33f580af7cc4e320fb9963933f26",
        "09587073acbfec909eea69aa49774b3fdaa681db9cec7cb20a4143050897c393",
        "2f0e34860194ccd232f7c8c27fefe44c96b63468e8581f93c38767725255f945",
        "57f37bc0519557cf3f4c375fd04900a4d5afb82e3b723c6b9d0f96dc08eea84d",
        "b26aecc21da159c0073ecde31cc292d87c8674af8c312776d2cc9827e5c1ad6a",
        "baccea051dc6bb1731fa2bc97c5e0cc2cd37463e83bf73a400451ad7ba00a543",
        "9e72b958b4ad9fdf64b6f12a89eb2bae80097a65dc8899732bce9dafda622148",
        "35ccb9c521c301e416a3ea0c0292ae93914fe165eb45f749c16de03a99f5fa8e",
        "5f23694d44850c1963b38d8eab638505d14c5605e9623fb98e9455795fa33321",
        "7c4bc7799e7d575484fed8a93d8f37ae99a2d295326264f10ad0f25073226f6a",
        "f6b020c05540600f07c9e6798905b1c26308883cf30708132a443851b5b17d56",
        "6b323b74d6b0ed21bedc8fa03efbf64d5e3921494b85f45e67ebd198619598e0",
        "5c53bf2f2f04ff84b67047d9f1b4dc2d818c133492491bdf4084da90d3cf8e80",
        "87d3e504615bb3d95e9972e2b49718d74c5accf7db5e85be648a623630736c1b",
        "12d72753c1e65457eeccf9957b4501e26397e28379eafc363440f6b81060d5f4",
        "ca3586dbe56a8300f9e34ce92becc58e12f4612c3d48a324136c50115f1cb23c",
        "46bdc4b9873bb502525c0960709fb4cbc2d8cb149d2ea1e656879b498dcd45d6",
        "47a1e7b50f9ee71a7388f1a23650baa0acda21bbf6a9d58f67cb0f614f4f1caf",
        "e9ad7f33ed4bee0d0cd08c297ef3f4b0488d14a6222013d41fff06caab6409fd",
        "9f21005f4ed540bab7fef22c748a118bf4d5dce8dbfa06225ce368fde590d976",
        "5b77e2ea183c6b47e298a55ea9cc90fb200bbaa011f5a8414872e3722f36e74c",
        "bbb06944a0e1bd2c4350862bc9cd53a565b39bd98c502885da180578725c34aa",
        "925b1de55de251fe9be38225f6a5da35812d664538c6db39964d6f2eb50a4045",
        "fdcc42854c6b941d46edd80e4dd822b82868dcb9fcc701e8e5c4f9d76ba97d71",
        "6c2ed047f4754050e5b61b8f2994b40f550cdd170305d42aa8134d8d470bb48d",
        "2f61b470a03ff24fcb3dd2ed7d3939102d8b6f285ed477c8443cf2d3c7706187",
        "998449bb0cf0036d5588b704b198e03040ff382a3e223f88222d886e9b2e66eb",
    };
    static readonly Dictionary<string,int[]> Servers = new() {
        ["47.239.197.97"]=[52116,52117],["8.217.38.238"]=[8888],
        ["156.234.58.194"]=[52110,52111],["156.241.144.66"]=[52139,52160],
        ["1.13.249.217"]=[9527,9528],["202.95.6.141"]=[5188],
        ["154.82.100.191"]=[443],["154.82.100.250"]=[443]
    };

    internal record Peer(uint pid,string ip,int port);
    internal record Row(string key,string file,string ip,int port,uint pid,string hash,int level,string reason,DateTime seen);
    internal record Snapshot(Row[] rows,bool partial,int uncheckedFiles,DateTime time);
    internal record Rule(string key,string file,string ip,int port,string label);
    sealed record Cached(long length,long modified,long tick,string hash);
    static readonly Dictionary<string,Cached> cache = new(StringComparer.Ordinal);
    static readonly object sync = new();
    static readonly string store = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"BeyondCommander","network-rules-v1.json");
    static Rule[] rules = [];
    static bool loaded, rulesError;
    static Task<Snapshot> pending;
    static readonly Dictionary<string,Row> recent = new();
    static volatile bool blocked;
    internal static bool Blocked => blocked;
    static Dictionary<string,DateTime> firstSeen=new();

    internal static (int,string) Rate(string hash,string file,string ip,int port,string exception)
    {
        if (Samples.Contains(hash)) return (4,"运行程序文件命中银狐相关恶意样本");
        if (Servers.TryGetValue(ip,out var ports))
            return ports.Contains(port) ? (3,"命中历史控制端 IP 与端口") : (2,"历史风险 IP，端口不同");
        if (exception!=null && hash!="") return (0,exception);
        if (file.Contains(@"\Temp\",StringComparison.OrdinalIgnoreCase) ||
            file.Contains(@"\Downloads\",StringComparison.OrdinalIgnoreCase))
            return (2,"临时或下载目录中的程序联网");
        return (1,string.IsNullOrEmpty(hash)?"未核实程序指纹":"未标记");
    }
    internal static string Key(string file,string hash,string ip,int port) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"{file}\n{hash}\n{ip}\n{port}")));

    [DllImport("iphlpapi.dll")] static extern uint GetExtendedTcpTable([Out] byte[] data,ref int size,bool sort,int af,int kind,int reserved);
    internal static Peer Parse(ReadOnlySpan<byte> row,bool v6)
    {
        int state=v6?48:0, address=v6?24:12, port=v6?44:16;
        if (BitConverter.ToUInt32(row.Slice(state))!=5) return null; // ESTABLISHED
        var ip=v6?new IPAddress(row.Slice(address,16),BitConverter.ToUInt32(row.Slice(40))):new IPAddress(row.Slice(address,4));
        if(ip.IsIPv4MappedToIPv6)ip=ip.MapToIPv4();
        return new Peer(BitConverter.ToUInt32(row.Slice(v6?52:20)),ip.ToString(),(row[port]<<8)|row[port+1]);
    }
    internal static bool Table(bool v6, HashSet<Peer> peers)
    {
        int size=0, stride=v6?56:24;
        byte[] buffer=null;
        for(int i=0;i<4;i++){
            uint err=GetExtendedTcpTable(buffer,ref size,false,v6?23:2,5,0);
            if(err==122 && size>0 && size<16*1024*1024){buffer=new byte[size+=4096];continue;}
            if(err!=0||buffer==null||size<4)return false;
            var n=BitConverter.ToUInt32(buffer,0);
            if(n>(buffer.Length-4)/stride)return false;
            for(int j=0;j<n;j++){
                var peer=Parse(buffer.AsSpan(4+j*stride,stride),v6);
                if(peer!=null)peers.Add(peer);
            }
            return true;
        }
        return false;
    }

    static string Fingerprint(string file,ref long budget,Stopwatch timer)
    {
        try{
            if(file.Length<4 || !char.IsAsciiLetter(file[0]) || file[1]!=':' || file[2]!='\\' ||
               new DriveInfo(file[..3]).DriveType!=DriveType.Fixed)return "";
            // Do not follow redirections to network shares or cloud-only files.
            for(string p=file;p!=null;p=Path.GetDirectoryName(p))
                if((File.GetAttributes(p)&(FileAttributes.ReparsePoint|FileAttributes.Offline))!=0)return "";
            var info=new FileInfo(file);
            long len=info.Length, modified=info.LastWriteTimeUtc.Ticks;
            if(cache.TryGetValue(file,out var old)&&old.length==len&&old.modified==modified&&Environment.TickCount64-old.tick<900000)
                return old.hash;
            if(len>budget || timer.ElapsedMilliseconds>1100)return "";
            budget-=len;
            using var stream=new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.Read|FileShare.Delete,65536,FileOptions.SequentialScan);
            if(stream.Length!=len)return "";
            var hash=Convert.ToHexString(SHA256.HashData(stream));
            if(cache.Count>2048)cache.Clear();
            cache[file]=new Cached(len,modified,Environment.TickCount64,hash);
            return hash;
        }catch{return "";}
    }

    static Snapshot Scan()
    {
        var peers=new HashSet<Peer>();
        bool complete=Table(false,peers)&Table(true,peers);
        Rule[] allowed;
        lock(sync){
            if(!loaded){
                loaded=true;
                try{
                    if(File.Exists(store)){
                        if(new FileInfo(store).Length>512000)throw new IOException();
                        rules=(JsonSerializer.Deserialize<Rule[]>(File.ReadAllText(store))??[])
                            .Where(r=>r?.key?.Length==64 && r.label is "自己的代理" or "超级眼管理端").Take(200).ToArray();
                    }
                }catch{rulesError=true;}
            }
            allowed=rules;
        }
        var images=new Dictionary<uint,string>();
        var hashes=new Dictionary<string,string>();
        long budget=256L*1024*1024;
        var timer=Stopwatch.StartNew();
        var rows=new Dictionary<string,Row>();
        var now=DateTime.UtcNow;
        var nextSeen=new Dictionary<string,DateTime>();
        foreach(var p in peers.OrderByDescending(p=>Servers.ContainsKey(p.ip))){
            if(!images.TryGetValue(p.pid,out var file))images[p.pid]=file=W.ProcessImage(p.pid);
            if(!hashes.TryGetValue(file,out var hash))hashes[file]=hash=Fingerprint(file,ref budget,timer);
            if(IPAddress.IsLoopback(IPAddress.Parse(p.ip)) && !Samples.Contains(hash))continue;
            string path=file==""?"无法识别程序 #"+p.pid:file;
            var key=Key(path,hash,p.ip,p.port);
            var (level,reason)=Rate(hash,path,p.ip,p.port,allowed.FirstOrDefault(r=>r.key==key)?.label);
            if(level==4)blocked=true;
            if(level==1 && p.port!=443 && p.port!=80){
                nextSeen[key]=firstSeen.GetValueOrDefault(key,now);
                if(now-nextSeen[key]>=TimeSpan.FromMinutes(1)){
                    level=2;reason="多次连接非网页常用端口，可能属于正常软件";
                }
            }
            rows[key]=new Row(key,path,p.ip,p.port,p.pid,hash,level,reason,now);
        }
        firstSeen=nextSeen;
        var live=rows.Values.OrderByDescending(x=>x.level).ToArray();
        lock(sync){
            foreach(var row in live.Where(x=>x.level>=2))recent[row.key]=row;
            foreach(var row in recent.Values.OrderByDescending(x=>x.level).ThenByDescending(x=>x.seen).Select((r,i)=>(r,i)).Where(x=>x.i>=500||now-x.r.seen>TimeSpan.FromHours(24)).ToArray())
                recent.Remove(row.r.key);
        }
        return new Snapshot(live.Take(1500).ToArray(),!complete||live.Length>1500,live.Count(x=>x.hash==""),now);
    }

    internal static async Task<Snapshot> Read()
    {
        Task<Snapshot> task;
        lock(sync){
            if(pending==null||pending.IsCompleted)pending=Task.Run(Scan);
            task=pending;
        }
        try{return await task.WaitAsync(TimeSpan.FromSeconds(4)).ConfigureAwait(false);}
        catch{return new Snapshot([],true,0,DateTime.UtcNow);}
    }
    internal static async Task<object> List()
    {
        var current=await Read();
        lock(sync)return new {current,rules,rulesError,history=recent.Values.OrderByDescending(x=>x.seen).ToArray()};
    }
    internal static async Task<object> Change(string key,string label)
    {
        if(key?.Length!=64 || label is not ("" or "自己的代理" or "超级眼管理端"))return false;
        var row=(await Read()).rows.FirstOrDefault(r=>r.key==key);
        if(label!="" && (row==null||row.hash==""||row.level>=3||Servers.ContainsKey(row.ip)))return false;
        if(label!="" && BrandDialog.Show($"请向管理员核对程序、IP 和端口。仅此组合标记为「{label}」。\n\n{row.file}\n{row.ip} · {row.port}\n\n确认是你信任的连接？",
            "核对网络例外",MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)!=DialogResult.Yes)return false;
        lock(sync){
            var next=rules.Where(r=>r.key!=key).ToList();
            if(label!="")next.Add(new Rule(key,row.file,row.ip,row.port,label));
            if(next.Count>200||rulesError)return false;
            try{
                Directory.CreateDirectory(Path.GetDirectoryName(store));
                var tmp=store+"."+Guid.NewGuid().ToString("N");
                File.WriteAllText(tmp,JsonSerializer.Serialize(next));File.Move(tmp,store,true);
                rules=next.ToArray();recent.Remove(key);return true;
            }catch{return false;}
        }
    }

    static readonly HashSet<string> notified=new();
    static bool polling,partialShown;
    static string Describe(Row row)=>$"{row.reason}\n程序 {Path.GetFileName(row.file)}\n对端 {row.ip} · 端口 {row.port}";
    static bool Warn(Row risk,bool startup)
    {
        if(risk.level==4)blocked=true;
        var advice=risk.level==4?"请立即断网，停止登录，用可信手机解除这台电脑的关联，联系管理员取证。"+(RiskConsent.Current.Accepted(true)?"你已选择仅本次带风险使用。":"已暂停新开工作区，现有连接未自动断开。")
            :"历史地址可能已换人使用，不能单凭此项确认中毒。先别登录，请管理员核查。";
        Log.Write("network-risk",DateTimeOffset.UtcNow.ToString("O"),risk.level==4?"sample":"endpoint");
        bool confirm=startup&&!Blocked;
        var answer=BrandDialog.Show(Describe(risk)+"\n\n"+advice+(confirm?"\n\n核实后才可继续，可能自动登录已保存的账号。":""),
            "外部连接风险",confirm?MessageBoxButtons.YesNo:MessageBoxButtons.OK,MessageBoxIcon.Warning,
            confirm?MessageBoxDefaultButton.Button2:MessageBoxDefaultButton.Button1,confirm?["已核实，继续","退出"]:null);
        return confirm && answer==DialogResult.Yes;
    }
    internal static bool BeforeAccounts(bool unified=false, bool allowIncomplete=false)=>Task.Run(async()=>{
        var s=await Read();
        if(unified)return (allowIncomplete||!s.partial)&&!Blocked&&!s.rows.Any(r=>r.level>=3);
        foreach(var row in s.rows.Where(r=>r.level>=3)){
            if(row.level==3 && notified.Contains(row.key))continue;
            notified.Add(row.key);
            if(!Warn(row,true))return false;
        }
        if(Blocked)return false;
        if(!s.partial||unified)return true;
        partialShown=true;
        return BrandDialog.Show("网络连接检查不完整。请先别登录，核实后再继续。继续可能自动登录已保存的账号。",
            "无法核实网络连接",MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2,
            ["已核实，继续","退出"])==DialogResult.Yes;
    }).GetAwaiter().GetResult();

    internal static async Task Poll(Action<string> hint, Func<bool> locked)
    {
        if(polling)return;
        polling=true;
        try{
            var s=await Read();
            if(locked())return;
            if(s.partial&&!partialShown)hint("网络检查不完整，请在设置中核查外部连接。");
            partialShown=s.partial;
            Row[] alerts;
            lock(sync) alerts=recent.Values.Where(r=>!notified.Contains(r.key)).OrderByDescending(r=>r.level).ToArray();
            if(alerts.Length==0)return;
            if(notified.Count>2048)notified.Clear();
            foreach(var row in alerts)notified.Add(row.key);
            if(alerts[0].level>=3) Warn(alerts[0],false);
            else hint("发现需要核实的连接。请查看设置 → 电脑安全 → 外部连接。");
        }finally{polling=false;}
    }
}
