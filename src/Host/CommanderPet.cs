using System.Drawing.Drawing2D;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace BeyondShell;

// A single owned tool window sits above both WebView2 and native browser child windows.
internal sealed class CommanderPet : Form
{
    public sealed class Memory
    {
        public double X { get; set; } = .92;
        public double Y { get; set; } = .76;
        public bool Left { get; set; }
        public Dictionary<string,int> Looks { get; set; }=new();
        public Dictionary<string,long> Progress { get; set; }=new();
        public Dictionary<string,long> ActiveMs { get; set; }=new();
        public string MonitorName { get; set; }="";
        public long Typed { get; set; }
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
    // 右键菜单用指挥舱自己的菜单窗口（和界面里的右键菜单同一套样式、跟随深浅色），不再用 Windows 自带的灰色菜单
    readonly Func<JsonArray, Point, Task<object>> showMenu;
    bool menuOpen;
    readonly Memory memory;
    // 桌宠包（pet.json）里自定义的动作和右键菜单。内置动作：pat 摸摸头、feed 喂小鱼、play 玩毛线球、rest 打个盹
    public sealed record PetAction(string Id, string Label, int Row, double Seconds, string[] Say, int Food, int Energy);
    static readonly string[] BuiltIn = { "pat", "feed", "play", "rest" };
    readonly Dictionary<string, PetAction> custom = new();
    List<string> menuOrder = new();
    string clickAction = "pat";   // 左键点它做什么（桌宠包 / 个性化里可以改）
    static readonly Random dice = new();
    Bitmap skin;
    PetSurface surface;
    string nickname = "", speech = "", motion = "";
    long actionUntil, speechUntil, nextGreeting;
    int bodySize, phase, lastUnread, idleRow, dragRow=-1;
    bool roam,walking,dirty;
    long flightStart;
    Point home;
    FlameWindow flame;

