using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;

namespace BeyondShell;

internal sealed class SecurityReport
{
    internal sealed class Part
    {
        public int inspected, missed, hashed, skipped;
        public bool complete;
        public readonly List<string> events=[];
    }
    internal readonly Dictionary<string,Part> parts=new();
    internal readonly Dictionary<string,HashSet<string>> files=new(StringComparer.OrdinalIgnoreCase);
    internal readonly List<string> hits=[];
    internal readonly List<string> warnings=[];
    internal int checkedFiles;
    string section="";
    public bool partial;
    public DateTime started=DateTime.Now;
    public string device="",network="";
    public bool high;
    public string Summary=>high ? "高风险 · 请先断网，不要登录" :
        warnings.Count>0 ? "有记录需要核实 · 请先别登录" :
        partial ? "排查未覆盖全部项目 · 请核实后再登录" : "本次未发现已知高风险线索";

    // Prevent control characters from forging lines in the local report.
    static string Clean(string s)=>new(s.Take(2048).Where(c=>!char.IsControl(c)&&
        System.Globalization.CharUnicodeInfo.GetUnicodeCategory(c)!=System.Globalization.UnicodeCategory.Format).ToArray());

    internal void Add(string kind,string value)
    {
        if(kind=="section"){
            section=Clean(value);parts.Add(section,new Part());return;
        }
        var p=parts[section];
        switch(kind){
        case "file":
            if(!files.TryGetValue(value,out var groups)){
                if(files.Count>=50000){p.skipped++;partial=true;break;}
                files[value]=groups=new();
            }
            groups.Add(section);
            break;
        case "event":
            p.events.Add(Clean(value));break;
        case "count":
            var pair=value.Split(',');
            p.inspected=int.Parse(pair[0]);p.missed=int.Parse(pair[1]);p.complete=true;
            partial|=p.missed>0;
            break;
        default:throw new InvalidDataException();
        }
    }

    static string Digest(string path,CancellationToken stop,byte[] buffer)
    {
        if(path.Length<4 || !char.IsAsciiLetter(path[0]) || path[1]!=':' || path[2]!='\\' ||
           path.IndexOf(':',2)>=0 || path.Contains('/') || new DriveInfo(path[..3]).DriveType!=DriveType.Fixed) return null;
        string local=Path.GetFullPath(path);
        // Walk from the root down. Do not follow junctions, cloud files or UNC paths.
        string current=local[..3];
        foreach(var part in local[3..].Split('\\')){
            current=Path.Combine(current,part);
            if((File.GetAttributes(current)&(FileAttributes.ReparsePoint|FileAttributes.Offline))!=0)return null;
        }
        using var stream=new FileStream(local,FileMode.Open,FileAccess.Read,FileShare.Read|FileShare.Delete,65536,FileOptions.SequentialScan);
        using var sha=IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        while(true){
            stop.ThrowIfCancellationRequested();
            int n=stream.Read(buffer);
            if(n==0)break;
            sha.AppendData(buffer,0,n);
        }
        return Convert.ToHexString(sha.GetHashAndReset());
    }

    internal void CheckFiles(CancellationToken stop,Action<string> progress,Action hit)
    {
        var buffer=new byte[256*1024];
        var watch=Stopwatch.StartNew();long last=-500;
        int i=0;
        // Examine non-system and auto-start candidates before large collections of system DLLs.
        foreach(var pair in files.OrderBy(x=>x.Key.StartsWith(Environment.SystemDirectory+"\\",StringComparison.OrdinalIgnoreCase))){
            if(watch.ElapsedMilliseconds-last>=250){
                last=watch.ElapsedMilliseconds;
                progress($"比对文件指纹  {i} / {files.Count}");
            }
            i++;
            string hash=null;
            if(!stop.IsCancellationRequested){
                try{hash=Digest(pair.Key,stop,buffer);}
                catch(Exception ex) when(ex is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException or OperationCanceledException){}
            }
            if(hash==null){partial=true;foreach(var g in pair.Value)parts[g].skipped++;continue;}
            checkedFiles++;
            foreach(var g in pair.Value)parts[g].hashed++;
            if(!ConnectionWatch.Samples.Contains(hash))continue;
            high=true;hits.Add($"已知恶意文件 · {string.Join("、",pair.Value)}\n{Clean(pair.Key)}\nSHA-256  {hash}");
            hit();
        }
    }

