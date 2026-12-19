using System.Text.Json;
using System.Text.Json.Nodes;

namespace BeyondShell;

internal static partial class Core
{
    // The page owns the conversation mapping. Only a random reminder id crosses
    // the bridge, so a click cannot navigate to an arbitrary URL.
    sealed class ReplyCard : Form
    {
        protected override bool ShowWithoutActivation => true;
        protected override CreateParams CreateParams {
            get { var cp=base.CreateParams;cp.ExStyle|=0x08000080;return cp; }
        }
        readonly NotifyIcon icon;
        readonly System.Windows.Forms.Timer watch = new(){Interval=700};
        static readonly List<ReplyCard> open=new();
        static readonly List<(PatchPage page,int ctx,Tab tab,string id,string name)> waiting=new();
        static void Drain()
        {
            while(!quitting && open.Count<20 && waiting.Count>0){
                var item=waiting[0];waiting.RemoveAt(0);
                if(!Live(item.page,item.ctx,item.tab))continue;
                var card=new ReplyCard(item.page,item.tab,item.id,item.name);
                open.Add(card);Stack();card.watch.Start();
                if(appLock?.Locked!=true)card.Reveal();
            }
        }
        public readonly PatchPage Page;
        readonly int context;
        readonly Tab tab;
        readonly string token;
        bool opening;
        public static void Update(PatchPage page,Tab tab,string token,string name,bool read)
        {
            waiting.RemoveAll(x=>!Live(x.page,x.ctx,x.tab) || (read && x.page==page && x.ctx==page.ctx && x.id==token));
            foreach(var expired in open.Where(x=>!x.Live()).ToList())expired.Dispose();
            var old=open.FirstOrDefault(x=>x.Page==page && x.context==page.ctx && x.token==token);
            if(read){old?.Dispose();return;}
            if(old!=null || waiting.Any(x=>x.page==page && x.ctx==page.ctx && x.id==token))return;
            waiting.Add((page,page.ctx,tab,token,name));
            Drain();
        }
        void Reveal()
        {
            Show();
            try{icon.Visible=true;icon.ShowBalloonTip(10000,"回复时间到了",Text,ToolTipIcon.Info);}catch{}
        }
        public static void Stack()
        {
            var area=Screen.FromHandle(hostHwnd).WorkingArea;
            int x=area.Right-14,y=area.Bottom-14;
            foreach(var card in UnreadCard.Open.Cast<Form>().Concat(open)){
                if(y-card.Height<area.Top){x-=card.Width+10;y=area.Bottom-14;}
                card.Location=new Point(Math.Max(area.Left,x-card.Width),y-card.Height);
                y-=card.Height+10;
            }
        }
        bool Live()=>Live(Page,context,tab);
        static bool Live(PatchPage Page,int context,Tab tab)=>!quitting && tabs.Contains(tab) && Page.ctx==context && !Page.cdp.Closed &&
            (sdLinks.GetValueOrDefault(tab.key)==Page || sessionAlive(Page));
        ReplyCard(PatchPage page,Tab t,string id,string who)
        {
            Page=page;context=page.ctx;tab=t;token=id;
            Text=dispName(tab.key,tab.name)+" · "+string.Concat(who.Where(c=>c<'\u2066'||c>'\u2069'));
            FormBorderStyle=FormBorderStyle.None;StartPosition=FormStartPosition.Manual;
            ShowInTaskbar=false;TopMost=true;BackColor=Color.FromArgb(36,104,222);
            Padding=new Padding(2);ClientSize=new Size(332,88);
            var button=new Button{Dock=DockStyle.Fill,BackColor=Color.FromArgb(242,247,255),
                FlatStyle=FlatStyle.Flat,ForeColor=Color.FromArgb(20,47,95),TextAlign=ContentAlignment.MiddleLeft,
                Padding=new Padding(12,0,8,0),UseMnemonic=false,AutoEllipsis=true,Cursor=Cursors.Hand,
                Font=new Font("Microsoft YaHei UI",10),Text="回复时间到了  ·  点击回到会话\r\n"+Text};
            button.FlatAppearance.BorderSize=0;Controls.Add(button);
            icon=new NotifyIcon{Icon=mainWin.Icon??SystemIcons.Application,Text="出海指挥舱 · 回复提醒"};
            button.Click+=(_,_)=>Js.Fire(OpenChat());icon.BalloonTipClicked+=(_,_)=>Js.Fire(OpenChat());
            icon.Click+=(_,_)=>Js.Fire(OpenChat());
            watch.Tick+=(_,_)=>{
                if(!Live()){Dispose();return;}
                bool locked=appLock?.Locked==true;
                if(locked&&Visible){Hide();icon.Visible=false;}
                else if(!locked&&!Visible)Reveal();
            };
        }
        async Task OpenChat()
        {
            if(opening||!Live()||appLock?.Locked==true)return;
            opening=true;
            try{
                workspaceTray.Restore();select(tab.id,true,sendSelection);
                long selected=selectionEpoch;
                if(Page.sid!=null)await Page.cdp.Send("Page.bringToFront",new{},2000,Page.sid);
                if(!Active())return;
                var arg=JsonSerializer.Serialize(token);
                bool Active()=>selected==selectionEpoch&&Live()&&activeTab()==tab&&appLock?.Locked!=true;
                async Task<string> Read(string expr)=>J.Str(J.At(await patchEval(Page,expr,2000),"result","value"));
                var target=await Read("globalThis.__btReplyTarget?.("+arg+")");
                if(!Active())return;
                await patchEval(Page,"globalThis.__btReplyJump?.("+arg+")",3000);
                if(sdLinks.GetValueOrDefault(tab.key)!=Page||target?.StartsWith("signal:")!=true)return;
                await Task.Delay(350);
                if(!Active()||await Read("globalThis.__sdGate?.thread()")==target)return;
                // Virtualized rows may be absent. Only open a known conversation by its original ID.
                if(Guid.TryParseExact(target[7..],"D",out _)){
                    var id=JsonSerializer.Serialize(target[7..]);
                    var jumpScript=$$"""
                    (()=>{
                      const id={{id}},actions=window.reduxActions?.conversations;
                      if(window.ConversationController?.get(id)?.id!==id||typeof actions?.showConversation!=='function')return false;
                      actions.showConversation({conversationId:id});return true;
                    })()
                    """;
                    foreach(var world in Page.signalWorlds){
                        if(!Active()||await Read("globalThis.__btReplyTarget?.("+arg+")")!=target||!Active())return;
                        var result=await Page.cdp.Send("Runtime.evaluate",new{contextId=world,expression=jumpScript,returnByValue=true},1500);
                        if(J.IsTrue(J.At(result,"result","value")))break;
                    }
                    await Task.Delay(700);
                }
                if(Active()&&await Read("globalThis.__sdGate?.thread()")!=target&&Active())
                    toast("未能定位提醒会话，请在列表中选择对应联系人。","warn");
            }catch{if(Live()&&activeTab()==tab&&appLock?.Locked!=true)toast("未能定位提醒会话，请在列表中打开对应联系人。","warn");}
            finally{opening=false;}
        }
        protected override void Dispose(bool disposing)
        {
            if(disposing && open.Remove(this)){watch.Dispose();icon.Dispose();Stack();Drain();}
            base.Dispose(disposing);
        }
    }

