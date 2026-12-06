using System.Diagnostics;

namespace BeyondShell;

internal static class SecurityCheck
{
    static readonly string pref=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "BeyondCommander","background-security-check.v1");
    static readonly object sync=new();
    static volatile Task<SecurityReport> task;
    static volatile string phase="";
    static volatile bool blocked;
    internal static bool Blocked => blocked || DeviceCheck.Blocked || ConnectionWatch.Blocked;
    static bool Fast {
        get {try{return new FileInfo(pref).Length==1 && File.ReadAllText(pref)=="1";}catch{return false;}}
    }
    internal static bool Reset(){try{if(File.Exists(pref))File.Delete(pref);return !Fast;}catch{return false;}}
    static bool Remember(){
        try{
            Directory.CreateDirectory(Path.GetDirectoryName(pref));
            var tmp=pref+"."+Guid.NewGuid().ToString("N");
            File.WriteAllText(tmp,"1");File.Move(tmp,pref,true);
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
                    report.warnings.Add("PowerShell 未完成采集。可能受系统策略、权限或超时限制。请联系管理员，不要关闭系统防护。");
                }
                try{
                    if(report.parts.Values.Any(p=>p.events.Any(e=>e.Contains("#1116 ")||e.Contains("#1118 ")||e.Contains("#1119 "))))
                        report.warnings.Add("最近 7 天有威胁或处置失败记录，请核对保护历史记录。");
                    if(report.parts.TryGetValue("远程桌面登录与重连",out var rdp)&&rdp.events.Count>0)
                        report.warnings.Add("最近有远程桌面会话，请对照下方时间和地址核实是否本人或管理员操作。");
                    report.CheckFiles(token,s=>phase=s,Hit);
                    phase="正在复核实时防护和网络连接…";
                    await report.Signals(Hit);
                }catch{report.partial=true;report.warnings.Add("部分文件或连接无法检查。");}
                if(token.IsCancellationRequested){report.partial=true;report.warnings.Add("检查已中止或超过时限，有项目未完成。");}
                report.high|=Blocked;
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
        if(!DeviceCheck.BeforeStart(true) || !ConnectionWatch.BeforeAccounts(true))return false;
        if(fast){Begin();return !Blocked;}
        // Keep pre-WebView2 dialogs on their own STA.
        bool yes=false;
        var thread=new Thread(()=>{
            try{
                using var f=new CheckWindow(true);
                yes=f.ShowDialog()==DialogResult.OK;
            }catch{BrandDialog.Show("无法显示安全检查，请先别登录，联系管理员。","电脑安全检查");}
        }){IsBackground=true};
        thread.SetApartmentState(ApartmentState.STA);thread.Start();thread.Join();
        if(!yes||Blocked)return false;
        // A user can leave the confirmation open overnight. Recheck active threats.
        return DeviceCheck.BeforeStart(true) && ConnectionWatch.BeforeAccounts(true) && !Blocked;
    }
    internal static object Status()=>new {fast=Fast,busy=task?.IsCompleted==false,summary=Blocked?"发现高风险，请断网":
        task?.IsCompletedSuccessfully==true?task.Result.Summary:phase};

    internal static bool Review(IWin32Window owner)
    {
        if(reviewing)return false;
        reviewing=true;
        try{using var f=new CheckWindow(false); f.ShowDialog(owner);return true;}
        finally{reviewing=false;}
    }
    internal static void Notify(Action<string> hint)
    {
        if(reviewing)return;
        if(blocked&&!alerted){
            alerted=true;
            BrandDialog.Show("深度排查发现活动威胁或已知恶意样本。请立即断网，停止登录，用可信手机解除这台电脑的关联。现有会话未自动断开。请在设置 → 电脑安全查看报告。","高风险 · 暂停新开工作区",MessageBoxButtons.OK,MessageBoxIcon.Warning);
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
        readonly TextBox details=new(){Dock=DockStyle.Fill,ReadOnly=true,Multiline=true,ScrollBars=ScrollBars.Vertical,BorderStyle=BorderStyle.None,TabStop=false};
        readonly CheckBox remember=new(){Dock=DockStyle.Fill,Text="以后不再弹此通知，改为后台排查（高风险仍会提醒）"};
        readonly BrandButton ok=new("继续打开",BrandButton.Kind.Primary);
        readonly BrandButton retry=new("重新排查",BrandButton.Kind.Secondary);
        readonly System.Windows.Forms.Timer timer=new(){Interval=250};
        Task<SecurityReport> current,displayed;
        public CheckWindow(bool startup)
        {
            this.startup=startup;
            var p=BrandTheme.P;
            AutoScaleDimensions=new SizeF(96,96);AutoScaleMode=AutoScaleMode.Dpi;
            Text="电脑安全检查 · 出海指挥舱";StartPosition=FormStartPosition.CenterScreen;
            FormBorderStyle=FormBorderStyle.FixedDialog;MaximizeBox=false;MinimizeBox=false;
            BackColor=p.Top;ForeColor=p.Text;Font=BrandTheme.UiFont(10);ClientSize=new Size(610,430);
            if(BrandTheme.AppIcon!=null)Icon=BrandTheme.AppIcon;
            var rows=new TableLayoutPanel{Dock=DockStyle.Fill,ColumnCount=1,RowCount=4,Padding=new Padding(18,8,18,12)};
            rows.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100));
            rows.RowStyles.Add(new RowStyle(SizeType.Absolute,50));
            rows.RowStyles.Add(new RowStyle(SizeType.Percent,100));
            rows.RowStyles.Add(new RowStyle(SizeType.Absolute,startup?46:12));
            rows.RowStyles.Add(new RowStyle(SizeType.Absolute,46));
            heading.Font=BrandTheme.UiFont(12,FontStyle.Bold);heading.ForeColor=p.Title;
            details.BackColor=p.Field;details.ForeColor=p.FieldText;
            var box=new Panel{Dock=DockStyle.Fill,Padding=new Padding(12),BackColor=p.Field};box.Controls.Add(details);
            var buttons=new FlowLayoutPanel{Dock=DockStyle.Fill,FlowDirection=FlowDirection.RightToLeft,WrapContents=false,Margin=Padding.Empty};
            var exit=new BrandButton(startup?"退出":"关闭",BrandButton.Kind.Secondary){DialogResult=DialogResult.Cancel};
            var center=new BrandButton("安全中心",BrandButton.Kind.Secondary);
            center.Click+=(_,_)=>{try{Process.Start(new ProcessStartInfo("windowsdefender://threat"){UseShellExecute=true});}
                catch{BrandDialog.Show("请从开始菜单打开 Windows 安全中心或公司杀毒软件。","无法打开安全中心");}};
            foreach(var b in new[]{exit,ok,retry,center}){b.Size=new Size(112,36);buttons.Controls.Add(b);}
            ok.Visible=remember.Visible=startup;ok.Enabled=remember.Enabled=false;
            CancelButton=exit;
            ok.Click+=(_,_)=>{
                if(Blocked||current?.IsCompletedSuccessfully!=true||current.Result.high)return;
                if(remember.Checked&&!Remember())BrandDialog.Show("偏好未能保存，下次仍会显示通知。","电脑安全检查");
                DialogResult=DialogResult.OK;
            };
            retry.Click+=(_,_)=>Start(true);
            rows.Controls.Add(heading,0,0);rows.Controls.Add(box,0,1);
            rows.Controls.Add(remember,0,2);rows.Controls.Add(buttons,0,3);Controls.Add(rows);
            timer.Tick+=(_,_)=>UpdateStatus();
            Shown+=(_,_)=>{BrandTheme.DarkTitleBar(this);Start(false);timer.Start();exit.Focus();};
            FormClosed+=(_,_)=>{timer.Dispose();if(startup&&DialogResult!=DialogResult.OK)Cancel();};
        }
        void Start(bool again)
        {
            current=Begin(again);displayed=null;
            ok.Enabled=remember.Enabled=retry.Enabled=false;
            details.Text="正在本机只读检查。不会上传报告、停止进程或修改系统防护。\r\n\r\n"+(startup?"排查结束前不会启动账号工作区。":"关闭此窗口后，排查将在后台继续。");
            UpdateStatus();
        }
        void UpdateStatus()
        {
            if(Blocked){heading.ForeColor=BrandTheme.P.Hot;ok.Enabled=remember.Enabled=false;heading.Text="高风险 · 请立即断网，不要登录";}
            if(!current.IsCompleted){if(!Blocked)heading.Text=phase;return;}
            if(displayed==current)return;
            displayed=current;notified=current;
            retry.Enabled=true;
            if(!current.IsCompletedSuccessfully){heading.Text="排查失败";details.Text="请先别登录，重新排查或联系管理员。";return;}
            var r=current.Result;
            if(!Blocked)heading.Text=r.Summary;
            else alerted=true;
            details.Text=(startup&&!Blocked?"继续可能自动登录已保存的账号。选择后台排查后，结果出来前就可能登录。\r\n\r\n":"")
                + r.Detail().ReplaceLineEndings("\r\n");
            details.Select(0,0);details.ScrollToCaret();
            ok.Enabled=remember.Enabled=startup&&!Blocked&&!r.high;
            ok.Text=r.partial||r.warnings.Count>0?"已核实，继续":"继续打开";
        }
    }
}