    internal async Task Signals(Action hit)
    {
        var defenders=DeviceCheck.Query();
        var s=await ConnectionWatch.Read();
        int review=s.rows.Count(r=>r.level>=2);
        network=$"TCP 对端组合 {s.rows.Length}  ·  需核实 {review}  ·  未核实文件指纹 {s.uncheckedFiles}"+(s.partial?"  ·  连接表读取不完整":"");
        partial|=s.partial||s.uncheckedFiles>0;
        foreach(var row in s.rows.Where(r=>r.level>=3).Take(12)){
            var line=$"{row.reason} · {Clean(row.file)} · {row.ip} 端口 {row.port}";
            if(row.level==4){high=true;hits.Add(line);hit();}
            else warnings.Add(line);
        }
        var state=await defenders;
        device=state switch{
            DeviceCheck.State.NoActiveReport=>"实时防护开启，Defender 当前未报告活动威胁",
            DeviceCheck.State.Threat=>"Defender 报告了活动威胁",
            DeviceCheck.State.RecentAlert=>"Defender 近 24 小时有检测或处置失败记录",
            DeviceCheck.State.ProtectionOff=>"Defender 实时防护未开启，可能由其他杀毒软件接管",
            DeviceCheck.State.Stale=>"Defender 病毒库超过 7 天未更新",
            DeviceCheck.State.ScanDue=>"未核实近 7 天快速或完全扫描记录",
            _=>"无法确认 Defender 状态，可能缺少权限或已被其他防护接管"
        };
        partial|=state!=DeviceCheck.State.NoActiveReport;
        if(state==DeviceCheck.State.Threat||DeviceCheck.Blocked||ConnectionWatch.Blocked){
            high=true;hits.Add("本次运行发现过活动威胁或已知恶意样本。");hit();
        }
        if(state==DeviceCheck.State.RecentAlert)warnings.Add(device);
    }
    internal string Detail(bool privateDetails=true)
    {
        var b=new StringBuilder().AppendLine(Summary).AppendLine($"{started:yyyy-MM-dd HH:mm:ss} 本机时间").AppendLine(device).AppendLine(network);
        if(high)b.AppendLine("暂停新开工作区。现有会话未自动断开。请用可信手机解除涉事设备关联，联系管理员取证。");
        b.AppendLine("异常操作请先断网。用 Windows 安全中心或公司杀毒软件做完全扫描，查阅保护历史记录。");
        if(privateDetails)foreach(var line in hits.Take(40).Concat(warnings.Take(24)))b.AppendLine(line);
        b.AppendLine().AppendLine($"去重后校验 {checkedFiles} / {files.Count} 个文件 · 本地已知样本 {ConnectionWatch.Samples.Count} 个");
        foreach(var (name,p) in parts){
            b.AppendLine($"{name} · 枚举 {p.inspected} · 指纹 {p.hashed} · 未核实 {p.missed+p.skipped}"+(!p.complete?" · 未完成":""));
            if(privateDetails)foreach(var line in p.events.Take(15))b.AppendLine("   "+line);
            if(p.events.Count>15)b.AppendLine($"   共 {p.events.Count} 条，详情查看 Windows 事件查看器。");
        }
        b.AppendLine().AppendLine("日志范围为近 7 天。远程桌面记录、新装服务、历史 IP 都不能单独证明感染。");
        b.AppendLine("仅核对可访问的本地程序与模块。未分析内存、任务参数、快捷方式目标、其他用户或代理后的流量。未知样本及已清除的记录可能漏检。");
        return b.ToString();
    }
}
