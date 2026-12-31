using System.Collections.Concurrent;
using System.ComponentModel;
using System.Net.WebSockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Win32.SafeHandles;

namespace BeyondShell;

// Chrome 调试连接（DevTools 协议）：照 main.js 的 cdpTransport / chromePipe / wsCdp。
// 每个连接的单个读取循环按序解析 UTF-8。只有界面线程能操作请求表、计时器和事件监听器。
internal sealed class Cdp
{
    internal sealed class ProtocolError(int code, string message) : Exception(message) { public int Code => code; }
    int n;
    bool closed;
    readonly Dictionary<int, (TaskCompletionSource<JsonNode> tcs, JsTimer timer, string method)> waiting = new();
    readonly List<Action<JsonNode>> listeners = new();
    readonly Action<byte[]> write;
    readonly bool pipeFrames;
    public Action onClose;

    // main.js 给连接对象临时挂的东西
    public HashSet<string> pages = new();                    // 正在跟着主题的网页会话
    public Dictionary<string, string> pageTarget = new();    // 会话 → 网页 id
    public Task schemeTask;
    public JsonNode browserSchemeResult;
    public string label = "";
    public object tag;                                        // 其它挂件
    public readonly HashSet<string> checkedGeminiPins = new();
    public Dictionary<string, Task<string>> navSess;          // 网页 id → 会话（顶栏用）
    // 关闭回执可能早于网页消失。列表里仍在关闭的页面不能给其他关闭操作作保留页。
    public readonly HashSet<string> navClosing = new();
    public readonly HashSet<string> navCloseAccepted = new();
    public long navCloseRevision;
    public string downloadFolder;
    // 下载记录只属于这个连接。切换环境不共享，连接释放后不保留路径。
    public sealed class Download(string id,string folder,string name)
    {
        public readonly string Id=id, Folder=folder, Name=name;
        public string State="inProgress", Path;
        public double Received, Total;
    }
    public readonly Dictionary<string,Download> downloads = new();
    public readonly List<Download> recentDownloads = new();
    public bool newDownload;
    public bool themeFollowing;
    public bool guardLockLogged;                              // 补丁兜底锁装不上（只记一次日志）
    public bool schemeFixLogged;                              // R50：深浅色被清掉、重设过一次（只记一次日志）
    public string themeRetryScheme;                           // R14：这个主题已经在后台补过一次

    public Cdp(Action<string> write) : this(bytes => write(Encoding.UTF8.GetString(bytes)), false) { }
    Cdp(Action<byte[]> write, bool pipeFrames) { this.write = write; this.pipeFrames = pipeFrames; }

    // 在入队前固定本次参数，队列不持有调用方的可变对象。直接写 UTF-8，
    // 避免注入脚本和媒体响应在界面线程生成等大的 JSON 树和 UTF-16 字符串。
    static readonly object EmptyParams = new();
    internal static byte[] EncodeCommand(int id, string method, object prms, string sessionId, bool pipe)
    {
        if (prms is null or JsonElement { ValueKind: JsonValueKind.Null }) prms = EmptyParams;
        var bytes = string.IsNullOrEmpty(sessionId)
            ? JsonSerializer.SerializeToUtf8Bytes(new { id, method, @params = prms }, J.Opts)
            : JsonSerializer.SerializeToUtf8Bytes(new { id, method, @params = prms, sessionId }, J.Opts);
        // Chrome 管道要求末尾的零字节与正文一起写出，WebSocket 使用独立文本帧。
        if (pipe) Array.Resize(ref bytes, checked(bytes.Length + 1));
        return bytes;
    }

    public bool Closed => closed;

    public Action On(Action<JsonNode> fn) { listeners.Add(fn); return () => listeners.Remove(fn); }

    public Task<JsonNode> Send(string method, object prms = null, int timeout = 20000, string sessionId = null)
    {
        if (closed) return Task.FromException<JsonNode>(new Exception("调试连接已断开"));
        int id = ++n;
        var tcs = new TaskCompletionSource<JsonNode>(TaskCreationOptions.RunContinuationsAsynchronously);
        var timer = Js.SetTimeout(() => { if (waiting.Remove(id)) tcs.TrySetException(new TimeoutException(method + " 超时")); }, timeout);
        waiting[id] = (tcs, timer, method);
        try
        {
            write(EncodeCommand(id, method, prms, sessionId, pipeFrames));
        }
        catch (Exception e) { Fail(e); }
        return tcs.Task;
    }

