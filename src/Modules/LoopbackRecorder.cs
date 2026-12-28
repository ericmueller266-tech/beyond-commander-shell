using System.Diagnostics;
using System.Runtime.InteropServices;

namespace BeyondShell;

// 录电脑正在放出来的声音（Windows 的“环回录音”：录默认扬声器 / 耳机的输出，不录麦克风，也不碰任何网页）。
// 边录边压成 16 kHz 单声道（语音识别用这个就够了），10 分钟约 19 MB；只放在内存里，不写硬盘。
// 没有音频包时不会补帧。收到静音标记的包仍按帧数送入零值样本，避免读取无效缓冲区。
internal sealed class LoopbackRecorder : IDisposable
{
    public const int OutRate = 16000;
    public const int MaxSeconds = 600;
    internal sealed class SpeechMix(int rate)
    {
        readonly int window = rate / 100;
        readonly float step = 200f / rate;
        int count;
        double energy, combined;
        float blend, target;

        internal float Mix(float sum, float left, float right, float center, int channels, bool hasCenter = false)
        {
            float mono = sum / channels;
            if (channels == 2)
            {
                energy += left * left + right * right;
                combined += mono * mono;
                if (++count >= window)
                {
                    target = energy > 1e-8 && combined < energy * 0.008 ? 1 : 0;
                    count = 0;
                    energy = combined = 0;
                }
                blend += Math.Clamp(target - blend, -step, step);
                mono += (left - mono) * blend;
            }
            else if (hasCenter) mono = 0.6f * center + 0.4f * mono;
            return Math.Clamp(mono, -1f, 1f);
        }
    }
    const float SoundPeak = 0.02f;   // 约 -34 dB：比这响才算“有声音”

    readonly object gate = new();
    readonly List<short> samples = new();
    readonly Stopwatch clock = Stopwatch.StartNew();
    volatile Thread thread;
    volatile bool stopping;
    long lastSoundMs = -1, firstSoundMs = -1;

    public volatile string Error = "";
    public volatile bool Interrupted;
    public bool Running => thread?.IsAlive == true;
    public bool HeardSound => Interlocked.Read(ref firstSoundMs) >= 0;
    // 一开始（按下后不到半秒）就有声音：多半是先放的、后按的录制，开头可能没录全
    public bool StartedMidSound => Interlocked.Read(ref firstSoundMs) is >= 0 and < 500;
    public long MsSinceSound => clock.ElapsedMilliseconds - Math.Max(0, Interlocked.Read(ref lastSoundMs));
    public long ElapsedMs => clock.ElapsedMilliseconds;
    public volatile float Level;
    public double Seconds { get { lock (gate) return samples.Count / (double)OutRate; } }

    public void Start()
    {
        lock (gate)
        {
            if (thread != null || stopping) throw new InvalidOperationException("已经在录了");
            clock.Restart();
            thread = new Thread(Run) { IsBackground = true, Name = "loopback-record" };
            thread.SetApartmentState(ApartmentState.MTA);
            thread.Start();
        }
    }

    public void Stop()
    {
        Thread current;
        lock (gate) { stopping = true; current = thread; }
        if (current?.Join(3000) == true)
            lock (gate) if (thread == current) thread = null;
    }
    public void Dispose() => Stop();

    // 录到的声音：16 kHz、16 位、单声道的 WAV
    public byte[] Wav()
    {
        short[] pcm; lock (gate) pcm = samples.ToArray();
        using var ms = new MemoryStream(44 + pcm.Length * 2);
        using var w = new BinaryWriter(ms);
        int data = pcm.Length * 2;
        w.Write("RIFF"u8); w.Write(36 + data); w.Write("WAVE"u8);
        w.Write("fmt "u8); w.Write(16); w.Write((short)1); w.Write((short)1); w.Write(OutRate); w.Write(OutRate * 2); w.Write((short)2); w.Write((short)16);
        w.Write("data"u8); w.Write(data);
        foreach (var s in pcm) w.Write(s);
        w.Flush();
        return ms.ToArray();
    }

    // ---- 录音线程
    double acc;
    int accCount, phase;

