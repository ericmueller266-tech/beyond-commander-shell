using System.Text.Json.Nodes;

namespace BeyondShell;

internal sealed class LaunchIntent { public bool quiet; public long epoch; }

// {x, y, w, h}
internal sealed class Rc
{
    public int x, y, w, h;
    public Rc() { }
    public Rc(int x, int y, int w, int h) { this.x = x; this.y = y; this.w = w; this.h = h; }
    public Rc Copy() => new(x, y, w, h);
    public override string ToString() => $"{x},{y},{w},{h}";
}

// 界面报上来的显示区（CSS 像素）
internal sealed class HostRectIn { public double x, y, w, h, radius; public long epoch; public int? activeId; }

// main.js 的 tabs[] 和 pending[] 里的对象：JS 里随手往上挂字段，这里先列全（两种共用一个类）
internal sealed class Tab
{
    public nint glassHandle;
    public int glassAlpha;
    public long glassRetryAt;
    // ---- 身份
    public int id;
    public string type = "", name = "", key = "", userId, bitId;
    public bool ordinary;
    public nint hwnd;
    public uint windowPid;
    public bool OwnsWindow => hwnd != 0 && windowPid != 0 && W.Pid(hwnd) == windowPid;
    public string mode = "child";
    public Rc home;
    public long style, exstyle;
    public Cdp pipe, cdp;
    public ChromeProc child;
    public System.Diagnostics.Process proc;
    public int port;
    public int unread;
    public bool unreadInitialized;
    public int signalWebPort,signalProfilePort;
    public long signalSyncAt;
    public string signalSyncWarning;
    public bool signalSyncing,signalRecovering,signalTrayArmed;
    public long signalWakeAfter;
    public Func<Task> signalWake;
    public Dictionary<int,int> signalCounts = new();
    public Tab launchRecord;

    // ---- 启动中（pending）
    public uint pid, pidHint;
    public long deadline, nextScan, started;
    public string dir, executable, patchError = "";
    public string extDir;   // ADS / 比特：从浏览器进程的 --user-data-dir 找到的资料文件夹（读扩展列表用）
    public bool quiet, patchLoaded;
    public long? selectionEpoch;
    public LaunchIntent launchIntent;
    public Action finishRestore;
    public bool restoring;
    public string serial = "", seq = "", remark = "";
    public string wsUrl;
    public JsonNode data;
    public bool hidden;   // 要不要也认隐藏的窗口
    public Task pidLookup;
    public bool stowed;
    public long nextEmbedTry;
    public bool embedWarned;

    // ---- 显示 / 摆放
    public bool frozenKnown;
    public bool deferred, parked, pendingReveal, lifted, liftBusy, frozen, frozenBusy, nativeBar, gestureHidden, hideAfterSwitch, tooBig;
    public bool? wantShown;
    public nint pendingHideWindow;
    public long pendingRevealAt, selectAt, pickedAt, busyUntil, revealedAt, placedAt, prewarmAt, liftedAt, liftFailAt, lowerAt, hideAfterSwitchAt;
    public int busyTries;
    public bool parkPending, parkLogged, hungLogged, hideLogged, sizeLogged;
    public long parkRetryAt;
    public long coverHideAt, coverLogAt;
    public long holdUntil;          // 先别露出来，等网页好了（Core.F4_Hold.cs）
    public bool freshWorkbench;     // 新建的窗口：等工作台加载好再露出来   // 弹窗开着时它自己冒出来：上次藏它 / 上次记日志的时间
    public string clipKey = "";
    public int? topH;
    public int topHTries;
    public bool topHLogged;
    public long topHAt, topGateAt;
    public bool topMeasuring;
    public long topRetryAfter;
    public long workbenchHealAt;   // 上次因为工作台打不开而刷新它的时间   // 第一次显示前已经（在看不见的状态下）量过原生顶栏
    public int? topCand;
    public long topCandAt;
    public string topVia;
    public int inL, inR, inB;
    public long? hiddenSince;
    public string patchHealth = "";
    public int patchRepairs;   // 补丁被停用后自动重装过几次
    public long returnedFocusAt;
    public bool needActivation;
    public bool settled;
    public JsTimer sizeCheckTimer, nudgeTimer;
    public JsonNode vpInfo;
    public Rc liftExpectR;

    // 浏览器主题采样
    public string capColorS;
    public bool? capFgB;
    public string capTheme;
    public long capColorAt;

    // ---- 输入 / 焦点
    public bool addressEditing, shellEditing;
    public PagePointer pagePointer;
    public long shellIntentAt;
    public JsTimer inputWakeTimer, shortcutWakeTimer, modeWakeTimer;
    public string inputWakeSkip;
    public long inputWakeOkAt, inputWakeAt, inputWakeFrom;
    public bool inputWakeLogged;
    public (long layout, long at)? inputLayoutNotice;
    public JsonNode inputModeSample;
    public string inputLang;
    public JsonNode lastShortcutResult;
    public string lastImeRole;
    public long lastImeRoleAt;
    public (string target, nint hwnd, uint pid)? editorFocusV;
    public long fgAt;
    public bool gestureRefocus;

    // ---- 自己的顶栏
    public string navActive;
    public List<JsonObject> navPages;
    public bool navReady;
    public int themeCursor;
    public int navMisses;
    public long navMissSince;       // 顶栏从什么时候开始读不到（读到了清零）
    public long navRetryAt;
    public int navFailures;
    public string navRetryUrl;
    public JsonNode navView;
    public long navRevision, navIntent;
    public List<string> navOrder;
    public Task<JsonObject> navReading;
    public bool navPolling, navErrLogged;
    public long navCheckAt;
    public string navSig;
    public JsonNode navHistory;
    public Dictionary<string, Task<object>> openingPins;
    Cdp pinConnection;
    HashSet<string> boundPins = new();
    public HashSet<string> PinBindings(Cdp connection)
    {
        if (!ReferenceEquals(pinConnection, connection))
        {
            pinConnection = connection;
            boundPins.Clear();
        }
        return boundPins;
    }

    // ---- 其它
    public long unreadRevision;
    public Core.UnreadSources unreadSources;
    public (int count, Dictionary<int,int> signals, long at)? pendingDecrease;
    public bool unreadQueued, unreadReading;
    public long themeWrongAt;
    public long? themeCheckFor;
    public (string key, long at)? lastFixV;
    public object switchStatObj;
    public (nint focus, long layout, int native)? inputModeSampleV;
    public string lastShortcutResultS;
    public long nativeMinUntil, nativeMinEpoch;
    public bool loose;
    public string title;
}
