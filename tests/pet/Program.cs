using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
namespace BeyondShell;

internal static class Log { public static void Write(params object[] args) {} }

internal static class Program
{
    static void Check(bool condition, string name)
    {
        if (!condition) throw new Exception(name);
        Console.WriteLine("PASS " + name);
    }
    static void Invoke(Form pet, string name, params object[] args) =>
        typeof(CommanderPet).GetMethod(name, BindingFlags.Instance | BindingFlags.NonPublic).Invoke(pet,args);

    [STAThread]
    static void Main()
    {
        string path=Path.Combine(Path.GetTempPath(),Guid.NewGuid()+".json");
        try {
            using var owner=new Form { Size=new Size(820,600), StartPosition=FormStartPosition.Manual, Location=new Point(20,20) };
            using var page=new Panel { Dock=DockStyle.Fill };
            owner.Controls.Add(page);owner.Show();
            using var dock=new Form { FormBorderStyle=FormBorderStyle.None, ShowInTaskbar=false, Bounds=owner.RectangleToScreen(owner.ClientRectangle) };
            nint active=page.Handle;
            int unread=1;
            using var pet=new CommanderPet(owner,path,()=>unread,()=>{},()=>active,(items,at)=>Task.FromResult<object>(null));
            pet.Configure("栗子",70,false,"",false);
            Application.DoEvents();
            Check(pet.Visible && pet.Owner==owner && !pet.ShowInTaskbar,"owned companion over embedded child");
            Check(pet.LastFramePresented,"Windows accepted the transparent animation surface");
            // 没有未读角标时，气泡文字也要独立启用平滑绘制。
            unread=0;
            Invoke(pet,"Say","notice","收到 2 条新消息",1.5);
            using(var bubble=new Bitmap(460,460))
            using(var draw=Graphics.FromImage(bubble)){
                draw.TextRenderingHint=System.Drawing.Text.TextRenderingHint.SingleBitPerPixelGridFit;
                Invoke(pet,"DrawPet",draw);
                Check(draw.TextRenderingHint==System.Drawing.Text.TextRenderingHint.AntiAliasGridFit,"speech is smoothed without unread badge");
            }
            unread=1;
            var petHandle=pet.Handle;
            dock.Show(owner);active=dock.Handle;
            W.SetWindowPos(dock.Handle,0,0,0,0,0,W.SWP.NOMOVE|W.SWP.NOSIZE|W.SWP.NOACTIVATE);
            W.SetForegroundWindow(dock.Handle);
            Invoke(pet,"TickPet");
            Check(pet.Visible && pet.Handle==petHandle,"same companion after switching to docked workspace");
            bool above=false;
            for(nint h=W.GetWindow(dock.Handle,W.GW_HWNDPREV);h!=0;h=W.GetWindow(h,W.GW_HWNDPREV))if(h==pet.Handle){above=true;break;}
            Check(above && (W.ExStyle(pet.Handle)&8)==0,"companion above docked browser without becoming topmost");
            bool Above(nint a,nint b){
                for(nint h=W.GetWindow(b,W.GW_HWNDPREV);h!=0;h=W.GetWindow(h,W.GW_HWNDPREV))
                    if(h==a)return true;
                return false;
            }
            const uint reorder=W.SWP.NOMOVE|W.SWP.NOSIZE|W.SWP.NOACTIVATE|W.SWP.NOOWNERZORDER;
            using(var helper=new Form{ShowInTaskbar=false}){
                // Chromium can leave an invisible, unrelated HWND between the two popups.
                W.SetWindowPos(dock.Handle,0,0,0,0,0,reorder);
                W.SetWindowPos(helper.Handle,dock.Handle,0,0,0,0,reorder);
                Check(Above(dock.Handle,helper.Handle)&&Above(helper.Handle,petHandle),"hidden helper interleaved");
                var fg=W.GetForegroundWindow();
                Invoke(pet,"TickPet");
                Check(Above(petHandle,dock.Handle)&&W.GetForegroundWindow()==fg,"restore pet across hidden helper without taking focus");
            }
            dock.Hide();active=page.Handle;
            var click=new MouseEventArgs(MouseButtons.Left,1,90,75,0);
            Invoke(pet,"OnMouseDown",click);
            var original=pet.Location;
            var cursor=Cursor.Position;
            // Supply the previous pointer sample without moving the user's cursor.
            typeof(CommanderPet).GetField("down",BindingFlags.Instance|BindingFlags.NonPublic).SetValue(pet,new Point(cursor.X+110,cursor.Y+75));
            Invoke(pet,"OnMouseMove",click);Invoke(pet,"OnMouseUp",click);
            Check(original!=pet.Location,"drag moves the companion");
            foreach(string action in new[]{"pat","feed","play","rest"})Invoke(pet,"Interact",action);
            var state=JsonSerializer.Deserialize<CommanderPet.Memory>(File.ReadAllText(path));
            Check(state.Sleeping && state.Food==81 && state.Energy==68,"feeding, playing and sleep persist");
            var afterDrag=pet.Location;
            pet.SuspendPet(true);Check(!pet.Visible,"locked cockpit hides companion");
            pet.SuspendPet(false);Check(pet.Visible,"unlock restores companion");
            owner.Hide();Check(!pet.Visible,"tray hides companion");
            owner.Show();Check(pet.Visible,"restoring owner restores companion");
            pet.Dispose();
            JsonArray shown=null;string answer=null;
            using var restored=new CommanderPet(owner,path,()=>0,()=>{},()=>active,(items,at)=>{shown=items;return Task.FromResult<object>(answer);});
            string growth=JsonSerializer.Serialize(new {stages=new[]{new {at=2,name="幼龙",fx="ring",rgba=new string('A',53248)},new {at=5,name="成年",fx="stars",rgba=""}}});
            restored.Configure("栗子",70,false,"",false,growth,"test-pet");
            restored.AddTyping(2);
            Check(restored.Stage==1 && restored.Look==1 && restored.Evolving,"typing unlocks evolution");
            Invoke(restored,"RenderPet");
            answer="look:0";Invoke(restored,"ChooseLook",Cursor.Position);
            restored.AddTyping(3);
            Check(restored.Stage==2 && restored.Look==0 && !restored.Evolving,"first look stays pinned while leveling");
            using(var reopened=new CommanderPet(owner,path,()=>0,()=>{},()=>active,null)){
                reopened.Configure("栗子",70,false,"",false,growth,"test-pet");
                Check(reopened.Stage==2 && reopened.Look==0,"pin survives restart");
            }
            answer="look:-1";Invoke(restored,"ChooseLook",Cursor.Position);
            Check(restored.Look==2,"follow growth restores final look");
            restored.Configure("第二只",70,false,"",false,growth,"another");
            Check(restored.Stage==0 && restored.Look==0,"new pet starts independently");
            restored.AddTyping(2);
            restored.Configure("栗子",70,false,"",false,growth,"test-pet");
            Check(restored.Stage==2 && restored.Look==2,"switching pets preserves progress");
            restored.Performance="eco";
            Invoke(restored,"TickPet");
            answer=null;
            restored.Configure("栗子",70,false,"",false,"");
            Check(restored.Location==afterDrag,"drag position survives restart");
            owner.Location=new Point(owner.Left+12,owner.Top+9);
            Check(restored.Location==new Point(afterDrag.X+12,afterDrag.Y+9),"companion follows owner");
            // 右键菜单：指挥舱的菜单（JSON 菜单项），桌宠包里自定义的动作和顺序
            Invoke(restored,"Interact","rest");   // 叫醒（上面睡着了）
            restored.Configure("栗子",70,false,null,false,
                "{\"actions\":[{\"id\":\"dance\",\"label\":\"跳个舞\",\"row\":4,\"say\":[\"看我转圈！\"],\"food\":-3,\"seconds\":2},{\"id\":\"pat\",\"label\":\"揉揉脸\"}],\"menu\":[\"pat\",\"dance\",\"-\",\"rest\",\"bogus\"]}");
            Invoke(restored,"OpenMenu",Cursor.Position);
            var labels=shown?.OfType<JsonObject>().Select(x=>(string)x["label"]).Where(x=>x!=null).ToList()??new();
            Check(labels.Contains("揉揉脸") && labels.Contains("跳个舞") && labels.Contains("打个盹") && !labels.Contains("喂小鱼") && !labels.Contains("bogus"),"menu follows the pet pack");
            Check(labels.IndexOf("揉揉脸")<labels.IndexOf("跳个舞") && labels.IndexOf("跳个舞")<labels.IndexOf("打个盹") && labels.TakeLast(2).SequenceEqual(new[]{"查看待处理窗口","关闭桌宠"}),"menu keeps the pack order and provides a close action");
            int closed=0;restored.CloseRequested=()=>closed++;
            answer=":close";Invoke(restored,"OpenMenu",Cursor.Position);
            Check(closed==1,"close action requests a persisted change");
            int food=JsonSerializer.Deserialize<CommanderPet.Memory>(File.ReadAllText(path)).Food;
            answer="dance";Invoke(restored,"OpenMenu",Cursor.Position);
            Check(JsonSerializer.Deserialize<CommanderPet.Memory>(File.ReadAllText(path)).Food==Math.Max(0,food-3),"picking a custom action runs it");
            restored.Configure("栗子",70,false,null,false,"");
            Invoke(restored,"OpenMenu",Cursor.Position);
            labels=shown.OfType<JsonObject>().Select(x=>(string)x["label"]).Where(x=>x!=null).ToList();
            Check(labels.Contains("摸摸头") && labels.Contains("喂小鱼") && labels.Contains("玩毛线球"),"a pet without a pack keeps the built-in menu");
            // 睡着时点「喂小鱼」：先醒过来再喂（以前只说“右键可以叫醒我”，像没反应）
            var before=JsonSerializer.Deserialize<CommanderPet.Memory>(File.ReadAllText(path));
            if(!before.Sleeping){Invoke(restored,"Interact","rest");before=JsonSerializer.Deserialize<CommanderPet.Memory>(File.ReadAllText(path));}
            Check(before.Sleeping,"pet is asleep before the check");
            answer="feed";Invoke(restored,"OpenMenu",Cursor.Position);
            restored.Configure("栗子",70,false,null,false,"{\"roam\":true}");
            Invoke(restored,"OnMouseDown",click);
            cursor=Cursor.Position;
            typeof(CommanderPet).GetField("down",BindingFlags.Instance|BindingFlags.NonPublic).SetValue(restored,new Point(cursor.X+80,cursor.Y+60));
            Invoke(restored,"OnMouseMove",click);Invoke(restored,"OnMouseUp",click);
            var roamingPosition=restored.Location;
            restored.SuspendPet(true);restored.SuspendPet(false);
            Check(restored.Location==roamingPosition,"roaming position survives hide and restore");
            var after=JsonSerializer.Deserialize<CommanderPet.Memory>(File.ReadAllText(path));
            Check(!after.Sleeping && after.Food==Math.Min(100,before.Food+20),"an action while asleep wakes it and runs the action");
        }finally { File.Delete(path); }
    }
}
