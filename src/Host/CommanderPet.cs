using System.Drawing.Drawing2D;
using System.Text.Json;

namespace BeyondShell;

// A single owned tool window sits above both WebView2 and native browser child windows.
internal sealed class CommanderPet : Form
{
    public sealed class Memory
    {
        public double X { get; set; } = .92;
        public double Y { get; set; } = .76;
        public bool Left { get; set; }
        public int Food { get; set; } = 66;
        public int Energy { get; set; } = 80;
        public bool Sleeping { get; set; }
        public long Updated { get; set; } = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
    }
    readonly Form cockpit;
    readonly string file;
    readonly Func<int> unread;
    readonly Action openInbox;
    readonly Func<nint> workspace;
    readonly System.Windows.Forms.Timer timer = new();
    readonly ContextMenuStrip actions = new();
    readonly ToolStripMenuItem rest, inbox;
    readonly Memory memory;
    Bitmap skin;
    PetSurface surface;
    string nickname = "", speech = "", motion = "";
    long actionUntil, speechUntil, nextGreeting;
    int bodySize, phase, lastUnread;
    bool styledMenuOpen;
    bool MenuOpen=>styledMenuOpen||actions.Visible;
    // 指挥舱样式的菜单（和指挥舱里的右键菜单同一个小窗口）。没有时退回系统菜单
    public Func<System.Text.Json.Nodes.JsonArray,Point,Task<object>> StyledMenu;
    // 跟着指挥舱的浅色 / 深色主题画说话气泡
    public Func<bool> DarkTheme;
    bool suspended, pressed, dragged, quiet, disposed;
    Point down, origin;
    static long Now => Environment.TickCount64;

