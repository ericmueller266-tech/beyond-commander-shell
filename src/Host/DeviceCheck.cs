using System.Diagnostics;
using System.Reflection;
using System.Diagnostics.Eventing.Reader;
using System.Runtime.InteropServices;

namespace BeyondShell;

// Only lives in this process. Incomplete coverage cannot authorize a subsequently confirmed threat.
internal sealed class RiskConsent
{
    internal static readonly RiskConsent Current=new();
    volatile bool acceptedUncertain, acceptedThreat;
    internal bool Accepted(bool threat)=>acceptedThreat || (!threat && acceptedUncertain);
    internal bool Confirm(bool threat,Func<int,bool> ask)
    {
        if(Accepted(threat))return true;
        if(!ask(1)||!ask(2))return false;
        if(threat)acceptedThreat=true;else acceptedUncertain=true;
        return true;
    }
}

// Local read-only Defender status. Never enumerate file paths, terminate processes,
// elevate privileges, or accept commands from a web page.
internal static class DeviceCheck
{
    internal enum State { Unknown, NoActiveReport, Threat, ProtectionOff, Stale, ScanDue, RecentAlert }
    static long alertId, shownAlertId;
    static State last;
    internal static bool Blocked { get; private set; }
    static bool reviewing;
    static Task<State> pending;
    static Task<bool> pendingSecurityCenter;
    static bool lastAlternate;
    internal const string AlternateStatus="Windows 安全中心报告防病毒产品状态正常";
    static readonly object Sync = new();
    [DllImport("wscapi.dll",ExactSpelling=true)]
    static extern int WscGetSecurityProviderHealth(uint providers,out int health);
    internal static bool AntivirusReportedHealthy()
    {
        // WSC_SECURITY_PROVIDER_ANTIVIRUS = 4, GOOD = 0. S_FALSE means service unavailable.
        try{return WscGetSecurityProviderHealth(4,out int health)==0 && health==0;}
        catch(DllNotFoundException){return false;}
        catch(EntryPointNotFoundException){return false;}
    }
    internal static async Task<bool> HealthyAlternateReport(State state)
    {
        if(state is not (State.Unknown or State.ProtectionOff))return false;
        Task<bool> query;
        lock(Sync){
            if(pendingSecurityCenter==null||pendingSecurityCenter.IsCompleted)
                pendingSecurityCenter=Task.Run(AntivirusReportedHealthy);
            query=pendingSecurityCenter;
        }
        try{return await query.WaitAsync(TimeSpan.FromSeconds(4));}
        catch(TimeoutException){return false;}
    }

    internal static State Assess(bool active, bool complete, bool protectedNow, long days, long quick, long full)
    {
        if (active) return State.Threat;
        if (!complete) return State.Unknown;
        if (!protectedNow) return State.ProtectionOff;
        if (days < 0 || days >= uint.MaxValue) return State.Unknown;
        if (days > 7) return State.Stale;
        return quick is >= 0 and <= 7 || full is >= 0 and <= 7 ? State.NoActiveReport : State.ScanDue;
    }

    static object Property(dynamic row, string name) => row.Properties_.Item(name).Value;

    static State Read()
    {
        var state = ReadStatus();
        if (state == State.Threat) return state;
        // A detection can be quarantined between polls. Read only the event ID,
        // never event payloads (which can include usernames and paths).
        try {
            var q = new EventLogQuery("Microsoft-Windows-Windows Defender/Operational",
                PathType.LogName, "*[System[(EventID=1116 or EventID=1118 or EventID=1119) and TimeCreated[timediff(@SystemTime)<=86400000]]]")
                { ReverseDirection = true };
            using var reader = new EventLogReader(q);
            using var e = reader.ReadEvent();
            if(e != null) {
                Interlocked.Exchange(ref alertId, e.RecordId ?? -1);
                return State.RecentAlert;
            }
        }
        catch { if (state == State.NoActiveReport) return State.Unknown; }
        return state;
    }

    static State ReadStatus()
    {
        try
        {
            dynamic locator = Activator.CreateInstance(Type.GetTypeFromProgID("WbemScripting.SWbemLocator", true));
            dynamic db = locator.ConnectServer(".", @"root\Microsoft\Windows\Defender");
            bool complete = true;
            foreach (object threat in db.ExecQuery("SELECT IsActive FROM MSFT_MpThreat"))
            {
                object flag = Property(threat, "IsActive");
                if (flag is true) return State.Threat;
                if (flag is not false) complete = false;
            }
            foreach (object status in db.ExecQuery("SELECT AMServiceEnabled,AntivirusEnabled,RealTimeProtectionEnabled,AntivirusSignatureAge,QuickScanAge,FullScanAge FROM MSFT_MpComputerStatus"))
            {
                var flags = new[] { "AMServiceEnabled", "AntivirusEnabled", "RealTimeProtectionEnabled" }
                    .Select(name => Property(status, name)).ToArray();
                long Age(string key) => long.TryParse(Property(status,key)?.ToString(), out var age) ? age : -1;
                return Assess(false, complete && flags.All(f => f is bool), flags.All(f => f is true),
                    Age("AntivirusSignatureAge"),Age("QuickScanAge"),Age("FullScanAge"));
            }
        }
        catch { /* Access denied, unsupported provider or query failure. */ }
        return State.Unknown;
    }

    internal static async Task<State> Query()
    {
        Task<State> task;
        lock (Sync)
        {
            if (pending == null || (pending.IsCompleted && (!pending.IsCompletedSuccessfully || pending.Result != State.Threat)))
                pending = Task.Run(Read);
            task = pending;
        }
        try {
            var result = await task.WaitAsync(TimeSpan.FromSeconds(5)).ConfigureAwait(false);
            lock (Sync) { if (pending == task) pending = null; }
            return result;
        }
        catch { return State.Unknown; }
    }

