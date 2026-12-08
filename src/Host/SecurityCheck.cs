using System.Diagnostics;

namespace BeyondShell;

internal static class SecurityCheck
{
    static readonly string pref=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "BeyondCommander","background-security-check.v2");
    static readonly object sync=new();
    static volatile Task<SecurityReport> task;
    static volatile string phase="";
    static volatile bool blocked;
    static bool Threat => blocked || DeviceCheck.Blocked || ConnectionWatch.Blocked;
    internal static bool Blocked => Threat && !RiskConsent.Current.Accepted(true);
    static bool Fast {
        get {try{return new FileInfo(pref).Length<=4096 && SecureFile.ReadText(pref,out var plain)=="first-review-v2:background" && !plain;}catch{return false;}}
    }
    internal static bool Reset(){try{if(File.Exists(pref))File.Delete(pref);return !Fast;}catch{return false;}}
    static bool Remember(){
        try{
            Directory.CreateDirectory(Path.GetDirectoryName(pref));
            DurableFile.Write(pref,SecureFile.Protect("first-review-v2:background"));
            return Fast;
        }catch{return false;}
    }
    static CancellationTokenSource stop;
    static bool reviewing;
    static volatile bool alerted;
    static Task<SecurityReport> notified;
    static void Hit(){blocked=true;phase="发现高风险，请立即断网，不要登录";}
    internal static Task<SecurityReport> Begin(bool again=false)
    {
        lock(sync){
            if(task!=null&&(!again||!task.IsCompleted))return task;
            phase="正在核查本机启动项和系统记录…";
            stop?.Dispose();stop=new CancellationTokenSource(TimeSpan.FromMinutes(3));
            var token=stop.Token;
            task=Task.Run(async()=>{
                var report=new SecurityReport();
                try{
                    await SecurityInventory.Collect((kind,value)=>{
                        if(kind=="section")phase="正在检查 "+value;
                        report.Add(kind,value);
                    },token);
                    if(report.parts.Count!=8 || report.parts.Values.Any(x=>!x.complete))throw new IOException();
                }catch{
                    report.partial=true;
                    report.limits.Add("PowerShell 采集未完成。请管理员核实 Windows PowerShell 是否可用，以及策略、权限或超时情况。");
                }
                try{
                    if(report.parts.Values.Any(p=>p.events.Any(e=>e.Contains("#1116 ")||e.Contains("#1118 ")||e.Contains("#1119 "))))
                        report.warnings.Add("最近 7 天有威胁或处置失败记录，请核对保护历史记录。");
                    if(report.parts.TryGetValue("远程桌面登录与重连",out var rdp)&&rdp.events.Count>0)
                        report.warnings.Add("最近有远程桌面会话，请对照下方时间和地址核实是否本人或管理员操作。");
                    report.ReviewTemporaryPrograms(Path.GetTempPath());
                    report.CheckFiles(token,s=>phase=s,Hit);
                }catch{report.partial=true;report.limits.Add("部分文件无法检查。");}
                try{
                    phase="正在复核实时防护和网络连接…";
                    await report.Signals(Hit);
                }catch{report.partial=true;report.limits.Add("系统防护或网络连接检查未完成。");}
                if(token.IsCancellationRequested){report.partial=true;report.limits.Add("检查已中止或超过时限，有项目未完成。");}
                report.high|=Threat;
                Log.Write("startup-check",report.high?"risk":report.partial?"partial":"reviewed",
                    "files",report.checkedFiles,"of",report.files.Count);
                return report;
            });
            return task;
        }
    }

    internal static bool Startup()
    {
        bool fast=Fast;
        bool QuickReview(bool allowIncomplete=false){
            bool device=DeviceCheck.BeforeStart(true,allowIncomplete);
            bool network=ConnectionWatch.BeforeAccounts(true,allowIncomplete);
            return device && network && !Threat;
        }
        if(fast && QuickReview(allowIncomplete:true) && DesktopSession.Current.Refresh()!=DesktopSession.Mode.Shared){Begin();return true;}
        // Keep pre-WebView2 dialogs on their own STA.
        bool yes=false;
        var thread=new Thread(()=>{
            try{
                using var f=new CheckWindow(true);
                yes=f.ShowDialog()==DialogResult.OK;
            }catch{BrandDialog.Show("无法显示安全检查，请先别登录，联系管理员。","电脑安全检查");}
        }){IsBackground=true};
        thread.SetApartmentState(ApartmentState.STA);thread.Start();thread.Join();
        if(!yes)return false;
        // A user can leave the confirmation open overnight. Recheck active threats.
        return QuickReview() || ConfirmRisk(Threat);
    }
    static bool ConfirmRisk(bool threat)
    {
        bool wasAccepted=RiskConsent.Current.Accepted(threat);
        bool accepted=RiskConsent.Current.Confirm(threat,step=>{
            string risk=threat?"本机报告活动威胁或命中已知恶意文件。":"本次排查仍有无法核实的安全项目。";
            string message=step==1?risk+" 建议退出并查杀。继续可能恢复已登录账号，聊天内容和账号可能被他人控制。"
                :"再次确认：继续会允许本次打开真实账号，风险仍然存在。此决定只对本次运行有效。";
            return BrandDialog.Show(message,step==1?"风险确认（1/2）":"风险确认（2/2）",MessageBoxButtons.YesNo,
                MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2,[step==1?"仍要使用":"仅本次使用","取消"])==DialogResult.Yes;
        });
        if(accepted&&!wasAccepted){
            Log.Write("startup-check","explicit-session-override",threat?"confirmed-threat":"unverified");
        }
        return accepted;
    }
    internal static object Status()=>new {fast=Fast,busy=task?.IsCompleted==false,summary=Threat&&RiskConsent.Current.Accepted(true)?"高风险 · 已选择仅本次使用":Blocked?"发现高风险，请断网":
        task?.IsCompletedSuccessfully==true?task.Result.Summary:phase};

    internal static bool Review(IWin32Window owner)
    {
        if(reviewing)return false;
        reviewing=true;
        try{using var f=new CheckWindow(false); f.ShowDialog(owner);return true;}
        finally{reviewing=false;}
    }
    static bool showingSessionNotice;
    internal static void Notify(Action<string> hint)
    {
        if(reviewing || showingSessionNotice)return;
        if(Blocked&&!alerted){
            alerted=true;
            BrandDialog.Show("发现活动威胁或已知恶意样本。请立即断网，停止登录，用可信手机解除这台电脑的关联。现有会话未自动断开。可以在设置 → 电脑安全的排查报告中查看证据或选择仅本次使用。","高风险 · 暂停新开工作区",MessageBoxButtons.OK,MessageBoxIcon.Warning);
        }
        if(DesktopSession.Current.TakeNotice() is string notice){
            showingSessionNotice=true;
            try{BrandDialog.Show(notice,"Windows 远程会话提醒 · "+DateTime.Now.ToString("HH:mm"),MessageBoxButtons.OK,MessageBoxIcon.Warning);}
            finally{showingSessionNotice=false;}
        }
        var current=task;
        if(current==null||current==notified||!current.IsCompleted)return;
        notified=current;
        if(!current.IsCompletedSuccessfully)hint("安全检查未完成，请在设置 → 电脑安全核实。");
        else if(!Blocked && (current.Result.partial || current.Result.warnings.Count>0))
            hint(current.Result.Summary+"，详见设置 → 电脑安全。");
    }
    internal static void Cancel(){lock(sync)stop?.Cancel();}

    internal sealed class CheckWindow : Form
    {
        readonly bool startup;
        readonly Label heading=new(){Dock=DockStyle.Fill,TextAlign=ContentAlignment.MiddleLeft};
        readonly Label session=new(){AutoSize=true,Anchor=AnchorStyles.Left|AnchorStyles.Right,Padding=new Padding(0,0,0,8)};
        DesktopSession.Mode? displayedSession;
        readonly LinkLabel reportLink=new(){AutoSize=true,Anchor=AnchorStyles.Right,Visible=false};
        bool expanded,displayedThreat;
        readonly TextBox details=new(){Dock=DockStyle.Fill,ReadOnly=true,Multiline=true,ScrollBars=ScrollBars.Vertical,BorderStyle=BorderStyle.None,TabStop=false};
        readonly CheckBox remember=new(){Dock=DockStyle.Fill,Text="以后直接打开，排查转到后台（账号可能先登录，高风险仍会提醒）"};
        readonly BrandButton ok=new("继续打开",BrandButton.Kind.Primary);
        readonly BrandButton retry=new("重新排查",BrandButton.Kind.Secondary);
        readonly System.Windows.Forms.Timer timer=new(){Interval=250};
        Task<SecurityReport> current,displayed;
        public CheckWindow(bool startup)
        {
            this.startup=startup;
            expanded=!startup;
            var p=BrandTheme.P;
            AutoScaleDimensions=new SizeF(96,96);AutoScaleMode=AutoScaleMode.Dpi;
            Text="电脑安全检查 · 出海指挥舱";StartPosition=FormStartPosition.CenterScreen;
            FormBorderStyle=FormBorderStyle.FixedDialog;MaximizeBox=false;MinimizeBox=false;
            BackColor=p.Top;ForeColor=p.Text;Font=BrandTheme.UiFont(10);ClientSize=new Size(610,430);
            if(BrandTheme.AppIcon!=null)Icon=BrandTheme.AppIcon;
            var rows=new TableLayoutPanel{Dock=DockStyle.Fill,ColumnCount=1,RowCount=5,Padding=new Padding(18,8,18,12)};
            rows.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100));
            rows.RowStyles.Add(new RowStyle(SizeType.Absolute,50));
            rows.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            rows.RowStyles.Add(new RowStyle(SizeType.Percent,100));
            rows.RowStyles.Add(new RowStyle(SizeType.Absolute,startup?46:12));
            rows.RowStyles.Add(new RowStyle(SizeType.Absolute,46));
            heading.Font=BrandTheme.UiFont(12,FontStyle.Bold);heading.ForeColor=p.Title;
            var header=new TableLayoutPanel{Dock=DockStyle.Fill,ColumnCount=2,RowCount=1,Margin=Padding.Empty};
            header.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100));
            header.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            header.Controls.Add(heading,0,0);header.Controls.Add(reportLink,1,0);
            reportLink.LinkColor=p.Title;
            reportLink.Click+=(_,_)=>{expanded=!expanded;ShowReport(current.Result);};
            details.BackColor=p.Field;details.ForeColor=p.FieldText;
            var box=new Panel{Dock=DockStyle.Fill,Padding=new Padding(12),BackColor=p.Field};box.Controls.Add(details);
            var buttons=new FlowLayoutPanel{Dock=DockStyle.Fill,FlowDirection=FlowDirection.RightToLeft,WrapContents=false,Margin=Padding.Empty};
            var exit=new BrandButton(startup?"退出":"关闭",BrandButton.Kind.Secondary){DialogResult=DialogResult.Cancel};
            var center=new BrandButton("安全中心",BrandButton.Kind.Secondary);
            center.Click+=(_,_)=>{try{Process.Start(new ProcessStartInfo("windowsdefender://threat"){UseShellExecute=true});}
                catch{BrandDialog.Show("请从开始菜单打开 Windows 安全中心或公司杀毒软件。","无法打开安全中心");}};
            foreach(var b in new[]{exit,ok,retry,center}){b.Size=new Size(112,36);b.BackColor=p.Top;buttons.Controls.Add(b);}
            ok.Visible=remember.Visible=startup;ok.Enabled=false;remember.Checked=Fast;
            CancelButton=exit;
            ok.Click+=(_,_)=>{
                if(current?.IsCompleted!=true)return;
                bool confirmed=Threat || (current.IsCompletedSuccessfully && current.Result.high);
                bool overrideNeeded=confirmed||!current.IsCompletedSuccessfully||current.Result.AdmissionIssue!=null;
                if(overrideNeeded && !ConfirmRisk(confirmed))return;
                if(startup && remember.Checked!=Fast && !(remember.Checked?Remember():Reset()))
                    BrandDialog.Show("启动偏好未能保存。","电脑安全检查");
                if(displayedSession==DesktopSession.Mode.Shared)DesktopSession.Current.TakeNotice(onlyIfCurrentlyShared:true);
                DialogResult=DialogResult.OK;
            };
            retry.Click+=(_,_)=>Start(true);
            rows.Controls.Add(header,0,0);rows.Controls.Add(session,0,1);rows.Controls.Add(box,0,2);
            rows.Controls.Add(remember,0,3);rows.Controls.Add(buttons,0,4);Controls.Add(rows);
            timer.Tick+=(_,_)=>UpdateStatus();
            Shown+=(_,_)=>{BrandTheme.DarkTitleBar(this);Start(false);timer.Start();exit.Focus();};
            FormClosed+=(_,_)=>{timer.Dispose();if(startup&&DialogResult!=DialogResult.OK)Cancel();};
        }
        void Start(bool again)
        {
            current=Begin(again);displayed=null;
            reportLink.Visible=false;
            heading.ForeColor=BrandTheme.P.Title;
            ok.Enabled=retry.Enabled=false;
            details.Text="正在本机只读检查。不会上传报告、停止进程或修改系统防护。\r\n\r\n"+(startup?"排查结束前不会启动账号工作区。":"关闭此窗口后，排查将在后台继续。");
            UpdateStatus();
        }
        void UpdateStatus()
        {
            var mode=DesktopSession.Current.Refresh();
            if(displayedSession!=mode){
                displayedSession=mode;
                session.Text=DesktopSession.Describe(mode);
                session.ForeColor=mode==DesktopSession.Mode.Shared?BrandTheme.P.Hot:BrandTheme.P.FieldText;
            }
            if(Threat){heading.ForeColor=BrandTheme.P.Hot;heading.Text=Blocked?"高风险 · 请立即断网，不要登录":"高风险 · 已选择仅本次使用";}
            if(!current.IsCompleted){if(!Threat)heading.Text=phase;return;}
            if(displayed==current){
                if(current.IsCompletedSuccessfully && Threat!=displayedThreat)ShowReport(current.Result);
                if(Blocked){ok.Visible=ok.Enabled=true;ok.Text="仍要使用";}
                return;
            }
            displayed=current;notified=current;
            retry.Enabled=true;
            if(!current.IsCompletedSuccessfully){if(!Threat)heading.Text="未能完成排查";details.Text="本次排查未完成。请先别登录，重新排查或联系管理员。";ok.Visible=ok.Enabled=startup||Blocked;ok.Text="仍要使用";return;}
            var r=current.Result;
            if(!Threat)heading.Text=r.Summary;
            else alerted=true;
            var issue=r.AdmissionIssue;
            if(startup&&!Threat&&issue!=null)heading.Text="暂缓登录 · 请先完成核实";
            ShowReport(r);
            reportLink.Visible=startup;
            ok.Visible=ok.Enabled=startup||Blocked;
            ok.Text=Threat||issue!=null?"仍要使用":r.partial||r.warnings.Count>0?"已核实，继续":"继续打开";
        }
        void ShowReport(SecurityReport report)
        {
            reportLink.Text=expanded?"返回摘要":"查看完整报告";
            displayedThreat=Threat;
            string body=expanded?report.Detail():report.StartupSummary();
            if(displayedThreat&&!report.high){
                const string alert="检查完成后发现高风险。请立即断网，用可信手机核查关联设备，并联系管理员。";
                body=expanded?alert+"\n\n以下为此前完成的检查记录。\n"+body:alert;
            }
            details.Text=body.ReplaceLineEndings("\r\n");
            details.Select(0,0);details.ScrollToCaret();
        }
    }
}