    public void Receive(string raw)
    {
        JsonNode j; try { j = JsonNode.Parse(raw); } catch { return; }
        Deliver(j);
    }

    // Parse owns its JSON data before the next read overwrites the buffer.
    // Keep the post in the reader loop so a close cannot overtake the final reply.
    internal void ReceiveFrame(MemoryStream frame, Action<Action> post)
    {
        JsonNode message;
        try { message = JsonNode.Parse(frame.GetBuffer().AsSpan(0, checked((int)frame.Length))); }
        catch (System.Text.Json.JsonException) { return; }
        finally
        {
            frame.SetLength(0);
            if (frame.Capacity > 256 * 1024) frame.Capacity = 0;
        }
        if (message is JsonObject) post(() => Deliver(message));
    }

    void Deliver(JsonNode j)
    {
        if (j == null) return;
        Perf.Cdp(J.Truthy(J.Get(j, "method")) ? J.Str(J.Get(j, "method")) : "reply");
        if (J.Truthy(J.Get(j, "id")))
        {
            int id = (int)J.Num(J.Get(j, "id"));
            if (!waiting.Remove(id, out var item)) return;
            item.timer.Clear();
            var err = J.Get(j, "error");
            if (err != null) item.tcs.TrySetException(new ProtocolError((int)J.N0(err, "code"), J.Truthy(J.Get(err, "message")) ? J.Str(J.Get(err, "message")) : "调试请求失败"));
            else item.tcs.TrySetResult(J.Get(j, "result") ?? new JsonObject());
        }
        else if (J.Truthy(J.Get(j, "method")))
        {
            foreach (var fn in listeners.ToArray()) { try { fn(j); } catch (Exception e) { Log.Write("cdp listener", e.Message); } }
        }
    }

    public void Fail(Exception error)
    {
        if (closed) return;
        closed = true;
        foreach (var item in waiting.Values.ToArray()) { item.timer.Clear(); item.tcs.TrySetException(error); }
        waiting.Clear(); listeners.Clear();
        try { onClose?.Invoke(); } catch { }
    }

    public void Close() => Fail(new Exception("调试连接已关闭"));

    // ---- Chrome 私有管道：子进程的 3 号读、4 号写，消息之间用 \0 隔开
    [DllImport("kernel32.dll")]
    static extern bool CancelIoEx(SafeFileHandle file, nint overlapped);
    internal static void ClosePipe(ref FileStream field)
    {
        var pipe = Interlocked.Exchange(ref field, null);
        if (pipe == null) return;
        try { CancelIoEx(pipe.SafeFileHandle, 0); } catch { }
        try { pipe.Dispose(); } catch { }
    }

    internal static void AppendMessage(MemoryStream message, byte[] bytes, int offset, int count)
    {
        if (message.Length + count > 32 * 1024 * 1024) throw new InvalidDataException("调试消息过大");
        message.Write(bytes, offset, count);
    }