    // A separate STA for startup dialogs preserves WebView2's initial COM apartment.
    static void Record(State state, string phase)
    {
        last = state;
        if (state == State.Threat) Blocked = true;
        if (state == State.RecentAlert) shownAlertId = Interlocked.Read(ref alertId);
        Log.Write("device-check", DateTimeOffset.UtcNow.ToString("O"),
            typeof(DeviceCheck).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion, phase, state.ToString());
    }
    // Stop an active threat even before offline activation. Defer advisory
    // prompts until immediately before account services are allowed to start.
    static long? checkedAt;
    internal static bool BeforeActivation(bool unified=false) => Task.Run(async () => {
        var state = await Query();
        checkedAt = Environment.TickCount64;
        Record(state,"pre-activation");
        return unified || state != State.Threat || Explain(state,true);
    }).GetAwaiter().GetResult();

    internal static bool BeforeStart(bool unified = false, bool allowIncomplete = false) => Task.Run(async () => {
        var state = checkedAt is long time && Environment.TickCount64-time<5000
            ? last : await Query();
        if (pending?.IsCompletedSuccessfully == true && pending.Result == State.Threat)
            state = State.Threat;
        Record(state,"startup");
        if (unified){
            lastAlternate=await HealthyAlternateReport(state);
            if (allowIncomplete) return !Blocked && state is not (State.Threat or State.RecentAlert);
            return !Blocked && (state==State.NoActiveReport || lastAlternate);
        }
        bool proceed = Explain(state,true);
        if (proceed && state != State.NoActiveReport)
        {
            if (pending?.IsCompletedSuccessfully == true && pending.Result == State.Threat)
            {
                Record(State.Threat,"startup");
                return Explain(State.Threat,true);
            }
            Record(state,"manual-override");
        }
        return proceed;
    }).GetAwaiter().GetResult();

    internal static async Task<object> Review(bool periodic = false)
    {
        if (reviewing) return false;
        reviewing = true;
        try {
            var state = await Query();
            bool alternate=await HealthyAlternateReport(state);
            if (periodic && state == last && alternate==lastAlternate && (state != State.RecentAlert || shownAlertId == Interlocked.Read(ref alertId))) return true;
            lastAlternate=alternate;
            Record(state,periodic ? "change" : "manual");
            if (!periodic || (state != State.NoActiveReport && !alternate)) Explain(state,false,alternate);
            return true;
        }
        finally { reviewing = false; }
    }

    static bool Explain(State state, bool startup, bool alternate=false)
    {
        if (startup && state == State.NoActiveReport) return true;
        var reason = alternate ? AlternateStatus+"。可在已安装的杀毒软件中查看最近的扫描结果。" : state switch
        {
            State.Threat => "Defender 报告了仍在活动的威胁。请先断网，停止登录账号，联系管理员。",
            State.RecentAlert => "Defender 在过去 24 小时有威胁或处置失败记录。威胁可能已隔离，当前安全状况仍需核实。请先别登录，检查「保护历史记录」及实时防护。",
            State.ProtectionOff => "Defender 的实时防护未启用。可能有其他杀毒软件接管。请先别登录，确认防护和扫描结果。",
            State.Stale => "Defender 病毒库超过 7 天未更新。请先别登录，联系管理员更新并扫描。",
            State.ScanDue => "无法确认 Defender 最近 7 天有快速或完全扫描记录。请先别登录，完成扫描后再打开指挥舱。",
            State.NoActiveReport => "Defender 实时防护已启用，当前未报告活动威胁。此次只检查状态，没有扫描文件，无法排除银狐等远控木马。",
            _ => "无法确认本机防护状态。请先别登录，在 Windows 安全中心或公司杀毒软件中核实。"
        };
        bool overrideAllowed = startup && state != State.Threat;
        string guide = "\n\n若发现远控迹象，请立即断网并联系管理员取证。排查时打开「病毒和威胁防护」→「扫描选项」→「完全扫描」，按建议隔离威胁。若涉及公司授权的监控软件，请交管理员核实，勿自行放行。";
        string tail = !startup ? (Blocked ? (RiskConsent.Current.Accepted(true)?"\n\n你已选择仅本次带风险使用。":"\n\n本次已暂停新开浏览器工作区，现有会话未断开。") : "") : overrideAllowed
            ? "\n\n仅在已自行核实且没有远控迹象时继续。继续可能自动登录已保存的账号。"
            : "\n\n本次不会启动工作区。处理后请重新打开指挥舱。";
        var result = BrandDialog.Show(reason + guide + tail, "电脑安全检查",
            overrideAllowed ? MessageBoxButtons.YesNoCancel : MessageBoxButtons.OKCancel,
            !Blocked && (state == State.NoActiveReport || alternate) ? MessageBoxIcon.Information : MessageBoxIcon.Warning,
            overrideAllowed ? MessageBoxDefaultButton.Button3 : MessageBoxDefaultButton.Button2,
            overrideAllowed ? new[] { "安全中心", "已核实，继续", "退出" }
                : new[] { "安全中心", startup ? "退出" : "关闭" });
        if (result == DialogResult.Yes || result == DialogResult.OK)
        {
            try { Process.Start(new ProcessStartInfo("windowsdefender://threat") { UseShellExecute = true }); }
            catch { BrandDialog.Show("请从开始菜单打开 Windows 安全中心，或联系管理员使用公司杀毒软件。", "无法打开安全中心"); }
        }
        if (!overrideAllowed || result != DialogResult.No) return false;
        return BrandDialog.Show("确认已通过其他方式核实安全，并继续打开账号工作区？", "确认继续",
            MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) == DialogResult.Yes;
    }
}
