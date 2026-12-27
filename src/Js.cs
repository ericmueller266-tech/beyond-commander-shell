using System.Globalization;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// 定时器回调通过 UiSched 回到界面线程，避免在计时任务的后台线程操作界面。
// 这个约定只覆盖调度到界面线程的工作。后台任务访问共享状态仍需同步。
internal sealed class JsTimer
{
    readonly CancellationTokenSource stop = new();
    internal readonly CancellationToken Token;
    internal JsTimer() => Token = stop.Token;
    internal bool Cancelled => Token.IsCancellationRequested;
    int cleared;
    public void Clear()
    {
        if (Interlocked.Exchange(ref cleared, 1) != 0) return;
        stop.Cancel();
        stop.Dispose();
    }
}

internal static class Js
{
    public static SynchronizationContext Ui;
    public static TaskScheduler UiSched;
    public static int UiThreadId;

    public static void Init()
    {
        // 照常用 WinForms 的，只是包一层记排队 / 运行时间（找卡顿用，见 Perf.cs）
        Ui = new TimedContext(SynchronizationContext.Current ?? new WindowsFormsSynchronizationContext());
        SynchronizationContext.SetSynchronizationContext(Ui);
        UiSched = TaskScheduler.FromCurrentSynchronizationContext();
        UiThreadId = Environment.CurrentManagedThreadId;
    }

    public static bool OnUi => Environment.CurrentManagedThreadId == UiThreadId;

    // Date.now()
    public static long Now => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    public static JsTimer SetTimeout(Action fn, double ms = 0)
    {
        var h = new JsTimer();
        double wait = double.IsFinite(ms) ? Math.Clamp(ms, 0, int.MaxValue) : 0;
        long due = System.Diagnostics.Stopwatch.GetTimestamp() + (long)(wait * System.Diagnostics.Stopwatch.Frequency / 1000);
        Task delay;
        try { delay = Task.Delay(TimeSpan.FromMilliseconds(wait), h.Token); }
        catch (ObjectDisposedException) when (h.Cancelled) { return h; }
        delay.ContinueWith(_ =>
            {
                if (h.Cancelled) return;
                h.Clear();
                LateBy(fn, due);
                Safe(fn, "timer");
            }, CancellationToken.None, TaskContinuationOptions.None, UiSched);
        return h;
    }

    // 定时器到点后又等了多久才轮到（界面线程忙）
    static void LateBy(Action fn, long due)
    {
        double late = (System.Diagnostics.Stopwatch.GetTimestamp() - due) * 1000.0 / System.Diagnostics.Stopwatch.Frequency;
        if (late >= 150) Perf.Late(Perf.Name(fn), late);
    }

    public static void ClearTimeout(JsTimer t) => t?.Clear();

    public static JsTimer SetInterval(Action fn, double ms)
    {
        var h = new JsTimer();
        void Next()
        {
            double wait = double.IsFinite(ms) ? Math.Clamp(ms, 1, int.MaxValue) : 1;
            long due = System.Diagnostics.Stopwatch.GetTimestamp() + (long)(wait * System.Diagnostics.Stopwatch.Frequency / 1000);
            Task delay;
            try { delay = Task.Delay(TimeSpan.FromMilliseconds(wait), h.Token); }
            catch (ObjectDisposedException) when (h.Cancelled) { return; }
            delay.ContinueWith(_ =>
            {
                if (h.Cancelled) return;
                LateBy(fn, due);
                Safe(fn, "interval");
                if (!h.Cancelled) Next();
            }, CancellationToken.None, TaskContinuationOptions.None, UiSched);
        }
        Next();
        return h;
    }

    // queueMicrotask / setImmediate：排到界面线程队列里
    public static void Post(Action fn)
    {
        if (Ui == null) { Safe(fn, "post"); return; }
        Ui.Post(s => Safe((Action)s, "post"), fn);   // 把 fn 当 state 传：卡顿记录里能看到是哪一段
    }

    // 在界面线程上跑（已经在界面线程就直接跑）
    public static void OnUiThread(Action fn)
    {
        if (OnUi) Safe(fn, "ui"); else Post(fn);
    }