    public static Cdp ForPipe(ChromeProc child)
    {
        // Exit can detach either handle while the worker threads are starting.
        var input = Volatile.Read(ref child.Pipe4);
        var output = Volatile.Read(ref child.Pipe3);
        if (input == null || output == null)
        {
            ClosePipe(ref child.Pipe4);
            ClosePipe(ref child.Pipe3);
            throw new IOException("Chrome 调试管道已关闭");
        }
        var outQ = new BlockingCollection<byte[]>();
        Cdp api = null;
        api = new Cdp(bytes =>
        {
            try { outQ.Add(bytes); }
            catch (InvalidOperationException) { Disconnected(); } // includes ObjectDisposedException
        }, pipeFrames: true);
        void Exited(object sender, EventArgs e) => Disconnected();
        api.onClose = () =>
        {
            child.Exited -= Exited;
            try { outQ.CompleteAdding(); } catch (ObjectDisposedException) { }
            ClosePipe(ref child.Pipe4);
            ClosePipe(ref child.Pipe3);
        };
        child.Exited += Exited;
        void Disconnected() => Js.OnUiThread(() => api.Fail(new Exception("Chrome 调试管道已断开")));
        var writer = new Thread(() =>
        {
            try
            {
                foreach (var b in outQ.GetConsumingEnumerable()) { output.Write(b, 0, b.Length); output.Flush(); }
            }
            catch { Disconnected(); }
            finally { Js.Post(() => outQ.Dispose()); }
        }) { IsBackground = true, Name = "cdp-pipe-write" };
        writer.Start();
        var reader = new Thread(() =>
        {
            using var buf = new MemoryStream();
            var chunk = new byte[65536];
            try
            {
                while (true)
                {
                    int got = input.Read(chunk, 0, chunk.Length);
                    if (got <= 0) break;
                    int start = 0;
                    for (int i = 0; i < got; i++)
                    {
                        if (chunk[i] != 0) continue;
                        AppendMessage(buf, chunk, start, i - start);
                        api.ReceiveFrame(buf, Js.Post);
                        start = i + 1;
                    }
                    if (start < got) AppendMessage(buf, chunk, start, got - start);
                }
            }
            catch (Exception e) { Js.Post(() => api.Fail(e)); return; }
            finally { ClosePipe(ref child.Pipe4); }
            Disconnected();
        }) { IsBackground = true, Name = "cdp-pipe-read" };
        reader.Start();
        return api;
    }

    // ---- ADS / 比特：调试端口的 WebSocket
    public static async Task<Cdp> ForWebSocket(string url, int timeoutMs = 8000)
    {
        var ws = new ClientWebSocket();
        ws.Options.KeepAliveInterval = TimeSpan.FromSeconds(30);
        // R67 C#：本机的调试端口直连，不走系统代理（照 Node 的 ws）。默认会走系统代理：开着“自动检测代理设置”时，
        // 第一次连接和之后每隔两分钟都要在界面线程上同步等一次代理探测（可能好几秒）；开着代理软件时还可能被转到代理上连不通
        ws.Options.Proxy = null;
        using (var cts = new CancellationTokenSource(timeoutMs))
        {
            try { await ws.ConnectAsync(new Uri(url), cts.Token); }
            catch (OperationCanceledException) { try { ws.Dispose(); } catch { } throw new Exception("连接浏览器超时（浏览器可能卡住了），请关掉这个窗口再重新打开"); }
            catch { ws.Dispose(); throw; }
        }
        var queue = System.Threading.Channels.Channel.CreateUnbounded<byte[]>(
            new System.Threading.Channels.UnboundedChannelOptions { SingleReader = true });
        var api = new Cdp(bytes =>
        {
            if (!queue.Writer.TryWrite(bytes))
                throw new IOException("调试连接已断开");
        }, pipeFrames: false);
        var stop = new CancellationTokenSource();
        int workers = 2;
        void Stop()
        {
            queue.Writer.TryComplete();
            try { stop.Cancel(); } catch (ObjectDisposedException) { }
        }
        void Finished()
        {
            Stop();
            if (Interlocked.Decrement(ref workers) == 0) { ws.Dispose(); stop.Dispose(); }
        }
        api.onClose = Stop;
        _ = Task.Run(async () =>
        {
            try
            {
                await foreach (var bytes in queue.Reader.ReadAllAsync())
                {
                    if (api.Closed) break;
                    using var deadline = CancellationTokenSource.CreateLinkedTokenSource(stop.Token);
                    deadline.CancelAfter(TimeSpan.FromSeconds(15));
                    await ws.SendAsync(bytes, WebSocketMessageType.Text, true, deadline.Token);
                }
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(2));
                if (ws.State is WebSocketState.Open or WebSocketState.CloseReceived)
                    await ws.CloseOutputAsync(WebSocketCloseStatus.NormalClosure, "", timeout.Token);
            }
            catch (Exception e) { Js.Post(() => api.Fail(e)); }
            finally { Finished(); }
        });
        _ = Task.Run(async () =>
        {
            var buf = new byte[1 << 16];
            using var msg = new MemoryStream();
            try
            {
                while (ws.State == WebSocketState.Open)
                {
                    var r = await ws.ReceiveAsync(buf, stop.Token);
                    if (r.MessageType == WebSocketMessageType.Close) break;
                    AppendMessage(msg, buf, 0, r.Count);
                    if (!r.EndOfMessage) continue;
                    api.ReceiveFrame(msg, Js.Post);
                }
            }
            catch (Exception e) { Js.Post(() => api.Fail(e)); return; }
            finally { Finished(); }
            Js.Post(() => api.Fail(new Exception("调试连接已断开")));
        });
        return api;
    }
}