    // 录音期间输入采样率固定。每个输入帧积累 OutRate 个单位，满 rate 输出一帧。
    // 低于 16 kHz 时同一帧可能覆盖两个输出点，高于时仍取区间平均值。
    internal void Push(float s, int rate)
    {
        acc += s; accCount++;
        phase += OutRate;
        if (phase < rate) return;
        double v = acc / accCount; acc = 0; accCount = 0;
        short x = (short)Math.Clamp(Math.Round(v * 32767), short.MinValue, short.MaxValue);
        lock (gate)
        {
            // 设备按整包交付，转写按输出样本数限时。末包只保留上限以内的样本。
            const int limit = OutRate * MaxSeconds;
            if (samples.Count >= limit) return;
            samples.Add(x);
            phase -= rate;
            if (phase >= rate && samples.Count < limit) { samples.Add(x); phase -= rate; }
        }
    }

    void Run()
    {
        object enumObj = null, clientObj = null, captureObj = null;
        IMMDevice device = null;
        nint mix = 0;
        bool started = false;
        IAudioClient client = null;
        try
        {
            enumObj = new MMDeviceEnumeratorCom();
            var enumerator = (IMMDeviceEnumerator)enumObj;
            int hr = enumerator.GetDefaultAudioEndpoint(0 /* eRender */, 1 /* eMultimedia */, out device);
            if (hr < 0 || device == null) { Error = hr == unchecked((int)0x80070490) ? "这台电脑没有可用的扬声器 / 耳机" : "找不到放声音的设备（" + Hex(hr) + "）"; return; }
            var iid = typeof(IAudioClient).GUID;
            hr = device.Activate(ref iid, 0x17 /* CLSCTX_ALL */, 0, out clientObj);
            if (hr < 0) { Error = "打不开声音设备（" + Hex(hr) + "），检查 Windows 音频服务是否开着"; return; }
            client = (IAudioClient)clientObj;
            hr = client.GetMixFormat(out mix);
            if (hr < 0 || mix == 0) { Error = "读不到声音格式（" + Hex(hr) + "）"; return; }

            int tag = (ushort)Marshal.ReadInt16(mix, 0), channels = (ushort)Marshal.ReadInt16(mix, 2), rate = Marshal.ReadInt32(mix, 4);
            int block = (ushort)Marshal.ReadInt16(mix, 12), bits = (ushort)Marshal.ReadInt16(mix, 14);
            bool isFloat = tag == 3, hasCenter=false;
            if (tag == 0xFFFE)
            {
                if((ushort)Marshal.ReadInt16(mix,16)<22){Error="声音设备返回的扩展格式不完整";return;}
                hasCenter=channels>=3&&(Marshal.ReadInt32(mix,20)&7)==7;
                var sub = Marshal.PtrToStructure<Guid>(mix + 24);
                isFloat = sub == new Guid("00000003-0000-0010-8000-00aa00389b71");
                if (!isFloat && sub != new Guid("00000001-0000-0010-8000-00aa00389b71")) { Error = "不支持这种声音格式"; return; }
            }
            else if (tag != 1 && tag != 3) { Error = "不支持这种声音格式"; return; }
            if (channels is <1 or >32 || rate is <8000 or >768000 || block != channels*(bits/8) || (isFloat ? bits != 32 : bits is not (16 or 24 or 32))) { Error = "不支持这种声音格式"; return; }
            if (block <= 0 || (long)block * rate > 16 * 1024 * 1024) { Error = "录音缓冲区过大"; return; }

            hr = client.Initialize(0 /* shared */, 0x00020000 /* LOOPBACK */, 10_000_000 /* 1 秒缓冲 */, 0, mix, 0);
            if (hr < 0) { Error = "没能开始录音（" + Hex(hr) + "）"; return; }
            var capIid = typeof(IAudioCaptureClient).GUID;
            hr = client.GetService(ref capIid, out captureObj);
            if (hr < 0) { Error = "没能开始录音（" + Hex(hr) + "）"; return; }
            var capture = (IAudioCaptureClient)captureObj;
            hr = client.Start();
            if (hr < 0) { Error = "没能开始录音（" + Hex(hr) + "）"; return; }
            started = true;

            byte[] buf = new byte[block * rate];
            var mixer = new SpeechMix(rate);
            while (!stopping)
            {
                Thread.Sleep(10);
                hr = capture.GetNextPacketSize(out int packet);
                if (hr < 0) { Fail(hr); break; }
                while (packet > 0 && !stopping)
                {
                    hr = capture.GetBuffer(out nint data, out int frames, out int flags, out _, out _);
                    if (hr < 0) { Fail(hr); stopping = true; break; }
                    if (frames < 0 || (long)frames * block > 16 * 1024 * 1024) throw new InvalidDataException("录音帧数异常");
                    float peak = 0;
                    try
                    {
                        int bytes = checked(frames * block);
                        if (bytes > buf.Length) buf = new byte[bytes];
                        bool silent = (flags & 0x2) != 0;
                        if (!silent && bytes > 0) Marshal.Copy(data, buf, 0, bytes);
                        for (int i = 0; i < frames; i++)
                        {
                            float s = 0;
                            if (!silent)
                            {
                                int at = i * block;
                                float left=0,right=0,center=0;
                                for (int c = 0; c < channels; c++)
                                {
                                    int o = at + c * (bits / 8);
                                    float sample = isFloat ? BitConverter.ToSingle(buf, o)
                                        : bits == 16 ? BitConverter.ToInt16(buf, o) / 32768f
                                        : bits == 24 ? ((buf[o] | (buf[o + 1] << 8) | (buf[o + 2] << 16)) << 8 >> 8) / 8388608f
                                        : BitConverter.ToInt32(buf, o) / 2147483648f;
                                    if(!float.IsFinite(sample))continue;
                                    if(c==0)left=sample;
                                    if(c==1)right=sample;
                                    if(c==2&&hasCenter)center=sample;
                                    s+=sample;
                                }
                                s=mixer.Mix(s, left, right, center, channels, hasCenter);
                            }
                            float a = Math.Abs(s); if (a > peak) peak = a;
                            Push(s, rate);
                            if (samples.Count >= OutRate * MaxSeconds) break;
                        }
                    }
                    finally { capture.ReleaseBuffer(frames); }
                    if (peak >= SoundPeak)
                    {
                        long now = clock.ElapsedMilliseconds;
                        Interlocked.Exchange(ref lastSoundMs, now);
                        Interlocked.CompareExchange(ref firstSoundMs, now, -1);
                    }
                    Level = Math.Max(peak, Level * 0.85f);
                    if (Seconds >= MaxSeconds) { stopping = true; break; }
                    hr = capture.GetNextPacketSize(out packet);
                    if (hr < 0) { Fail(hr); stopping = true; break; }
                }
                if (packet == 0) Level *= 0.85f;
            }
        }
        catch (COMException e) { Error = "录音出错（" + Hex(e.HResult) + "）"; }
        catch (InvalidCastException) { Error = "这台电脑的系统不支持录电脑声音"; }
        catch (Exception e) { Error = "录音出错：" + e.Message; }
        finally
        {
            try { if (started) client?.Stop(); } catch { }
            if (mix != 0) Marshal.FreeCoTaskMem(mix);
            foreach (var o in new[] { captureObj, clientObj, (object)device, enumObj })
                if (o != null && Marshal.IsComObject(o)) { try { Marshal.ReleaseComObject(o); } catch { } }
            Level = 0;
        }
    }