    // await sleep(ms)。R67 C#：sleep(0) 要真的让一下（照 JS 的 setTimeout(r, 0)）：先让排着的事（比如刚发出去的界面刷新）做完再接着往下。
    // Task.Delay(0) 是“已经完成”的任务，await 它不会让，后面一大段同步的窗口操作会把界面刷新压到后面
    public static Task Sleep(double ms)
    {
        double wait = Math.Max(0, double.IsFinite(ms) ? ms : 0);
        if (wait > 0) return Task.Delay(TimeSpan.FromMilliseconds(wait));
        var tcs = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        Post(() => tcs.TrySetResult());
        return tcs.Task;
    }

    public static void Safe(Action fn, string where)
    {
        long t0 = System.Diagnostics.Stopwatch.GetTimestamp();
        try { fn(); }
        catch (Exception e) { Log.Crash("uncaught", e); }
        finally
        {
            // 排到界面线程的（post）由 TimedContext 记；定时器在这里记，名字准
            if (where != "post") { double ms = Perf.Ms(t0); if (ms >= 60) Perf.Ran(where + " " + Perf.Name(fn), ms); }
        }
    }

    // 不等结果的 Promise：出错只记日志（照 unhandledRejection）
    public static void Fire(Task t)
    {
        if (t == null) return;
        if (t.IsCompleted) { if (t.IsFaulted) Log.Crash("unhandled rejection", t.Exception?.GetBaseException()); return; }
        t.ContinueWith(x => Log.Crash("unhandled rejection", x.Exception?.GetBaseException()),
            CancellationToken.None, TaskContinuationOptions.OnlyOnFaulted, TaskScheduler.Default);
    }

    public static async Task Catch(Task t, Action<Exception> onError = null)
    {
        try { await t; } catch (Exception e) { onError?.Invoke(e); }
    }

    public static async Task<T> Catch<T>(Task<T> t, T fallback = default, Action<Exception> onError = null)
    {
        try { return await t; } catch (Exception e) { onError?.Invoke(e); return fallback; }
    }

    // 带超时的等待：超时抛错（照 Promise.race + setTimeout reject）
    public static async Task<T> WithTimeout<T>(Task<T> t, int ms, string message)
    {
        using var cts = new CancellationTokenSource();
        if (await Task.WhenAny(t, Task.Delay(ms, cts.Token)) != t)
        {
            _ = t.ContinueWith(x => { _ = x.Exception; }, TaskContinuationOptions.OnlyOnFaulted);
            throw new TimeoutException(message);
        }
        cts.Cancel();
        return await t;
    }

    public static string S(object v)
    {
        // JS 里 String(x) / 拼字符串的样子
        switch (v)
        {
            case null: return "";
            case string s: return s;
            case bool b: return b ? "true" : "false";
            case double d: return Num(d);
            case float f: return Num(f);
            case int i: return i.ToString(CultureInfo.InvariantCulture);
            case long l: return l.ToString(CultureInfo.InvariantCulture);
            case uint ui: return ui.ToString(CultureInfo.InvariantCulture);
            case nint n: return ((long)n).ToString(CultureInfo.InvariantCulture);
            case JsonNode jn: return J.Str(jn) ?? jn.ToJsonString();
            case Exception e: return e.Message;
            default: return Convert.ToString(v, CultureInfo.InvariantCulture) ?? "";
        }
    }

    public static string Num(double d)
    {
        if (double.IsNaN(d)) return "NaN";
        if (double.IsPositiveInfinity(d)) return "Infinity";
        if (double.IsNegativeInfinity(d)) return "-Infinity";
        if (d == Math.Floor(d) && Math.Abs(d) < 1e15) return ((long)d).ToString(CultureInfo.InvariantCulture);
        return d.ToString("R", CultureInfo.InvariantCulture);
    }

    public static string Join(IEnumerable<object> parts, string sep = " ") => string.Join(sep, parts.Select(S));

    // JS 的 Number(x) || 0
    public static double ToNum(object v)
    {
        switch (v)
        {
            case null: return 0;
            case double d: return double.IsFinite(d) ? d : 0;
            case int i: return i;
            case long l: return l;
            case nint n: return (long)n;
            case bool b: return b ? 1 : 0;
            case string s:
                return double.TryParse(s.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var r) && double.IsFinite(r) ? r : 0;
            case JsonNode jn: return J.Num(jn);
            default: return 0;
        }
    }

    public static bool Test(string pattern, string s, RegexOptions o = RegexOptions.None) => s != null && Regex.IsMatch(s, pattern, o);

