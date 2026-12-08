namespace SignalTrayFixture {
using System;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;
/* production presenter */

// Only the number window is replaced. The STA, event dispatch and timers are real.
public sealed class AccountTrayBadge : IDisposable
{
    internal static readonly ManualResetEvent drawn = new ManualResetEvent(false);
    internal static readonly ManualResetEvent closed = new ManualResetEvent(false);
    internal static int thread;
    internal static int changes;
    public bool IsDisposed { get; private set; }
    public AccountTrayBadge(int pid,string number) {}
    public void ShellChanged() { changes++; }
    public void HideBadge() {}
    public void RefreshPosition() { thread=Thread.CurrentThread.ManagedThreadId; drawn.Set(); }
    public void Dispose() { IsDisposed=true; closed.Set(); }
}
public static class Regression
{
    public static void Run()
    {
        var item = new SignalTrayPresenter(123,"4");
        try {
            if(!AccountTrayBadge.drawn.WaitOne(4000) || AccountTrayBadge.thread==Thread.CurrentThread.ManagedThreadId)
                throw new Exception("Badge waits on the panel message pump");
            var owner=(Control)typeof(SignalTrayPresenter).GetField("ready",BindingFlags.Static|BindingFlags.NonPublic).GetValue(null);
            var flags=BindingFlags.Instance|BindingFlags.NonPublic;
            var timer=(System.Windows.Forms.Timer)owner.GetType().GetField("timer",flags).GetValue(owner);
            var route=owner.GetType().GetMethod("QueueShellRefresh",flags);
            foreach(string type in new[]{"NotifyIconOverflowWindow","TopLevelWindowForOverflowXamlIsland"}){
                int count=0;
                owner.Invoke((Action)delegate {
                    timer.Stop();
                    AccountTrayBadge.drawn.Reset();
                    count=AccountTrayBadge.changes;
                    route.Invoke(owner,new object[]{"UnrelatedWindow"});
                });
                if(AccountTrayBadge.drawn.WaitOne(80))throw new Exception("Unrelated window woke badge");
                owner.Invoke((Action)delegate { route.Invoke(owner,new object[]{type}); });
                if(!AccountTrayBadge.drawn.WaitOne(1500) || AccountTrayBadge.changes==count)
                    throw new Exception("Flyout open did not invalidate the cached position");
            }
        } finally { item.Dispose(); }
        if(!AccountTrayBadge.closed.WaitOne(1500))throw new Exception("Badge not retired");
        SignalTrayPresenter.Shutdown();
        Console.WriteLine("PASS: independent tray STA, both overflow event routes, cache invalidation and cleanup.");
    }
}
}
