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
        public string limit;
        public readonly List<string> events=[];
    }
    internal readonly Dictionary<string,Part> parts=new();
    internal readonly Dictionary<string,HashSet<string>> files=new(StringComparer.OrdinalIgnoreCase);
    internal readonly List<string> hits=[];
    internal readonly List<string> warnings=[];
    internal readonly List<string> limits=[];
    DeviceCheck.State? protection;
    bool antivirusHealthy, networkRead, suspiciousActivity;
    internal string AdmissionIssue {
        get {
            if(high)return "发现高风险，请先断网处置。";
            if(limits.Count!=0 || !networkRead || parts.Count!=8 || parts.Values.Any(p=>!p.complete))
                return "关键排查未完成，请查看缺失项目并重新排查。";
            if(!parts.TryGetValue("运行进程",out var procs)||procs.hashed==0||
               !parts.TryGetValue("服务、服务 DLL 与驱动",out var services)||services.hashed==0)
                return "未能核对运行程序或系统服务的文件指纹，请联系管理员。";
            foreach(var name in new[]{"计划任务","注册表启动项与启动目录","已加载模块"})
                if(!parts.TryGetValue(name,out var part)||part.limit!=null||
                   (part.missed>0&&part.inspected==0))return name+"未能核实，请检查权限或系统组件。";
            if(!antivirusHealthy)return "还没有可核实的防护状态。请管理员恢复系统防护或配置 Windows 安全中心可识别的杀毒软件，完成扫描后重新排查。";
            if(suspiciousActivity || protection==DeviceCheck.State.RecentAlert)
                return "本次发现需要处置或进一步核实的风险，请联系管理员后重新排查。";
            return null;
        }
    }
    internal int checkedFiles;
    string section="";
    public bool partial;
    public DateTime started=DateTime.Now;
    public string device="",network="";
    public bool high;
    public string Summary=>high ? "高风险 · 请先断网，不要登录" :
        warnings.Count>0 ? "有记录需要核实 · 请先别登录" :
        antivirusHealthy && protection is (DeviceCheck.State.Unknown or DeviceCheck.State.ProtectionOff)
            ? "安全中心报告防护正常 · 部分排查记录需核实" :
        protection==DeviceCheck.State.ProtectionOff ? "Defender 实时防护未开启 · 请先核实电脑防护" :
        protection==DeviceCheck.State.Unknown ? "无法确认系统防护状态 · 请先核实再登录" :
        partial || limits.Count>0 ? "排查未覆盖全部项目 · 请核实后再登录" : "本次未发现已知高风险线索";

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
        case "limit":
            p.limit=Clean(value);partial=true;break;
        case "count":
            var pair=value.Split(',');
            p.inspected=int.Parse(pair[0]);p.missed=int.Parse(pair[1]);p.complete=true;
            partial|=p.missed>0;
            break;
        default:throw new InvalidDataException();
        }
    }

    internal void ReviewTemporaryPrograms(string tempDirectory)
    {
        if(string.IsNullOrWhiteSpace(tempDirectory)||!Path.IsPathFullyQualified(tempDirectory))return;
        var prefix=Path.TrimEndingDirectorySeparator(Path.GetFullPath(tempDirectory))+"\\";
        if(prefix.Length<=4)return;
        foreach(var (file,groups) in files){
            if(!groups.Contains("运行进程")||!groups.Overlaps(["注册表启动项与启动目录","计划任务","服务、服务 DLL 与驱动"]))continue;
            if(!file.StartsWith(prefix,StringComparison.OrdinalIgnoreCase))continue;
            try{
                if(!Path.GetFullPath(file).StartsWith(prefix,StringComparison.OrdinalIgnoreCase))continue;
            }catch(Exception ex) when(ex is ArgumentException or IOException or NotSupportedException){continue;}
            suspiciousActivity=true;
            warnings.Add("临时目录中的程序正在运行，并登记了自动启动。请核实是否为获准软件或正在进行的更新。\n"+
                Clean(file)+" · "+string.Join("、",groups));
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
        var connections=ConnectionWatch.Read();
        var state=await DeviceCheck.Query();
        bool healthy=await DeviceCheck.HealthyAlternateReport(state);
        SetProtection(state,healthy);
        if(protection==DeviceCheck.State.Threat||DeviceCheck.Blocked||ConnectionWatch.Blocked){
            high=true;hits.Add("本次运行发现过活动威胁或已知恶意样本。");hit();
        }
        var s=await connections;
        networkRead=!s.partial;
        int review=s.rows.Count(r=>r.level>=2);
        network=$"TCP 对端组合 {s.rows.Length}  ·  需核实 {review}  ·  未核实文件指纹 {s.uncheckedFiles}"+(s.partial?"  ·  连接表读取不完整":"");
        partial|=s.partial||s.uncheckedFiles>0;
        foreach(var row in s.rows.Where(r=>r.level>=3).Take(12)){
            var line=$"{row.reason} · {Clean(row.file)} · {row.ip} 端口 {row.port}";
            if(row.level==4){high=true;hits.Add(line);hit();}
            else {suspiciousActivity=true;warnings.Add(line);}
        }
    }

    internal void SetProtection(DeviceCheck.State state,bool securityCenterHealthy=false)
    {
        protection=state;
        antivirusHealthy=state==DeviceCheck.State.NoActiveReport ||
            (securityCenterHealthy && state is (DeviceCheck.State.ProtectionOff or DeviceCheck.State.Unknown));
        device=state switch{
            DeviceCheck.State.NoActiveReport=>"实时防护开启，Defender 当前未报告活动威胁",
            DeviceCheck.State.Threat=>"Defender 报告了活动威胁",
            DeviceCheck.State.RecentAlert=>"Defender 近 24 小时有检测或处置失败记录",
            DeviceCheck.State.ProtectionOff=>"Defender 实时防护未开启，可能由其他杀毒软件接管",
            DeviceCheck.State.Stale=>"Defender 病毒库超过 7 天未更新",
            DeviceCheck.State.ScanDue=>"未核实近 7 天快速或完全扫描记录",
            _=>"未能读取完整的 Defender 状态。精简系统可能缺少组件，也可能受权限限制。"
        };
        if(securityCenterHealthy)device+=" "+DeviceCheck.AlternateStatus+"。";
        partial|=state!=DeviceCheck.State.NoActiveReport;
        if(state==DeviceCheck.State.RecentAlert)warnings.Add(device);
    }
    internal string StartupSummary()
    {
        var text=new StringBuilder();
        if(high)text.AppendLine("请立即断网，用可信手机检查并解除陌生关联设备，再联系管理员处理。");
        else if(AdmissionIssue is string issue)text.AppendLine(issue);
        else if(partial || warnings.Count>0)text.AppendLine("请先核实以下结果，再决定是否打开已保存的账号。");
        else text.AppendLine("可以继续打开指挥舱。已保存的账号可能会自动登录。");
        var reasons=hits.Concat(warnings).Concat(limits)
            .Concat(parts.Where(g=>g.Value.limit!=null || !g.Value.complete || g.Value.missed+g.Value.skipped>0)
                .Select(g=>g.Key+" · "+(g.Value.limit??(!g.Value.complete?"未完成":$"未核实 {g.Value.missed+g.Value.skipped} 项"))))
            .Distinct().Take(4).ToArray();
        text.AppendLine().AppendLine(device);
        foreach(var reason in reasons.Take(3))text.AppendLine(reason);
        if(reasons.Length>3)text.AppendLine("其余记录见完整报告。");
        return text.ToString().TrimEnd();
    }
    internal string Detail(bool privateDetails=true)
    {
        var b=new StringBuilder().AppendLine(Summary).AppendLine($"{started:yyyy-MM-dd HH:mm:ss} 本机时间").AppendLine(device).AppendLine(network);
        if(high)b.AppendLine((RiskConsent.Current.Accepted(true)?"已选择仅本次带风险使用。":"默认暂停新开工作区。")+"现有会话未自动断开。请用可信手机解除涉事设备关联，联系管理员取证。");
        b.AppendLine(protection is DeviceCheck.State.Unknown or DeviceCheck.State.ProtectionOff
            ?(antivirusHealthy?"请在已安装的杀毒软件中查看扫描结果。":"请管理员确认本机有可用的杀毒软件并完成扫描。")+"若已出现非本人操作，请先断网，用可信设备核查已关联设备。"
            :"异常操作请先断网。用 Windows 安全中心或公司杀毒软件做完全扫描，查阅保护历史记录。");
        foreach(var limit in limits)b.AppendLine(limit);
        if(privateDetails)foreach(var line in hits.Take(40).Concat(warnings.Take(24)))b.AppendLine(line);
        b.AppendLine().AppendLine($"去重后校验 {checkedFiles} / {files.Count} 个文件 · 本地已知样本 {ConnectionWatch.Samples.Count} 个");
        foreach(var (name,p) in parts){
            b.AppendLine($"{name} · 枚举 {p.inspected} · 指纹 {p.hashed} · 未核实 {p.missed+p.skipped}"+(!p.complete?" · 未完成":""));
            if(p.limit!=null)b.AppendLine("   "+p.limit);
            if(privateDetails)foreach(var line in p.events.Take(15))b.AppendLine("   "+line);
            if(p.events.Count>15)b.AppendLine($"   共 {p.events.Count} 条，详情查看 Windows 事件查看器。");
        }
        b.AppendLine().AppendLine("日志范围为近 7 天。远程桌面记录、新装服务、历史 IP 都不能单独证明感染。");
        b.AppendLine("仅核对可访问的本地文件，包括受支持的 PowerShell -File 脚本路径。内存、内联命令、快捷方式目标、其他用户或代理后的流量未覆盖。未知样本及已清除的记录可能漏检。");
        return b.ToString();
    }
}