    public static string Slice(string s, int start, int? end = null)
    {
        if (s == null) return "";
        int len = s.Length;
        int a = start < 0 ? Math.Max(0, len + start) : Math.Min(start, len);
        int b = end == null ? len : (end < 0 ? Math.Max(0, len + end.Value) : Math.Min(end.Value, len));
        return b > a ? s.Substring(a, b - a) : "";
    }

    // Array.from(str).slice(0, n).join('')：按“字”（含表情的代理对）截
    public static string Chars(string s, int n)
    {
        if (string.IsNullOrEmpty(s)) return "";
        var e = StringInfo.GetTextElementEnumerator(s);
        var sb = new StringBuilder();
        int i = 0;
        while (i < n && e.MoveNext()) { sb.Append(e.GetTextElement()); i++; }
        return sb.ToString();
    }

    public static string RandomId(int len = 4)
    {
        const string abc = "0123456789abcdefghijklmnopqrstuvwxyz";
        var sb = new StringBuilder();
        for (int i = 0; i < len; i++) sb.Append(abc[Random.Shared.Next(abc.Length)]);
        return sb.ToString();
    }

    public static string Base36(long v)
    {
        const string abc = "0123456789abcdefghijklmnopqrstuvwxyz";
        if (v == 0) return "0";
        var sb = new StringBuilder();
        bool neg = v < 0; ulong u = (ulong)(neg ? -v : v);
        while (u > 0) { sb.Insert(0, abc[(int)(u % 36)]); u /= 36; }
        return (neg ? "-" : "") + sb;
    }

    public static string IsoNow() => DateTime.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
}

// JSON：照 JS 对象的宽松用法（缺了就是 undefined/null，不抛错）
internal static class J
{
    public static readonly JsonSerializerOptions Opts = new()
    {
        IncludeFields = true,
        PropertyNamingPolicy = null,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        WriteIndented = false,
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.Never,
        NumberHandling = System.Text.Json.Serialization.JsonNumberHandling.AllowNamedFloatingPointLiterals,
    };
    public static readonly JsonSerializerOptions Pretty = new(Opts) { WriteIndented = true };

    public static JsonNode Node(object v)
    {
        if (v == null) return null;
        if (v is JsonNode n) return n.Parent != null ? n.DeepClone() : n;
        return JsonSerializer.SerializeToNode(v, v.GetType(), Opts);
    }

    public static string Stringify(object v, bool pretty = false)
    {
        if (v == null) return "null";
        if (v is JsonNode n) return n.ToJsonString(pretty ? Pretty : Opts);
        return JsonSerializer.Serialize(v, v.GetType(), pretty ? Pretty : Opts);
    }

    public static JsonNode Parse(string s)
    {
        try { return string.IsNullOrEmpty(s) ? null : JsonNode.Parse(s, documentOptions: new JsonDocumentOptions { AllowTrailingCommas = true }); }
        catch { return null; }
    }

    public static JsonNode ParseOrThrow(string s) => JsonNode.Parse(s, documentOptions: new JsonDocumentOptions { AllowTrailingCommas = true });

    public static T To<T>(JsonNode n) where T : class
    {
        try { return n == null ? null : n.Deserialize<T>(Opts); } catch { return null; }
    }

    public static JsonNode Get(JsonNode n, string key) => n is JsonObject o && o.TryGetPropertyValue(key, out var v) ? v : null;
    public static JsonNode At(JsonNode n, params object[] path)
    {
        var cur = n;
        foreach (var p in path)
        {
            if (cur == null) return null;
            if (p is string k) cur = Get(cur, k);
            else if (p is int i) cur = cur is JsonArray a && i >= 0 && i < a.Count ? a[i] : null;
            else return null;
        }
        return cur;
    }

    public static bool Has(JsonNode n, string key) => n is JsonObject o && o.ContainsKey(key);

    public static JsonValueKind Kind(JsonNode n)
    {
        if (n == null) return JsonValueKind.Null;
        if (n is JsonObject) return JsonValueKind.Object;
        if (n is JsonArray) return JsonValueKind.Array;
        try { return n.GetValueKind(); } catch { return JsonValueKind.Undefined; }
    }