    // 独立小面积透明层：火焰可以超出宠物图集，不拦截鼠标，也不创建全屏位图。
    sealed class FlameWindow:Form
    {
        readonly PetSurface pixels;
        protected override bool ShowWithoutActivation=>true;
        protected override CreateParams CreateParams { get {var cp=base.CreateParams;cp.ExStyle|=0x080800a0;return cp;} }
        public FlameWindow(Form owner)
        {
            FormBorderStyle=FormBorderStyle.None;ShowInTaskbar=false;StartPosition=FormStartPosition.Manual;
            Owner=owner;AutoScaleMode=AutoScaleMode.None;ClientSize=new Size(280,96);
            pixels=new PetSurface(ClientSize);
        }
        public void Draw(Point mouth,bool left,int tick)
        {
            Location=new Point(mouth.X-(left?280:0),mouth.Y-48);
            if(!Visible)Show();
            pixels.Paint(Handle,g=>{
                g.SmoothingMode=SmoothingMode.AntiAlias;
                if(left){g.TranslateTransform(280,0);g.ScaleTransform(-1,1);}
                for(int i=30;i>=0;i--){
                    float r=5+i*.82f,x=i*8,y=48+(float)Math.Sin(tick*.6-i*.35)*i*.36f;
                    using var outer=new SolidBrush(Color.FromArgb(158-i*4,255,75+i*3,10));
                    g.FillEllipse(outer,x-r,y-r,2*r,2*r);
                    if(i<23)g.FillEllipse(Brushes.Gold,x-r*.5f,y-r*.5f,r,r);
                }
            });
        }
        protected override void Dispose(bool disposing){if(disposing)pixels?.Dispose();base.Dispose(disposing);}
    }
    void Fly()
    {
        if(flightStart==0)return;
        double u=(Now-flightStart)/8000d;
        if(u>=1){Location=home;flightStart=0;return;}
        var area=Screen.FromControl(this).WorkingArea;
        double theta=u*Math.Tau,weight=Math.Min(1,Math.Min(u,1-u)*6);
        double x=area.X+Math.Max(0,area.Width-Width)*(.5-.48*Math.Cos(theta));
        double y=area.Y+Math.Max(0,area.Height-Height)*(.5-.48*Math.Sin(theta));
        Location=new Point((int)(home.X+(x-home.X)*weight),(int)(home.Y+(y-home.Y)*weight));
    }
    Point destination;
    long nextWalk=Now+15000,nextSave;
    sealed record FormStage(int At,string Name,string Effect,Bitmap Portrait,int Idle=-1,int Drag=-1,string Click="",int Minutes=0);
    long lastUse=Now,perchUntil,escapeAt;
    long Minutes=>memory.ActiveMs.GetValueOrDefault(petKey)/60000;
    FormStage Outfit=>Look>0?levels[Look-1]:null;
    string StageClick=>Outfit is {Click.Length:>0} level && (BuiltIn.Contains(level.Click)||custom.ContainsKey(level.Click))?level.Click:clickAction;
    Screen HomeScreen()=>Screen.AllScreens.FirstOrDefault(x=>x.DeviceName==memory.MonitorName)??Screen.FromControl(cockpit);
    void CountUse(bool active){
        long now=Now,delta=now-lastUse;lastUse=now;
        if(!linked||!active||delta<=0||delta>3000)return;
        int old=Stage;
        memory.ActiveMs[petKey]=Math.Clamp(memory.ActiveMs.GetValueOrDefault(petKey),0,3600000000L)+delta;
        dirty=true;CheckEvolution(old);
    }
    readonly List<FormStage> levels=new();
    string petKey="default";
    bool linked;
    long evolutionEnd;
    int previousLook;
    internal int Stage => levels.TakeWhile(x=>memory.Typed>=x.At && Minutes>=x.Minutes).Count();
    int PinnedLook => memory.Looks.TryGetValue(petKey,out var n) && n>=0 && n<=Stage?n:-1;
    internal int Look => PinnedLook>=0?PinnedLook:Stage;
    internal bool Evolving => Now<evolutionEnd;
    string LevelName(int n)=>n==0?"初始形象":levels[n-1].Name;
    void ClearLevels(){
        foreach(var level in levels)level.Portrait?.Dispose();
        levels.Clear();evolutionEnd=0;
    }
    static Bitmap ReadPortrait(string raw){
        if(raw?.Length!=53248)return null;
        var bytes=new byte[96*104*4];
        if(!Convert.TryFromBase64String(raw,bytes,out int size)||size!=bytes.Length)return null;
        for(int i=0;i<size;i+=4)(bytes[i],bytes[i+2])=(bytes[i+2],bytes[i]);
        var b=new Bitmap(96,104,System.Drawing.Imaging.PixelFormat.Format32bppArgb);
        try{
            var data=b.LockBits(new Rectangle(0,0,96,104),System.Drawing.Imaging.ImageLockMode.WriteOnly,b.PixelFormat);
            try{System.Runtime.InteropServices.Marshal.Copy(bytes,0,data.Scan0,size);}finally{b.UnlockBits(data);}
            return b;
        }catch{b.Dispose();throw;}
    }
    void LoadLevels(JsonNode doc){
        ClearLevels();
        if(doc?["stages"] is JsonArray list)foreach(var node in list.Take(5)){
            if(node is not JsonObject item || item["at"] is not JsonValue v || !v.TryGetValue<int>(out var at) ||
               at<= (levels.LastOrDefault()?.At??0) || at>100000000)continue;
            string Get(string k)=>item[k] is JsonValue value && value.TryGetValue<string>(out var s)?s:"";
            string name=new string(Get("name").Where(c=>!char.IsControl(c)).Take(12).ToArray()).Trim();
            int StageRow(string key)=>item[key] is JsonValue row&&row.TryGetValue<int>(out var n)&&n>=0&&n<16?n:-1;
            levels.Add(new(at,name.Length==0?"进化 "+(levels.Count+1):name,Get("fx") switch{"off"=>"off","ring"=>"ring",_=>"stars"},ReadPortrait(Get("rgba")),StageRow("idle"),StageRow("drag"),Get("click"),item["minutes"] is JsonValue min&&min.TryGetValue<int>(out var minutes)?Math.Clamp(minutes,0,60000):0));
        }
        if(levels.Count==0)levels.AddRange(new FormStage[]{new(1000,"成长","stars",null),new(5000,"成熟","ring",null),new(20000,"最终形态","stars",null)});
    }
    async Task ChooseLook(Point at){
        string key=petKey;
        var options=new JsonArray();
        for(int i=-1;i<=Stage;i++)
            options.Add(new JsonObject{["id"]="look:"+i,["label"]=(PinnedLook==i?"✓  ":"")+(i<0?"跟随成长":LevelName(i)),
                ["hint"]=i<0?"自动更新":i==0?"第 1 阶段":"第 "+(i+1)+" 阶段"});
        menuOpen=true;
        try{
            if(await showMenu(options,at) is not string s || disposed || key!=petKey || !s.StartsWith("look:",StringComparison.Ordinal) ||
               !int.TryParse(s[5..],out int n)||n< -1||n>Stage)return;
            if(n<0)memory.Looks.Remove(key);else memory.Looks[key]=n;
            evolutionEnd=0;Save();RenderPet();
        }catch(Exception e) when(e is InvalidOperationException or ObjectDisposedException){Log.Write("pet look",e.Message);}
        finally{menuOpen=false;}
    }
    static void DrawEvolution(Graphics g,float t,bool ring){
        float glow=MathF.Sin(MathF.PI*t);
        using var halo=new Pen(Color.FromArgb((int)(210*glow),255,207,82),2.2f);
        if(ring){
            for(int j=0;j<3;j++){
                float r=10+((t+j/3f)%1)*39;
                g.DrawEllipse(halo,50-r,50-r,r*2,r*2);
            }
        }else{
            for(int j=0;j<12;j++){
                float a=j*MathF.PI/6+3*t,r=14+33*glow,x=50+r*MathF.Cos(a),y=50+r*MathF.Sin(a),d=4*glow;
                g.DrawLine(halo,x-d,y,x+d,y);g.DrawLine(halo,x,y-d,x,y+d);
            }
        }
    }
    internal void AddTyping(int count)
    {
        if(suspended||disposed||!Visible||count<1||count>500)return;
        int old=Stage;
        memory.Typed=Math.Clamp(memory.Typed,0,1_000_000_000)+count;
        dirty=true;
        CheckEvolution(old);
    }
    void CheckEvolution(int old){
        if(Stage>old){
            Save();
            if(PinnedLook<0 && levels[Stage-1].Effect!="off"){
                previousLook=old;evolutionEnd=Now+1600;timer.Interval=40;
            }
        }
    }
    internal string Performance { get; set; }="balanced";
    internal object Gallery()=>new {asset=petKey,minutes=Minutes,typed=memory.Typed,stage=Stage,look=Look,automatic=PinnedLook<0,
        levels=levels.Select(x=>new {name=x.Name,at=x.At}).ToArray()};
    internal void NoticeAt(int x,int y){
        if(!roam||quiet||suspended||!Visible||pressed||menuOpen||memory.Sleeping||flightStart!=0||Evolving||x<0||y<0||x>10000||y>10000)return;
        var area=Screen.FromControl(cockpit).WorkingArea;
        var p=cockpit.PointToScreen(new Point(cockpit.ClientSize.Width*x/10000,cockpit.ClientSize.Height*y/10000));
        destination=new Point(Math.Clamp(p.X,area.Left,Math.Max(area.Left,area.Right-Width)),Math.Clamp(p.Y-Height/2,area.Top,Math.Max(area.Top,area.Bottom-Height)));
        walking=true;
    }
    void Wander(bool background)
    {
        if(!roam||background||pressed||menuOpen||memory.Sleeping||Now<actionUntil)return;
        var mouse=Cursor.Position;
        var frame=cockpit.RectangleToScreen(cockpit.ClientRectangle);
        var area=Screen.FromControl(this).WorkingArea;
        Point Fit(Point pt)=>new(Math.Clamp(pt.X,area.Left,Math.Max(area.Left,area.Right-Width)),Math.Clamp(pt.Y,area.Top,Math.Max(area.Top,area.Bottom-Height)));
        bool Obstructs(Point pt){
            var body=new Rectangle(pt.X+Width/4,pt.Y+Height/3,Width/2,Height*2/3);
            return body.IntersectsWith(new Rectangle(frame.Left,frame.Bottom-frame.Height/4,frame.Width,frame.Height/4))
                ||body.IntersectsWith(new Rectangle(frame.Right-Width,frame.Top,Width,frame.Height))
                ||body.IntersectsWith(new Rectangle(frame.Left,frame.Top,frame.Width/5,frame.Height));
        }
        if(Now>=escapeAt && !Bounds.Contains(mouse) && Rectangle.Inflate(Bounds,34,34).Contains(mouse)){
            destination=Fit(new Point(Left+(mouse.X<Left+Width/2?Width:-Width),Top-Height/2));
            if(Obstructs(destination))destination=Fit(new Point(frame.Left+frame.Width/3,frame.Top+frame.Height/3));
            walking=true;perchUntil=0;escapeAt=Now+4000;
        }
        if(!walking){
            if(Now<nextWalk||Now<speechUntil||Bounds.Contains(mouse))return;
            var screens=Screen.AllScreens;
            int route=dice.Next(6);
            if(route==4&&screens.Length>1)area=screens[dice.Next(screens.Length)].WorkingArea;
            destination=Fit(new Point(area.Left+dice.Next(Math.Max(1,area.Width-Width)),area.Top+dice.Next(Math.Max(1,area.Height-Height))));
            if(area.IntersectsWith(frame)){
                if(route==1||route==2)destination=Fit(new Point(frame.Right-Width-Width/2,route==1?frame.Top+Height/2:frame.Top+frame.Height/2));
                if(Obstructs(destination))destination=Fit(new Point(frame.Left+frame.Width/3,frame.Top+frame.Height/3));
                if(route==3&&frame.Width>Width*3){
                    destination=Fit(new Point(frame.Left+frame.Width/3,frame.Top-Height+22));
                    if(destination.Y+Height<=frame.Top+45)perchUntil=Now+24000;
                }
            }
            walking=true;
        }
        if(Rectangle.Inflate(new Rectangle(destination,Size),25,25).Contains(mouse)){
            walking=false;nextWalk=Now+5000;perchUntil=0;return;
        }
        int dx=destination.X-Left,dy=destination.Y-Top;
        double distance=Math.Sqrt((double)dx*dx+(double)dy*dy);
        if(distance<9){walking=false;nextWalk=Now+dice.Next(15000,35000);return;}
        Location=new Point(Left+(int)Math.Round(dx*9/distance),Top+(int)Math.Round(dy*9/distance));
    }
    bool suspended, pressed, dragged, quiet, disposed;
    Point down, origin;
    static long Now => Environment.TickCount64;