// 启动 Chrome 并给它两条私有管道（照 Node 的 spawn(stdio: [..., 'pipe', 'pipe'])：
// 通过 STARTUPINFO.lpReserved2 把 0~4 号文件交给子进程的 C 运行库，Chrome 从 3 号读命令、往 4 号写回复）
internal sealed class ChromeProc
{
    public int Pid;
    public FileStream Pipe3;   // 我们写 → Chrome 读
    public FileStream Pipe4;   // Chrome 写 → 我们读
    public event EventHandler Exited;
    public long? ExitCode;     // null = 还在跑（Windows 退出码，无符号）
    SafeProcessHandle handle;
    RegisteredWaitHandle waitReg;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFO
    {
        public int cb; public string lpReserved, lpDesktop, lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2; public nint lpReserved2;
        public nint hStdInput, hStdOutput, hStdError;
    }
    [StructLayout(LayoutKind.Sequential)] struct PROCESS_INFORMATION { public nint hProcess, hThread; public int dwProcessId, dwThreadId; }
    [StructLayout(LayoutKind.Sequential)] struct SECURITY_ATTRIBUTES { public int nLength; public nint lpSecurityDescriptor; public int bInheritHandle; }

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcessW(string app, StringBuilder cmd, nint pa, nint ta, bool inherit, uint flags, nint env, string cwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool CreatePipe(out nint read, out nint write, ref SECURITY_ATTRIBUTES sa, int size);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetHandleInformation(nint h, uint mask, uint flags);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern nint CreateFileW(string name, uint access, uint share, ref SECURITY_ATTRIBUTES sa, uint disp, uint flags, nint tmpl);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(nint h);
    [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(SafeProcessHandle h, out uint code);
    [DllImport("kernel32.dll")] static extern bool TerminateProcess(SafeProcessHandle h, uint code);

    const uint DETACHED_PROCESS = 0x8, CREATE_NEW_PROCESS_GROUP = 0x200, CREATE_UNICODE_ENVIRONMENT = 0x400;
    const int STARTF_USESHOWWINDOW = 0x1, STARTF_USESTDHANDLES = 0x100;
    const byte FOPEN = 0x01, FPIPE = 0x08, FDEV = 0x40;

    public static string Quote(string a)
    {
        if (a.Length > 0 && a.IndexOfAny(new[] { ' ', '\t', '"' }) < 0) return a;
        var sb = new StringBuilder("\"");
        int bs = 0;
        foreach (char c in a)
        {
            if (c == '\\') { bs++; continue; }
            if (c == '"') { sb.Append('\\', bs * 2 + 1); sb.Append('"'); bs = 0; continue; }
            sb.Append('\\', bs); bs = 0; sb.Append(c);
        }
        sb.Append('\\', bs * 2); sb.Append('"');
        return sb.ToString();
    }

    public static ChromeProc Start(string exe, IEnumerable<string> args, bool pipes, bool hidden)
    {
        var sa = new SECURITY_ATTRIBUTES { nLength = Marshal.SizeOf<SECURITY_ATTRIBUTES>(), bInheritHandle = 1 };
        var toClose = new List<nint>();
        nint p3r = 0, p3w = 0, p4r = 0, p4w = 0;
        nint buffer = 0;
        try
        {
            nint nulIn = CreateFileW("NUL", 0x80000000 /*GENERIC_READ*/, 3, ref sa, 3 /*OPEN_EXISTING*/, 0, 0);
            nint nulOut = CreateFileW("NUL", 0x40000000 /*GENERIC_WRITE*/, 3, ref sa, 3, 0, 0);
            toClose.Add(nulIn); toClose.Add(nulOut);
            int count = pipes ? 5 : 3;
            var handles = new nint[count];
            var flags = new byte[count];
            handles[0] = nulIn; handles[1] = nulOut; handles[2] = nulOut;
            flags[0] = flags[1] = flags[2] = (byte)(FOPEN | FDEV);
            if (pipes)
            {
                if (!CreatePipe(out p3r, out p3w, ref sa, 1 << 16)) throw new Win32Exception();
                if (!CreatePipe(out p4r, out p4w, ref sa, 1 << 16)) throw new Win32Exception();
                SetHandleInformation(p3w, 1 /*HANDLE_FLAG_INHERIT*/, 0);   // 我们这头不给子进程
                SetHandleInformation(p4r, 1, 0);
                handles[3] = p3r; flags[3] = (byte)(FOPEN | FPIPE);
                handles[4] = p4w; flags[4] = (byte)(FOPEN | FPIPE);
            }
            int size = 4 + count + 8 * count;
            buffer = Marshal.AllocHGlobal(size);
            Marshal.WriteInt32(buffer, count);
            for (int i = 0; i < count; i++) Marshal.WriteByte(buffer, 4 + i, flags[i]);
            for (int i = 0; i < count; i++) Marshal.WriteInt64(buffer, 4 + count + 8 * i, handles[i]);

            var si = new STARTUPINFO
            {
                cb = Marshal.SizeOf<STARTUPINFO>(), dwFlags = STARTF_USESTDHANDLES | (hidden ? STARTF_USESHOWWINDOW : 0),
                wShowWindow = 0, cbReserved2 = (short)size, lpReserved2 = buffer,
                hStdInput = nulIn, hStdOutput = nulOut, hStdError = nulOut,
            };
            var cmd = new StringBuilder(Quote(exe));
            foreach (var a in args) cmd.Append(' ').Append(Quote(a));
            if (!CreateProcessW(exe, cmd, 0, 0, true, DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_UNICODE_ENVIRONMENT, 0, Path.GetDirectoryName(exe), ref si, out var pi))
                throw new Win32Exception();
            CloseHandle(pi.hThread);
            var cp = new ChromeProc { Pid = pi.dwProcessId, handle = new SafeProcessHandle(pi.hProcess, true) };
            if (pipes)
            {
                CloseHandle(p3r); p3r = 0; CloseHandle(p4w); p4w = 0;   // 子进程那头我们关掉（它已经继承了）
                var write = new SafeFileHandle(p3w, true); p3w = 0;
                var read = new SafeFileHandle(p4r, true); p4r = 0;
                try
                {
                    cp.Pipe3 = new FileStream(write, FileAccess.Write, 1, false);
                    cp.Pipe4 = new FileStream(read, FileAccess.Read, 1, false);
                }
                catch
                {
                    cp.Pipe3?.Dispose();
                    write.Dispose();
                    read.Dispose();
                    cp.handle.Dispose();
                    throw;
                }
            }
            cp.Watch();
            return cp;
        }
        finally
        {
            foreach (var h in toClose) if (h != 0 && h != -1) CloseHandle(h);
            foreach (var h in new[] { p3r, p3w, p4r, p4w }) if (h != 0) CloseHandle(h);
            if (buffer != 0) Marshal.FreeHGlobal(buffer);
        }
    }

    void Watch()
    {
        bool held = false;
        ProcWait wh = null;
        try
        {
            handle.DangerousAddRef(ref held);
            wh = new ProcWait(handle);
            lock (wh)
            {
                waitReg = ThreadPool.RegisterWaitForSingleObject(wh, (_, _) =>
                {
                    try
                    {
                        uint code = 0;
                        try { GetExitCodeProcess(handle, out code); } catch { }
                        Js.Post(() =>
                        {
                            ExitCode = code;
                            Cdp.ClosePipe(ref Pipe3);
                            try { Exited?.Invoke(this, EventArgs.Empty); } catch (Exception e) { Log.Crash("uncaught", e); }
                        });
                    }
                    finally
                    {
                        lock (wh) { try { waitReg.Unregister(null); } finally { try { wh.Dispose(); } finally { handle.DangerousRelease(); } } }
                    }
                }, null, Timeout.Infinite, true);
            }
        }
        catch
        {
            try { wh?.Dispose(); } finally { if (held) handle.DangerousRelease(); }
            throw;
        }
    }

    sealed class ProcWait : WaitHandle { public ProcWait(SafeProcessHandle h) { SafeWaitHandle = new SafeWaitHandle(h.DangerousGetHandle(), false); } }

    public bool HasExited => ExitCode != null;
    public void Kill() { try { TerminateProcess(handle, 1); } catch { } }
}