    // JsonNode 按需构造字典和解码字符串。选用主文件或备份前遍历，避免重复键和错误代理对到使用时才报错。
    internal static void Materialize(JsonNode node)
    {
        if (node is JsonObject obj)
        {
            foreach (var pair in obj) Materialize(pair.Value);
        }
        else if (node is JsonArray arr)
        {
            foreach (var item in arr) Materialize(item);
        }
        else if (IsStr(node)) _ = node.GetValue<string>();
    }

    public static bool IsStr(JsonNode n) => Kind(n) == JsonValueKind.String;
    public static bool IsNum(JsonNode n) => Kind(n) == JsonValueKind.Number;
    public static bool IsObj(JsonNode n) => n is JsonObject;
    public static bool IsArr(JsonNode n) => n is JsonArray;

    // 字符串值（不是字符串就按 JS 的 String() 转；null → null）
    public static string Str(JsonNode n)
    {
        switch (Kind(n))
        {
            case JsonValueKind.String: return n.GetValue<string>();
            case JsonValueKind.Number: return Js.Num(NumVal(n));
            case JsonValueKind.True: return "true";
            case JsonValueKind.False: return "false";
            case JsonValueKind.Null: case JsonValueKind.Undefined: return null;
            default: return n.ToJsonString();
        }
    }

    public static string Str(JsonNode n, string key) => Str(Get(n, key));
    // String(x || '')
    public static string S(JsonNode n, string key) => Truthy(Get(n, key)) ? Str(Get(n, key)) : "";
    public static string S(JsonNode n) => Truthy(n) ? Str(n) : "";

    public static double Num(JsonNode n)
    {
        switch (Kind(n))
        {
            case JsonValueKind.Number: return NumVal(n);
            case JsonValueKind.String:
                var s = n.GetValue<string>().Trim();
                if (s.Length == 0) return 0;
                return double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var r) ? r : double.NaN;
            case JsonValueKind.True: return 1;
            case JsonValueKind.False: return 0;
            case JsonValueKind.Null: return 0;
            default: return double.NaN;
        }
    }
    public static double Num(JsonNode n, string key) => Num(Get(n, key));

    static double NumVal(JsonNode n)
    {
        var v = n.AsValue();
        if (v.TryGetValue<double>(out var d)) return d;
        if (v.TryGetValue<int>(out var i)) return i;
        if (v.TryGetValue<long>(out var l)) return l;
        if (v.TryGetValue<float>(out var f)) return f;
        if (v.TryGetValue<uint>(out var ui)) return ui;
        if (v.TryGetValue<ulong>(out var ul)) return ul;
        if (v.TryGetValue<short>(out var sh)) return sh;
        if (v.TryGetValue<byte>(out var by)) return by;
        if (v.TryGetValue<decimal>(out var m)) return (double)m;
        if (v.TryGetValue<JsonElement>(out var e) && e.ValueKind == JsonValueKind.Number) return e.GetDouble();
        return double.NaN;
    }
    // Number(x) || 0
    public static double N0(JsonNode n) { var d = Num(n); return double.IsFinite(d) ? d : 0; }
    public static double N0(JsonNode n, string key) => N0(Get(n, key));

    public static bool Truthy(JsonNode n)
    {
        switch (Kind(n))
        {
            case JsonValueKind.Null: case JsonValueKind.Undefined: case JsonValueKind.False: return false;
            case JsonValueKind.True: return true;
            case JsonValueKind.String: return n.GetValue<string>().Length > 0;
            case JsonValueKind.Number: { var d = NumVal(n); return d != 0 && !double.IsNaN(d); }
            default: return true;
        }
    }
    public static bool Truthy(JsonNode n, string key) => Truthy(Get(n, key));
    public static bool IsTrue(JsonNode n) => Kind(n) == JsonValueKind.True;
    public static bool IsFalse(JsonNode n) => Kind(n) == JsonValueKind.False;

    public static JsonArray Arr(JsonNode n) => n as JsonArray ?? new JsonArray();
    public static JsonArray Arr(JsonNode n, string key) => Get(n, key) as JsonArray ?? new JsonArray();
    public static IEnumerable<JsonNode> Items(JsonNode n) => n is JsonArray a ? a : Enumerable.Empty<JsonNode>();

    public static JsonObject Obj(params (string k, object v)[] kv)
    {
        var o = new JsonObject();
        foreach (var (k, v) in kv) o[k] = Node(v);
        return o;
    }

    public static JsonNode Clone(JsonNode n) => n?.DeepClone();
}