    static async Task<JsonNode> SignalTyping(PatchPage page,int ctx,string key,JsonNode d)
    {
        var thread=J.S(d,"thread");
        if(page.green||page.ctx!=ctx||sdLinks.GetValueOrDefault(key)!=page||!thread.StartsWith("signal:")||
            thread.Length is <8 or >150||appLock?.Locked==true)return JsonNode.Parse("{\"ok\":false}");
        var id=JsonSerializer.Serialize(thread[7..]);
        var on=J.IsTrue(J.Get(d,"on"))?"true":"false";
        var script=$$"""
        (()=>{
          const id={{id}},on={{on}},c=window.ConversationController?.get(id);
          if(!window.ConversationController)return null;
          if(!c||c.id!==id||typeof c.bumpTyping!=='function'||typeof c.onTypingPauseTimeout!=='function')return false;
          const owned=window.__btClockTyping??=new Set();
          if(!on){if(owned.delete(id))c.onTypingPauseTimeout();return true;}
          if(!owned.has(id)){
            const rows=document.querySelectorAll('.module-conversation-list__item--contact-or-conversation--is-selected[data-id]');
            if(rows.length!==1||rows[0].dataset.id!==id)return false;
          }
          if((typeof c.isBlocked==='function'?c.isBlocked():c.isBlocked) || c.get?.('left') || c.get?.('isBlocked'))return false;
          c.bumpTyping();
          if(!c.typingPauseTimer)return false;
          owned.add(id);return true;
        })()
        """;
        // The Signal model lives in its application world, separate from the toolbar.
        foreach(var world in page.signalWorlds){
            if(page.ctx!=ctx||!SdAlive(key,page)||appLock?.Locked==true)break;
            var r=await page.cdp.Send("Runtime.evaluate",new{contextId=world,expression=script,returnByValue=true},1500);
            var value=J.At(r,"result","value");
            if(value==null)continue;
            return new JsonObject{["ok"]=J.IsTrue(value)};
        }
        return new JsonObject{["ok"]=false};
    }
}
