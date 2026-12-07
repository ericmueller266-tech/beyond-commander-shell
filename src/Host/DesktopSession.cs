namespace BeyondShell;

// Windows reports sharing of this particular interactive session. An IP address or
// the presence of remote administration software cannot establish this state.
internal sealed class DesktopSession
{
    internal enum Mode { Unavailable, NoSignal, RemoteLogin, Shared }
    internal const string SharedMessage = "当前桌面正在被远程查看或操作。如果你没有安排远程协助，请立即断网，暂停登录账号。";
    const int SmRemoteControl = 0x2001, SmRemoteSession = 0x1000;
    internal static readonly DesktopSession Current = new();
    readonly object gate = new();
    Mode current = Mode.Unavailable, lastKnown = Mode.NoSignal;
    DateTimeOffset? pendingShare;

    internal static Mode Classify(bool shared, bool remoteLogin) =>
        shared ? Mode.Shared : remoteLogin ? Mode.RemoteLogin : Mode.NoSignal;

    internal static Mode Read()
    {
        try { return Classify(W.GetSystemMetrics(SmRemoteControl) != 0, W.GetSystemMetrics(SmRemoteSession) != 0); }
        catch (DllNotFoundException) { return Mode.Unavailable; }
        catch (EntryPointNotFoundException) { return Mode.Unavailable; }
    }

    internal static string Describe(Mode mode) => mode switch {
        Mode.Shared => SharedMessage,
        Mode.RemoteLogin => "指挥舱运行在 Windows 远程会话中。请核对这次远程登录是否由你或管理员发起。",
        Mode.NoSignal => "Windows 暂未报告桌面共享。此项仅覆盖系统能识别的远程会话。",
        _ => "无法读取 Windows 远程会话状态。"
    };

    internal Mode Refresh()
    {
        lock (gate) {
            var mode = Read();
            if (Update(mode, DateTimeOffset.Now))
                Log.Write("desktop-session", mode.ToString());
            return mode;
        }
    }

    // A notice survives a lock or a short sharing session. A failed query alone
    // cannot establish that sharing ended or that a new episode began.
    internal bool Update(Mode mode, DateTimeOffset time)
    {
        lock (gate) {
            if (current == mode) return false;
            current = mode;
            if (mode != Mode.Unavailable) {
                if (mode == Mode.Shared && lastKnown != Mode.Shared) pendingShare = time;
                lastKnown = mode;
            }
            return true;
        }
    }

    internal string TakeNotice(bool onlyIfCurrentlyShared = false)
    {
        lock (gate) {
            if (pendingShare is not { } time || (onlyIfCurrentlyShared && current != Mode.Shared)) return null;
            pendingShare = null;
            return current == Mode.Shared ? SharedMessage :
                $"Windows 在 {time:MM-dd HH:mm:ss} 检测到这个桌面曾被远程查看或操作。如果你没有安排远程协助，请立即断网，暂停登录账号。";
        }
    }
}