    public CommanderPet(Form cockpit, string file, Func<int> unread, Action openInbox, Func<nint> workspace)
    {
        this.cockpit = cockpit; this.file = file; this.unread = unread; this.openInbox = openInbox; this.workspace = workspace;
        try { memory = JsonSerializer.Deserialize<Memory>(File.ReadAllText(file)) ?? new(); }
        catch { memory = new(); }
        memory.X = Math.Clamp(memory.X,0,1); memory.Y = Math.Clamp(memory.Y,0,1);
        FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual;
        AutoScaleMode = AutoScaleMode.None; SetStyle(ControlStyles.Opaque, true);
        Owner = cockpit; Cursor = Cursors.Hand;
        var info=new ToolStripMenuItem { Enabled=false };
        actions.Items.Add(info);
        actions.Opening += (_,_) => { Age();info.Text=$"{nickname}   饱腹 {memory.Food} · 精力 {memory.Energy}"; };
        actions.Items.Add("摸摸头", null, (_,_) => Interact("pat"));
        actions.Items.Add("喂小鱼", null, (_,_) => Interact("feed"));
        actions.Items.Add("玩毛线球", null, (_,_) => Interact("play"));
        rest = (ToolStripMenuItem)actions.Items.Add("打个盹", null, (_,_) => Interact("rest"));
        actions.Items.Add(new ToolStripSeparator());
        inbox = (ToolStripMenuItem)actions.Items.Add("查看待处理窗口", null, (_,_) => openInbox());
        actions.Opening += (_,_) => { rest.Text = memory.Sleeping ? "叫醒它" : "打个盹"; inbox.Enabled = unread()>0; };
        timer.Interval = 700; timer.Tick += (_,_) => TickPet();
        cockpit.LocationChanged += Follow; cockpit.SizeChanged += Follow; cockpit.VisibleChanged += Follow;
        cockpit.DpiChanged += DpiChangedWithOwner;
    }
    protected override bool ShowWithoutActivation => true;
    protected override CreateParams CreateParams { get { var cp=base.CreateParams; cp.ExStyle |= 0x08080080; // NOACTIVATE | LAYERED | TOOLWINDOW
 return cp; } }
    protected override void WndProc(ref Message m)
    {
        if(m.Msg==0x21){m.Result=(IntPtr)3;return;} // MA_NOACTIVATE: a pat must not steal the chat caret.
        base.WndProc(ref m);
    }
    public void Configure(string name,int size,bool left,string png,bool quietAlerts)
    {
        if(png!=null){
            Bitmap next=null;
            if(!string.IsNullOrEmpty(png)){
                const string prefix="data:image/png;base64,";
                if(!png.StartsWith(prefix,StringComparison.Ordinal)||png.Length>5000000)throw new InvalidDataException("桌宠图片无效");
                var encoded=png.AsSpan(prefix.Length);
                var bytes=new byte[encoded.Length/4*3];
                if(!Convert.TryFromBase64Chars(encoded,bytes,out int length))
                    throw new InvalidDataException("桌宠图片编码无效");
                if(length<24 || !bytes.AsSpan(0,8).SequenceEqual(new byte[]{137,80,78,71,13,10,26,10}) ||
                    System.Buffers.Binary.BinaryPrimitives.ReadUInt32BigEndian(bytes.AsSpan(16,4)) != 768 ||
                    System.Buffers.Binary.BinaryPrimitives.ReadUInt32BigEndian(bytes.AsSpan(20,4)) is not (936 or 1144))throw new InvalidDataException("桌宠图片尺寸无效");
                using var stream=new MemoryStream(bytes,0,length,false);using var decoded=new Bitmap(stream);next=new Bitmap(decoded);
            }
            skin?.Dispose();skin=next;
        }
        nickname=string.IsNullOrWhiteSpace(name)?"小搭档":name[..Math.Min(24,name.Length)];
        AccessibleName=nickname+" · 指挥舱桌宠"; bodySize=Math.Clamp(size,36,240); quiet=quietAlerts;
        if(memory.Left!=left){memory.Left=left;memory.X=left ? .08 : .92;Save();}
        Follow(null,EventArgs.Empty);
    }
    void DpiChangedWithOwner(object sender,DpiChangedEventArgs e)=>Follow(sender,e);
    public void SuspendPet(bool value){if(suspended==value)return;suspended=value;Follow(null,EventArgs.Empty);}
    // 窗口宽度：桌宠调大以后跟着变宽（最小 190，放得下说话气泡）
    int BoxWidth=>Math.Max(190,bodySize+40);
    void Follow(object sender,EventArgs e)
    {
        if(bodySize==0 || suspended || !cockpit.Visible || cockpit.WindowState==FormWindowState.Minimized){
            timer.Stop();actions.Close();Hide();return;
        }
        double dpi=cockpit.DeviceDpi/96d;
        Size=new Size((int)Math.Round(BoxWidth*dpi),(int)Math.Round((bodySize+43)*dpi));
        var area=cockpit.RectangleToScreen(cockpit.ClientRectangle);
        Location=new Point(area.Left+(int)Math.Round(Math.Max(0,area.Width-Width)*memory.X),
            area.Top+(int)Math.Round(Math.Max(0,area.Height-Height)*memory.Y));
        bool repaint=!Visible || sender==null || surface?.Size!=ClientSize;
        if(!Visible)Show();
        timer.Start();
        if(repaint)RenderPet();
    }
    void Save()
    {
        try{Directory.CreateDirectory(Path.GetDirectoryName(file)!);DurableFile.WriteText(file,JsonSerializer.Serialize(memory));}
        catch(IOException){}catch(UnauthorizedAccessException){}
    }
    void Age()
    {
        long now=DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        int steps=(int)Math.Clamp((now-memory.Updated)/600,0,144);
        if(steps>0){
            memory.Food=Math.Max(0,memory.Food-steps);
            memory.Energy=Math.Clamp(memory.Energy+(memory.Sleeping?4:-1)*steps,0,100);
            memory.Updated=now;
        }else if(memory.Updated>now)memory.Updated=now;
    }
    void Say(string action,string message)
    {
        motion=action;speech=message;phase=0;actionUntil=Now+1500;speechUntil=Now+3500;
        timer.Interval=90;RenderPet();
    }
    void Interact(string action)
    {
        Age();
        if(action=="rest"){memory.Sleeping=!memory.Sleeping;Say("rest",memory.Sleeping?"呼噜……陪我安静一会儿。":"醒啦，伸个懒腰！");}
        else if(memory.Sleeping){Say("rest","呼噜……右键可以叫醒我。");}
        else if(action=="feed"){
            bool full=memory.Food>=94;memory.Food=Math.Min(100,memory.Food+20);
            Say("feed",full?"肚子圆滚滚，留到下次吧！":"咔哧！小鱼真香。");
        }else if(action=="play"){
            if(memory.Energy<12)Say("rest","玩累啦，想打个盹。");
            else{memory.Energy-=12;memory.Food=Math.Max(0,memory.Food-5);Say("play","接住啦！再丢一次？");}
        }else Say("pat",memory.Food<30?"蹭蹭你……想吃小鱼。":memory.Energy<25?"陪我坐会儿吧，有点困。":"呼噜呼噜，喜欢这样摸摸头。");
        Save();
    }
    void TickPet()
    {
        // A docked browser can be an owned popup instead of a child HWND.
        // Only raise the pet if that particular popup is covering it in the active cockpit.
        nint page=workspace();
        if(page!=0 && W.IsWindowVisible(page) && W.GetWindow(page,W.GW_OWNER)==cockpit.Handle && !MenuOpen){
            // Limit traversal to the cockpit group, even when other windows reorder.
            int limit=128;
            for(nint below=W.GetWindow(page,2 /* GW_HWNDNEXT */);
                below!=0 && below!=cockpit.Handle && limit-- > 0; below=W.GetWindow(below,2)){
                if(below!=Handle)continue;
                nint previous=W.GetWindow(page,W.GW_HWNDPREV);
                W.SetWindowPos(Handle,previous,0,0,0,0,W.SWP.NOMOVE|W.SWP.NOSIZE|W.SWP.NOACTIVATE|0x0200 /* NOOWNERZORDER */);
                break;
            }
        }
        Age();phase=(phase+1)%1200;
        int count=unread();
        if(count!=lastUnread && count>lastUnread && !quiet && !memory.Sleeping && Now>=speechUntil)
            Say("notice","有 "+count+" 条未读，右键可以查看。");
        lastUnread=count;
        nint fg=W.GetForegroundWindow();
        bool background=fg!=cockpit.Handle && fg!=page && !MenuOpen;
        timer.Interval=Now<actionUntil || pressed ? 120 : background ? 950 :
            memory.Sleeping ? 650 : skin!=null ? 180 : 700;
        RenderPet();
    }
    protected override void OnMouseEnter(EventArgs e)
    {
        base.OnMouseEnter(e);
        if(pressed || memory.Sleeping || Now<nextGreeting || Now<speechUntil)return;
        nextGreeting=Now+12000;
        motion="hello";phase=0;actionUntil=Now+1050;
        timer.Interval=120;RenderPet();
    }
    protected override void OnMouseDown(MouseEventArgs e)
    {
        base.OnMouseDown(e);if(e.Button!=MouseButtons.Left)return;
        pressed=true;dragged=false;down=Cursor.Position;origin=Location;Capture=true;
    }
    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);if(!pressed)return;
        Point p=Cursor.Position;int dx=p.X-down.X,dy=p.Y-down.Y;
        if(!dragged && Math.Abs(dx)<SystemInformation.DragSize.Width/2 && Math.Abs(dy)<SystemInformation.DragSize.Height/2)return;
        dragged=true;var area=cockpit.RectangleToScreen(cockpit.ClientRectangle);
        int w=Math.Max(0,area.Width-Width), h=Math.Max(0,area.Height-Height);
        int x=Math.Clamp(origin.X+dx-area.X,0,w), y=Math.Clamp(origin.Y+dy-area.Y,0,h);
        Location=new Point(area.X+x,area.Y+y);memory.X=w>0?(double)x/w:0;memory.Y=h>0?(double)y/h:0;
    }
    protected override void OnMouseUp(MouseEventArgs e)
    {
        base.OnMouseUp(e);
        if(e.Button==MouseButtons.Right && !pressed){_=OpenMenu(Cursor.Position);return;}
        if(!pressed || e.Button!=MouseButtons.Left)return;
        pressed=false;Capture=false;if(dragged)Save();else Interact("pat");
    }
    async Task OpenMenu(Point at)
    {
        if(MenuOpen)return;
        Age();
        if(StyledMenu==null){OpenNativeMenu(at);return;}
        var items=new System.Text.Json.Nodes.JsonArray(
            Item("info",$"{nickname} · 饱腹 {memory.Food} · 精力 {memory.Energy}",false),
            new System.Text.Json.Nodes.JsonObject{["sep"]=true},
            Item("pat","摸摸头"),Item("feed","喂小鱼"),Item("play","玩毛线球"),
            Item("rest",memory.Sleeping?"叫醒它":"打个盹"),
            new System.Text.Json.Nodes.JsonObject{["sep"]=true},
            Item("inbox","查看待处理窗口",unread()>0));
        object v;
        styledMenuOpen=true;
        try{v=await StyledMenu(items,at);}catch{v=null;}
        finally{styledMenuOpen=false;}
        if(IsDisposed)return;
        if(v is System.Text.Json.Nodes.JsonObject o && o["fallback"]!=null){OpenNativeMenu(at);return;}
        switch(v as string){
            case "pat":Interact("pat");break; case "feed":Interact("feed");break; case "play":Interact("play");break;
            case "rest":Interact("rest");break; case "inbox":openInbox();break;
        }
    }
    static System.Text.Json.Nodes.JsonObject Item(string id,string label,bool enabled=true)=>
        new(){["id"]=id,["label"]=label,["enabled"]=enabled};
    void OpenNativeMenu(Point at){if(!actions.Visible)actions.Show(at);}
    protected override void OnMouseCaptureChanged(EventArgs e){base.OnMouseCaptureChanged(e);if(pressed&&!Capture){pressed=false;if(dragged)Save();}}
    internal bool LastFramePresented { get; private set; }
    void RenderPet()
    {
        if(!IsHandleCreated || !Visible || ClientSize.Width<1 || ClientSize.Height<1)return;
        try {
            if(surface==null || surface.Size!=ClientSize){surface?.Dispose();surface=null;surface=new PetSurface(ClientSize);}
            LastFramePresented=surface.Paint(Handle, DrawPet);
        }catch(Exception e) when(e is System.ComponentModel.Win32Exception or System.Runtime.InteropServices.ExternalException or ArgumentException){
            LastFramePresented=false;Log.Write("pet surface",e.Message);
        }
    }
    void DrawPet(Graphics g)
    {
        g.SmoothingMode=SmoothingMode.AntiAlias;
        float scale=cockpit.DeviceDpi/96f;g.ScaleTransform(scale,scale);
        if(Now<speechUntil){
            var bounds=new RectangleF((BoxWidth-186)/2f,1,186,29);
            bool dark=DarkTheme?.Invoke()==true;
            using var white=new SolidBrush(dark?Color.FromArgb(28,33,44):Color.FromArgb(255,255,255));g.FillRoundedRectangleCompat(white,bounds,10);
            using(var edge=new Pen(dark?Color.FromArgb(58,68,88):Color.FromArgb(214,223,238),1f))g.DrawRoundedRectangleCompat(edge,bounds,10);
            using var text=new SolidBrush(dark?Color.FromArgb(232,237,246):Color.FromArgb(24,32,48));using var font=new Font("Microsoft YaHei UI",9,GraphicsUnit.Point);
            using var format=new StringFormat{Alignment=StringAlignment.Center,LineAlignment=StringAlignment.Center};
            g.DrawString(speech,font,text,bounds,format);
        }
        bool active=Now<actionUntil,play=active&&motion=="play";
        float jump=play?(float)Math.Abs(Math.Sin(phase*.65))*9:active&&motion=="feed"?phase%2*2:0;
        g.TranslateTransform((BoxWidth-bodySize)/2f,38-jump);g.ScaleTransform(bodySize/100f,bodySize/100f);
        if(skin!=null){
            int row = dragged && pressed ? (Cursor.Position.X < down.X ? 2 : 1) : memory.Sleeping ? 6 :
                active ? motion switch { "play" => 4, "pat" => 3, "feed" => 8, "notice" or "hello" => 3, _ => 0 } : 0;
            int column = phase % 8;
            if(row==0 && skin.Height==1144 && !pressed){
                Point pointer=PointToClient(Cursor.Position);
                double dx=pointer.X-Width*.5, dy=pointer.Y-Height*.65;
                double distance=dx*dx+dy*dy;
                if(distance>36 && distance<Width*Width){
                    int direction=((int)Math.Round(Math.Atan2(dx,-dy)*8/Math.PI)+16)%16;
                    row=9+direction/8;column=direction%8;
                }
            }
            g.InterpolationMode=InterpolationMode.HighQualityBicubic;
            g.DrawImage(skin, new Rectangle(4,0,92,100), new Rectangle(column*96,row*104,96,104), GraphicsUnit.Pixel);
        }else DrawCat(g,memory.Sleeping,active&&motion=="pat",phase);
        if(play){using var ball=new SolidBrush(Color.Coral);g.FillEllipse(ball,80,77+phase%3,15,15);}
        if(active && motion=="feed"){using var snack=new SolidBrush(Color.FromArgb(90,177,198));g.FillEllipse(snack,64,52+phase%3,17,9);g.FillPolygon(snack,new Point[]{new(78,56),new(86,51),new(85,61)});}
        if(active && motion=="pat"){using var heart=new SolidBrush(Color.FromArgb(232,103,132));g.FillEllipse(heart,70,7,8,8);g.FillEllipse(heart,77,7,8,8);g.FillPolygon(heart,new Point[]{new(70,12),new(85,12),new(78,21)});}
        if(!quiet && unread()>0){using var dot=new SolidBrush(Color.DeepPink);g.FillEllipse(dot,85,7,9,9);}
    }
    static void DrawCat(Graphics g,bool asleep,bool happy,int tick)
    {
        using var fur=new SolidBrush(Color.FromArgb(238,159,80));using var cream=new SolidBrush(Color.FromArgb(255,233,198));
        using var pink=new SolidBrush(Color.FromArgb(238,144,143));using var dark=new Pen(Color.FromArgb(78,49,43),3){StartCap=LineCap.Round,EndCap=LineCap.Round};
        using var tail=new Pen(fur.Color,10){StartCap=LineCap.Round,EndCap=LineCap.Round};
        g.DrawBezier(tail,65,80,91,91,91,67,85+tick%3,62);
        g.FillEllipse(fur,22,45,52,46);g.FillEllipse(cream,32,61,31,27);
        g.FillEllipse(cream,20,83,21,10);g.FillEllipse(cream,54,83,21,10);
        g.TranslateTransform(0,asleep?5:tick%2);
        g.FillPolygon(fur,new Point[]{new(18,36),new(17,6),new(39,19)});
        g.FillPolygon(fur,new Point[]{new(56,18),new(78,4),new(76,35)});
        g.FillPolygon(pink,new Point[]{new(22,27),new(21,13),new(32,21)});
        g.FillPolygon(pink,new Point[]{new(64,21),new(73,12),new(72,27)});
        g.FillEllipse(fur,14,17,67,48);g.FillEllipse(cream,28,42,39,19);
        if(asleep || happy || tick%9==8){g.DrawArc(dark,27,34,10,7,15,150);g.DrawArc(dark,58,34,10,7,15,150);}
        else{g.FillEllipse(dark.Brush,29,34,5,8);g.FillEllipse(dark.Brush,61,34,5,8);}
        g.FillEllipse(pink,43,43,9,6);g.DrawArc(dark,40,46,8,7,5,165);g.DrawArc(dark,48,46,8,7,10,165);
    }
    protected override void Dispose(bool disposing)
    {
        if(disposing && !disposed){
            disposed=true;
            cockpit.LocationChanged-=Follow;cockpit.SizeChanged-=Follow;cockpit.VisibleChanged-=Follow;cockpit.DpiChanged-=DpiChangedWithOwner;
            timer.Dispose();actions.Dispose();skin?.Dispose();surface?.Dispose();
        }
        base.Dispose(disposing);
    }
}
internal static class PetPainting
{
    internal static void FillRoundedRectangleCompat(this Graphics g,Brush brush,RectangleF r,int radius){
        using var p=new GraphicsPath();int d=radius*2;
        p.AddArc(r.X,r.Y,d,d,180,90);p.AddArc(r.Right-d,r.Y,d,d,270,90);
        p.AddArc(r.Right-d,r.Bottom-d,d,d,0,90);p.AddArc(r.X,r.Bottom-d,d,d,90,90);p.CloseFigure();g.FillPath(brush,p);
    }
    internal static void DrawRoundedRectangleCompat(this Graphics g,Pen pen,RectangleF r,int radius){
        using var p=new GraphicsPath();int d=radius*2;
        p.AddArc(r.X,r.Y,d,d,180,90);p.AddArc(r.Right-d,r.Y,d,d,270,90);
        p.AddArc(r.Right-d,r.Bottom-d,d,d,0,90);p.AddArc(r.X,r.Bottom-d,d,d,90,90);p.CloseFigure();g.DrawPath(pen,p);
    }
}