    public CommanderPet(Form cockpit, string file, Func<int> unread, Action openInbox, Func<nint> workspace, Func<JsonArray, Point, Task<object>> showMenu)
    {
        this.cockpit = cockpit; this.file = file; this.unread = unread; this.openInbox = openInbox; this.workspace = workspace; this.showMenu = showMenu;
        try { memory = JsonSerializer.Deserialize<Memory>(File.ReadAllText(file)) ?? new(); }
        catch { memory = new(); }
        memory.ActiveMs??=new();memory.Looks??=new();LoadLevels(null);
        memory.X = Math.Clamp(memory.X,0,1); memory.Y = Math.Clamp(memory.Y,0,1);
        FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual;
        AutoScaleMode = AutoScaleMode.None; SetStyle(ControlStyles.Opaque, true);
        Owner = cockpit; Cursor = Cursors.Hand;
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
    public void Configure(string name,int size,bool left,string png,bool quietAlerts,string behavior=null,string assetId=null)
    {
        string nextKey=assetId==null?petKey:assetId.Length is >0 and <=128?assetId:"default";
        if(!linked || nextKey!=petKey){
            memory.Progress??=new();
            if(linked)memory.Progress[petKey]=memory.Typed;
            petKey=nextKey;lastUse=Now;perchUntil=0;
            if(memory.Progress.Count>0)memory.Typed=memory.Progress.GetValueOrDefault(petKey);
            memory.Progress[petKey]=memory.Typed;
            linked=true;dirty=true;
        }
        if(behavior!=null)SetBehavior(behavior);
        if(png!=null){
            Bitmap next=null;
            if(!string.IsNullOrEmpty(png)){
                const string prefix="data:image/png;base64,";
                if(!png.StartsWith(prefix,StringComparison.Ordinal)||png.Length>5000000)throw new InvalidDataException("桌宠图片无效");
                var encoded=png.AsSpan(prefix.Length);
                var bytes=new byte[encoded.Length/4*3];
                if(!Convert.TryFromBase64Chars(encoded,bytes,out int length))
                    throw new InvalidDataException("桌宠图片编码无效");
                // 每格 96×104、每行 8 格；标准 9 行或 11 行，自定义动作的桌宠包最多 16 行
                uint pngHeight=length<24?0:System.Buffers.Binary.BinaryPrimitives.ReadUInt32BigEndian(bytes.AsSpan(20,4));
                if(length<24 || !bytes.AsSpan(0,8).SequenceEqual(new byte[]{137,80,78,71,13,10,26,10}) ||
                    System.Buffers.Binary.BinaryPrimitives.ReadUInt32BigEndian(bytes.AsSpan(16,4)) != 768 ||
                    pngHeight%104!=0 || pngHeight/104 is < 9 or > 16)throw new InvalidDataException("桌宠图片尺寸无效");
                using var stream=new MemoryStream(bytes,0,length,false);using var decoded=new Bitmap(stream);next=new Bitmap(decoded);
            }
            skin?.Dispose();skin=next;
        }
        nickname=string.IsNullOrWhiteSpace(name)?"小搭档":name[..Math.Min(24,name.Length)];
        AccessibleName=nickname+" · 指挥舱桌宠"; bodySize=Math.Clamp(size,36,144); quiet=quietAlerts;
        if(memory.Left!=left){memory.Left=left;memory.X=left ? .08 : .92;Save();}
        Follow(null,EventArgs.Empty);
    }
    // pet.json 的 actions / menu（界面那边先清理过，这里再按同样的规矩清理一遍）：
    // actions: [{ id, label, row, seconds, say: [..], food, energy }]，menu: ["pat","feed","自定义id","-",...]
    void SetBehavior(string json)
    {
        custom.Clear();menuOrder=new();clickAction="pat";
        JsonNode doc=null;
        try{doc=string.IsNullOrWhiteSpace(json)?null:JsonNode.Parse(json);}catch(System.Text.Json.JsonException){}
        if(doc is not JsonObject)doc=null;
        LoadLevels(doc);
        roam=doc?["roam"] is JsonValue flag && flag.TryGetValue(out bool on) && on;
        idleRow=Math.Clamp(Int(doc?["idle"],0),0,15);
        dragRow=Math.Clamp(Int(doc?["drag"],-1),-1,15);
        walking=false;
        if(doc?["actions"] is JsonArray list)foreach(var item in list.Take(24)){
            if(item is not JsonObject a)continue;
            string id=Text(a["id"],32);
            if(id.Length==0 || id=="inbox" || id=="-" || custom.ContainsKey(id))continue;
            int row=Int(a["row"],-1);
            if(row is < 0 or > 15)row=BuiltIn.Contains(id)?-1:3;
            var say=(a["say"] is JsonArray lines?lines.Select(x=>Text(x,40)):new[]{Text(a["say"],40)}).Where(x=>x.Length>0).Take(8).ToArray();
            custom[id]=new PetAction(id,Text(a["label"],16),row,Math.Clamp(Num(a["seconds"],1.5),.5,10),say,
                Math.Clamp(Int(a["food"],0),-50,50),Math.Clamp(Int(a["energy"],0),-50,50));
        }
        if(doc?["menu"] is JsonArray order)foreach(var item in order.Take(32)){
            string id=Text(item,32);
            if(id=="-"){if(menuOrder.Count>0 && menuOrder[^1]!="-")menuOrder.Add("-");}
            else if((BuiltIn.Contains(id) || custom.ContainsKey(id) && custom[id].Label.Length>0) && !menuOrder.Contains(id))menuOrder.Add(id);
        }
        while(menuOrder.Count>0 && menuOrder[^1]=="-")menuOrder.RemoveAt(menuOrder.Count-1);
        string click=Text(doc?["click"],32);
        if(BuiltIn.Contains(click) || custom.ContainsKey(click))clickAction=click;
        if(menuOrder.Count==0){
            menuOrder.AddRange(BuiltIn);
            var extra=custom.Values.Where(x=>!BuiltIn.Contains(x.Id) && x.Label.Length>0).Select(x=>x.Id).ToList();
            if(extra.Count>0){menuOrder.Add("-");menuOrder.AddRange(extra);}
        }
        static string Text(JsonNode n,int max){string v=n is JsonValue j && j.TryGetValue(out string t)?t.Trim():"";v=new string(v.Where(c=>!char.IsControl(c)).ToArray());return v.Length>max?v[..max]:v;}
        static double Num(JsonNode n,double fallback)=>n is JsonValue j && j.TryGetValue(out double d) && double.IsFinite(d)?d:fallback;
        static int Int(JsonNode n,int fallback){double d=Num(n,double.NaN);return double.IsNaN(d)?fallback:(int)Math.Round(Math.Clamp(d,-1000,1000));}
    }
    string LabelOf(string id)=>custom.TryGetValue(id,out var a) && a.Label.Length>0?a.Label:id switch{
        "pat"=>"摸摸头","feed"=>"喂小鱼","play"=>"玩毛线球","rest"=>"打个盹",_=>id};
    // 菜单图标：24×24 线条（和指挥舱界面菜单同一种画法）
    static readonly Dictionary<string,string[]> Icons = new(){
        ["pat"]=new[]{"M12 20s-7-4.4-7-9.5A3.8 3.8 0 0 1 12 8a3.8 3.8 0 0 1 7 2.5C19 15.6 12 20 12 20z"},
        ["feed"]=new[]{"M3 12c3-4.5 9-6 13 0-4 6-10 4.5-13 0z","M16 12l5-3.5v7z"},
        ["play"]=new[]{"M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z","M4 9c5 1 11 1 16 0","M4.5 15.5c5-1.5 10-1.5 15 0"},
        ["rest"]=new[]{"M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"},
        ["wake"]=new[]{"M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8z","M12 2v2","M12 20v2","M4.9 4.9l1.4 1.4","M17.7 17.7l1.4 1.4","M2 12h2","M20 12h2"},
        ["custom"]=new[]{"M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z"},
        ["inbox"]=new[]{"M4 13l2.5-7h11l2.5 7v5H4z","M4 13h5l1 2h4l1-2h5"},
    };
    public Action CloseRequested {get;set;}
    async void OpenMenu(Point at)
    {
        try { await OpenMenuCore(at); }
        catch (Exception e) { Log.Write("pet menu", e.Message); }
    }
    async Task OpenMenuCore(Point at)
    {
        if(menuOpen || showMenu==null)return;
        Age();
        var items=new JsonArray{ new JsonObject{["id"]="",["label"]=nickname,["hint"]=$"饱腹 {memory.Food} · 精力 {memory.Energy} · {memory.Typed} 字",["enabled"]=false}, new JsonObject{["sep"]=true} };
        string remaining=Stage<levels.Count&&levels[Stage].Minutes>Minutes?" · "+(levels[Stage].Minutes-Minutes)+" 分钟":"";
        string progress=Stage<levels.Count?$"距下一阶段 {Math.Max(0,levels[Stage].At-memory.Typed)} 字{remaining}":"已达最终阶段";
        items.Add(new JsonObject{["id"]=":appearance",["label"]="显示外观 · "+LevelName(Look),["hint"]=progress});
        foreach(var id in menuOrder){
            if(id=="-"){items.Add(new JsonObject{["sep"]=true});continue;}
            bool wake=id=="rest" && memory.Sleeping;
            items.Add(new JsonObject{["id"]=id,["label"]=wake?"叫醒它":LabelOf(id),
                ["icon"]=new JsonArray((Icons[wake?"wake":BuiltIn.Contains(id)?id:"custom"]).Select(x=>(JsonNode)x).ToArray())});
        }
        int count=unread();
        items.Add(new JsonObject{["sep"]=true});
        items.Add(new JsonObject{["id"]="inbox",["label"]="查看待处理窗口",["hint"]=count>0?count+" 条":"",["enabled"]=count>0,
            ["icon"]=new JsonArray(Icons["inbox"].Select(x=>(JsonNode)x).ToArray())});
        items.Add(new JsonObject{["id"]=":close",["label"]="关闭桌宠"});
        menuOpen=true;
        object picked=null;
        try{picked=await showMenu(items,at);}
        catch(Exception e) when(e is InvalidOperationException or ObjectDisposedException){Log.Write("pet menu",e.Message);}
        finally{menuOpen=false;}
        if(disposed || picked is not string choice || choice.Length==0)return;
        if(choice==":close"){CloseRequested?.Invoke();return;}
        if(choice==":appearance"){await ChooseLook(at);return;}
        if(choice=="inbox")openInbox();else Interact(choice);
    }
    void DpiChangedWithOwner(object sender,DpiChangedEventArgs e)=>Follow(sender,e);
    public void SuspendPet(bool value){if(suspended==value)return;suspended=value;Follow(null,EventArgs.Empty);}
    void Follow(object sender,EventArgs e)
    {
        if(bodySize==0 || suspended || !cockpit.Visible || cockpit.WindowState==FormWindowState.Minimized){
            flightStart=0;flame?.Hide();timer.Stop();Hide();return;
        }
        double dpi=cockpit.DeviceDpi/96d;
        Size=new Size((int)Math.Round(190*dpi),(int)Math.Round((bodySize+56)*dpi));
        var area=roam?HomeScreen().WorkingArea:cockpit.RectangleToScreen(cockpit.ClientRectangle);
        Location=new Point(area.Left+(int)Math.Round(Math.Max(0,area.Width-Width)*memory.X),
            area.Top+(int)Math.Round(Math.Max(0,area.Height-Height)*memory.Y));
        bool repaint=!Visible || sender==null || surface?.Size!=ClientSize;
        if(!Visible)Show();
        timer.Start();
        if(repaint)RenderPet();
    }
    void Save()
    {
        if(linked)memory.Progress[petKey]=memory.Typed;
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
    void Say(string action,string message,double seconds=1.5)
    {
        motion=action;speech=message;phase=0;actionUntil=Now+(long)(seconds*1000);speechUntil=message.Length>0?Now+Math.Max(3500,(long)(seconds*1000)):0;
        timer.Interval=90;RenderPet();
    }
    // 内置动作在桌宠包里改了名字 / 台词 / 动作行时，用桌宠包里的台词
    string Line(string id,string fallback)=>custom.TryGetValue(id,out var a) && a.Say.Length>0?a.Say[dice.Next(a.Say.Length)]:fallback;
    void Interact(string action)
    {
        Age();
        // 睡着时点了别的动作：先醒过来再做（以前只回一句“右键可以叫醒我”，看起来像点了没反应）
        if(memory.Sleeping && action!="rest")memory.Sleeping=false;
        if(!BuiltIn.Contains(action)){
            if(!custom.TryGetValue(action,out var a))return;
            memory.Food=Math.Clamp(memory.Food+a.Food,0,100);memory.Energy=Math.Clamp(memory.Energy+a.Energy,0,100);
            if(a.Label.Contains("绕屏")||a.Label.Contains("全屏飞")||a.Label.Contains("绕着全屏")){
                home=Location;flightStart=Now;walking=false;
            }
            Say("x:"+a.Id,a.Say.Length>0?a.Say[dice.Next(a.Say.Length)]:"",a.Seconds);Save();return;
        }
        if(action=="rest"){memory.Sleeping=!memory.Sleeping;Say("rest",memory.Sleeping?Line("rest","呼噜……陪我安静一会儿。"):"醒啦，伸个懒腰！");}
        else if(action=="feed"){
            bool full=memory.Food>=94;memory.Food=Math.Min(100,memory.Food+20);
            Say("feed",full?"肚子圆滚滚，留到下次吧！":Line("feed","咔哧！小鱼真香。"));
        }else if(action=="play"){
            if(memory.Energy<12)Say("rest","玩累啦，想打个盹。");
            else{memory.Energy-=12;memory.Food=Math.Max(0,memory.Food-5);Say("play",Line("play","接住啦！再丢一次？"));}
        }else Say("pat",memory.Food<30?"蹭蹭你……想吃小鱼。":memory.Energy<25?"陪我坐会儿吧，有点困。":Line("pat","呼噜呼噜，喜欢这样摸摸头。"));
        Save();
    }
    internal nint WorkspaceAnchor(nint host)
    {
        if (disposed || suspended || !IsHandleCreated || !Visible) return 0;
        var h=Handle;
        return W.GetWindow(h,W.GW_OWNER)==host && W.IsWindowVisible(h) && (W.ExStyle(h)&8)==0 ? h : 0;
    }

    void TickPet()
    {
        // A docked browser can be an owned popup instead of a child HWND.
        // Only raise the pet if that particular popup is covering it in the active cockpit.
        nint page=workspace();
        nint fg=W.GetForegroundWindow();
        if(page!=0 && (fg==0 || fg==cockpit.Handle || fg==page) && W.IsWindowVisible(page) && W.GetWindow(page,W.GW_OWNER)==cockpit.Handle && !menuOpen){
            // Limit traversal to the cockpit group, even when other windows reorder.
            int limit=128;
            for(nint below=W.GetWindow(page,2 /* GW_HWNDNEXT */);
                below!=0 && below!=cockpit.Handle && limit-- > 0; below=W.GetWindow(below,2)){
                if(below!=Handle)continue; // Invisible helper windows may be interleaved.
                nint previous=W.GetWindow(page,W.GW_HWNDPREV);
                // At the top of the normal band, inserting after a topmost HWND
                // would make us topmost too. HWND_TOP preserves the normal band.
                if(previous!=0 && (W.ExStyle(previous)&8)!=0)previous=0;
                // Insert immediately above the page, preserving every window above it.
                if(W.GetForegroundWindow()!=fg || W.GetWindow(page,W.GW_OWNER)!=cockpit.Handle)break;
                W.SetWindowPos(Handle,previous,0,0,0,0,W.SWP.NOMOVE|W.SWP.NOSIZE|W.SWP.NOACTIVATE|0x0200 /* NOOWNERZORDER */);
                break;
            }
        }
        Age();phase=(phase+1)%1200;
        int count=unread();
        if(count!=lastUnread && count>lastUnread && !quiet && !memory.Sleeping && Now>=speechUntil)
            Say("notice","有 "+count+" 条未读，右键可以查看。");
        lastUnread=count;
        bool background=fg!=cockpit.Handle && fg!=page && !menuOpen;
        var lastInput=new W.LASTINPUTINFO{cbSize=(uint)System.Runtime.InteropServices.Marshal.SizeOf<W.LASTINPUTINFO>()};
        CountUse(!background&&!suspended&&Visible&&W.GetLastInputInfo(ref lastInput)&&unchecked(W.GetTickCount()-lastInput.dwTime)<60000);
        if(dirty && Now>=nextSave){Save();dirty=false;nextSave=Now+30000;}
        if(flightStart!=0){
            if(background||menuOpen||pressed){flightStart=0;Location=home;}
            else Fly();
        }else if(!Evolving) Wander(background);
        timer.Interval=Evolving || flightStart!=0 ? 40 : walking&&!background&&!pressed&&!menuOpen&&!memory.Sleeping ? 50 : Now<actionUntil || pressed ? 120 : background ? 950 :
            memory.Sleeping ? 650 : skin!=null ? 180 : 700;
        if(Performance=="eco")timer.Interval=Math.Max(timer.Interval,background?1600:pressed||walking||Evolving||flightStart!=0?80:Now<actionUntil?150:320);
        else if(Performance=="smooth" && !background && !pressed && !memory.Sleeping && timer.Interval==180)timer.Interval=135;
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
        flightStart=0;walking=false;perchUntil=0;nextWalk=Now+20000;pressed=true;dragged=false;down=Cursor.Position;origin=Location;Capture=true;
    }
    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);if(!pressed)return;
        Point p=Cursor.Position;int dx=p.X-down.X,dy=p.Y-down.Y;
        if(!dragged && Math.Abs(dx)<SystemInformation.DragSize.Width/2 && Math.Abs(dy)<SystemInformation.DragSize.Height/2)return;
        dragged=true;var screen=Screen.FromPoint(p);
        if(roam)memory.MonitorName=screen.DeviceName;
        var area=roam?screen.WorkingArea:cockpit.RectangleToScreen(cockpit.ClientRectangle);
        int w=Math.Max(0,area.Width-Width), h=Math.Max(0,area.Height-Height);
        int x=Math.Clamp(origin.X+dx-area.X,0,w), y=Math.Clamp(origin.Y+dy-area.Y,0,h);
        Location=new Point(area.X+x,area.Y+y);memory.X=w>0?(double)x/w:0;memory.Y=h>0?(double)y/h:0;
    }
    protected override void OnMouseUp(MouseEventArgs e)
    {
        base.OnMouseUp(e);
        if(e.Button==MouseButtons.Right && !pressed){OpenMenu(Cursor.Position);return;}
        if(!pressed || e.Button!=MouseButtons.Left)return;
        pressed=false;Capture=false;if(dragged)Save();else Interact(StageClick);
    }
    protected override void OnMouseCaptureChanged(EventArgs e){base.OnMouseCaptureChanged(e);if(pressed&&!Capture){pressed=false;if(dragged)Save();}}
    internal bool LastFramePresented { get; private set; }
    void RenderPet()
    {
        if(!IsHandleCreated || !Visible || ClientSize.Width<1 || ClientSize.Height<1)return;
        try {
            if(surface==null || surface.Size!=ClientSize){surface?.Dispose();surface=null;surface=new PetSurface(ClientSize);}
            LastFramePresented=surface.Paint(Handle, DrawPet);
            if(Now<actionUntil && motion.StartsWith("x:") && custom.TryGetValue(motion[2..],out var skill) && skill.Label.Contains("喷火")){
                flame??=new FlameWindow(this);
                var zone=Screen.FromControl(this).WorkingArea;
                bool left=Left+Width/2>zone.Left+zone.Width/2;
                flame.Draw(new Point(Left+Width/2+(left?-1:1)*bodySize/4,Top+Height*2/3),left,phase);
            }else flame?.Hide();
        }catch(Exception e) when(e is System.ComponentModel.Win32Exception or System.Runtime.InteropServices.ExternalException or ArgumentException){
            LastFramePresented=false;Log.Write("pet surface",e.Message);
        }
    }
    void DrawPet(Graphics g)
    {
        g.SmoothingMode=SmoothingMode.AntiAlias;
        float scale=cockpit.DeviceDpi/96f;g.ScaleTransform(scale,scale);
        if(Now<speechUntil){
            // 一行放不下就换行（最多两行，再长用省略号），气泡跟着变高，贴着桌宠头顶
            using var text=new SolidBrush(Color.FromArgb(61,44,36));using var font=new Font("Microsoft YaHei UI",9,GraphicsUnit.Point);
            using var format=new StringFormat{Alignment=StringAlignment.Center,LineAlignment=StringAlignment.Center,Trimming=StringTrimming.EllipsisCharacter};
            var need=g.MeasureString(speech,font,174,format);
            float h=Math.Clamp(need.Height+10,29,44);
            var bounds=new RectangleF(2,46-h,186,h);
            using var white=new SolidBrush(Color.FromArgb(255,250,236));g.FillRoundedRectangleCompat(white,bounds,10);
            g.DrawString(speech,font,text,new RectangleF(8,bounds.Y+3,174,h-6),format);
        }
        bool active=Now<actionUntil,play=active&&motion=="play";
        float jump=play?(float)Math.Abs(Math.Sin(phase*.65))*9:active&&motion=="feed"?phase%2*2:0;
        float t=evolutionEnd==0?1:Math.Clamp(1-(evolutionEnd-Now)/1600f,0,1);
        int visible=t<.5f ? previousLook:Look;
        var portrait=visible>0?levels[visible-1].Portrait:null;
        float grown=bodySize*(1+Math.Min(visible,3)*.05f)*(1-.28f*MathF.Pow(MathF.Sin(t*MathF.PI),6));
        float bodyX=(190-grown)/2f,bodyY=51-jump-(grown-bodySize);
        g.TranslateTransform(bodyX,bodyY);g.ScaleTransform(grown/100f,grown/100f);
        var outfit=visible>0?levels[visible-1]:null;
        int selectedDrag=outfit is {Drag:>=0}?outfit.Drag:dragRow;
        int selectedIdle=outfit is {Idle:>=0}?outfit.Idle:idleRow;
        bool perching=Now<perchUntil&&!active&&!pressed&&!walking;
        if(portrait!=null && skin!=null && (pressed&&dragged?outfit.Drag>=0:active?outfit.Click.Length>0:outfit.Idle>=0))portrait=null;
        if(portrait!=null){
            float lift=2f*MathF.Sin(phase*.4f);
            g.DrawImage(portrait,new RectangleF(4,lift,92,100));
        }else if(skin!=null){
            int rows = skin.Height/104;
            int Built(string id,int row) => custom.TryGetValue(id,out var o) && o.Row>=0 ? o.Row : row;
            int row = dragged && pressed ? (selectedDrag>=0?selectedDrag:Cursor.Position.X < down.X ? 2 : 1) : (memory.Sleeping||perching) ? Built("rest",6) :
                active ? motion switch { "play" => Built("play",4), "pat" => Built("pat",3), "feed" => Built("feed",8), "notice" or "hello" => 3,
                    _ when motion.StartsWith("x:",StringComparison.Ordinal) && custom.TryGetValue(motion[2..],out var c) => c.Row, _ => 0 } : walking ? (destination.X<Left?2:1) : selectedIdle;
            if(row<0 || row>=rows)row=0;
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
        if(visible>0 && portrait==null){
            using var gold=new SolidBrush(visible==1?Color.SandyBrown:visible==2?Color.Silver:visible==3?Color.Gold:visible==4?Color.Turquoise:Color.Orchid);
            g.FillPolygon(gold,new Point[]{new(34,5),new(30,-9),new(41,-3),new(48,-15),new(56,-3),new(66,-9),new(62,5)});
            if(visible>=2)g.FillEllipse(Brushes.DeepSkyBlue,45,-5,6,6);
            if(visible>=3){g.FillEllipse(Brushes.Gold,17,11,6,6);g.FillEllipse(Brushes.Gold,77,5,5,5);}
        }
        if(t<1 && Stage>0)DrawEvolution(g,t,levels[Stage-1].Effect=="ring");
        if(play){using var ball=new SolidBrush(Color.Coral);g.FillEllipse(ball,80,77+phase%3,15,15);}
        if(active && motion=="feed"){using var snack=new SolidBrush(Color.FromArgb(90,177,198));g.FillEllipse(snack,64,52+phase%3,17,9);g.FillPolygon(snack,new Point[]{new(78,56),new(86,51),new(85,61)});}
        if(active && motion=="pat"){using var heart=new SolidBrush(Color.FromArgb(232,103,132));g.FillEllipse(heart,70,7,8,8);g.FillEllipse(heart,77,7,8,8);g.FillPolygon(heart,new Point[]{new(70,12),new(85,12),new(78,21)});}
        // 未读提醒（BT_PET_UNREAD_BADGE_V1）：桌宠头顶右侧一个写着「未读 N」的小胶囊，按屏幕清晰度画，不跟着桌宠缩放变糊
        int count=quiet?0:unread();
        if(count>0){
            g.ResetTransform();g.ScaleTransform(scale,scale);
            string label="未读 "+(count>99?"99+":count.ToString());
            using var font=new Font("Microsoft YaHei UI",8.5f,FontStyle.Bold,GraphicsUnit.Point);
            var size=g.MeasureString(label,font);
            float w=size.Width+10,h=Math.Max(17,size.Height+2);
            float x=Math.Clamp(bodyX+grown*.92f-w*.5f,1,189-w),y=Math.Clamp(bodyY+grown*.04f-h*.35f,1,200);
            var pill=new RectangleF(x,y,w,h);
            using var shadow=new SolidBrush(Color.FromArgb(60,0,0,0));g.FillRoundedRectangleCompat(shadow,new RectangleF(x,y+1.5f,w,h),h/2);
            using var fill=new SolidBrush(Color.FromArgb(240,78,52,40));g.FillRoundedRectangleCompat(fill,pill,h/2);
            using var edge=new Pen(Color.FromArgb(210,246,226,200),1.2f);g.DrawRoundedRectangleCompat(edge,pill,h/2);
            using var white=new SolidBrush(Color.White);
            using var center=new StringFormat{Alignment=StringAlignment.Center,LineAlignment=StringAlignment.Center};
            g.TextRenderingHint=System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
            g.DrawString(label,font,white,new RectangleF(x,y+.5f,w,h),center);
        }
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
        else{using var eyes=new SolidBrush(dark.Color);g.FillEllipse(eyes,29,34,5,8);g.FillEllipse(eyes,61,34,5,8);}
        g.FillEllipse(pink,43,43,9,6);g.DrawArc(dark,40,46,8,7,5,165);g.DrawArc(dark,48,46,8,7,10,165);
    }
    protected override void Dispose(bool disposing)
    {
        if(disposing && !disposed){
            if(dirty)Save();
            disposed=true;
            cockpit.LocationChanged-=Follow;cockpit.SizeChanged-=Follow;cockpit.VisibleChanged-=Follow;cockpit.DpiChanged-=DpiChangedWithOwner;
            ClearLevels();flame?.Dispose();timer.Dispose();skin?.Dispose();surface?.Dispose();
        }
        base.Dispose(disposing);
    }
}
internal static class PetPainting
{
    static GraphicsPath Rounded(RectangleF r,float radius){
        var p=new GraphicsPath();float d=Math.Min(radius*2,Math.Min(r.Width,r.Height));
        p.AddArc(r.X,r.Y,d,d,180,90);p.AddArc(r.Right-d,r.Y,d,d,270,90);
        p.AddArc(r.Right-d,r.Bottom-d,d,d,0,90);p.AddArc(r.X,r.Bottom-d,d,d,90,90);p.CloseFigure();return p;
    }
    internal static void FillRoundedRectangleCompat(this Graphics g,Brush brush,RectangleF r,float radius){
        using var p=Rounded(r,radius);g.FillPath(brush,p);
    }
    internal static void DrawRoundedRectangleCompat(this Graphics g,Pen pen,RectangleF r,float radius){
        using var p=Rounded(r,radius);g.DrawPath(pen,p);
    }
}