    void Fail(int hr)
    {
        Interrupted = true;
        // AUDCLNT_E_DEVICE_INVALIDATED：耳机 / 音箱被拔掉或换了默认设备
        Error = hr == unchecked((int)0x88890004) ? "录到一半声音设备变了（耳机或音箱拔掉 / 换了）" : "录音中断（" + Hex(hr) + "）";
    }

    static string Hex(int hr) => "0x" + hr.ToString("X8");

    // ---- Windows Core Audio（只声明用到的方法，顺序和系统的接口一致）
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCom { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out nint devices);
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, int clsCtx, nint activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
    }

    [ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioClient
    {
        [PreserveSig] int Initialize(int shareMode, int streamFlags, long bufferDuration, long periodicity, nint format, nint sessionGuid);
        [PreserveSig] int GetBufferSize(out int frames);
        [PreserveSig] int GetStreamLatency(out long latency);
        [PreserveSig] int GetCurrentPadding(out int frames);
        [PreserveSig] int IsFormatSupported(int shareMode, nint format, out nint closest);
        [PreserveSig] int GetMixFormat(out nint format);
        [PreserveSig] int GetDevicePeriod(out long defaultPeriod, out long minimumPeriod);
        [PreserveSig] int Start();
        [PreserveSig] int Stop();
        [PreserveSig] int Reset();
        [PreserveSig] int SetEventHandle(nint handle);
        [PreserveSig] int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
    }

    [ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioCaptureClient
    {
        [PreserveSig] int GetBuffer(out nint data, out int frames, out int flags, out long devicePosition, out long qpcPosition);
        [PreserveSig] int ReleaseBuffer(int frames);
        [PreserveSig] int GetNextPacketSize(out int frames);
    }
}
