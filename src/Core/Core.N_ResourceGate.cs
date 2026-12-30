using System.Runtime.InteropServices;

namespace BeyondShell;

// 多开前按当前可用内存和最近的整机 CPU 负载决定是否需要提醒。
internal static partial class Core
{
    [StructLayout(LayoutKind.Sequential)]
    struct MEMORYSTATUSEX { public uint dwLength, dwMemoryLoad; public ulong ullTotalPhys, ullAvailPhys, ullTotalPageFile, ullAvailPageFile, ullTotalVirtual, ullAvailVirtual, ullAvailExtendedVirtual; }
    [DllImport("kernel32.dll")] static extern bool GlobalMemoryStatusEx(ref MEMORYSTATUSEX m);
    [DllImport("kernel32.dll")] static extern bool GetSystemTimes(out long idle, out long kernel, out long user);

    static (ulong free, ulong total) memNow()
    {
        var m = new MEMORYSTATUSEX { dwLength = (uint)Marshal.SizeOf<MEMORYSTATUSEX>() };
        return GlobalMemoryStatusEx(ref m) ? (m.ullAvailPhys, m.ullTotalPhys) : (0UL, 0UL);
    }

    // kernel 时间包含 idle，需比较相邻采样的增量。
    static (long idle, long total)? cpuPrev;
    static int? readSystemCpu()
    {
        if (!GetSystemTimes(out long idle, out long kernel, out long user)) return null;
        long total = kernel + user;   // kernel 里已经含 idle
        int? r = cpuPrev != null && total > cpuPrev.Value.total ? (int)Math.Round(100 * (1 - (double)(idle - cpuPrev.Value.idle) / (total - cpuPrev.Value.total))) : null;
        cpuPrev = (idle, total); return r;
    }

    static int? resourceCpu;
    static int highCpuSamples;
    static long resourceCpuAt;

    static void sampleResourceCpu()
    {
        resourceCpu = readSystemCpu();
        resourceCpuAt = Now;
        highCpuSamples = resourceCpu >= 90 ? Math.Min(highCpuSamples + 1, 2) : 0;
    }

    static string gbStr(double n) => (n / 1073741824.0).ToString("0.0") + " GB";

    // 多开前检查资源：用户手动打开一个还没开的浏览器时，内存或 CPU 已经很紧张就先问一句（多开把电脑拖死 = 卡顿、掉线）。
    // 每个浏览器大约要 0.5~1 GB 内存。返回 false = 用户选择先不打开。
    static long resourceApprovedAt; static bool resourceAsking;
    static bool resourceOkToOpen(string key)
    {
        try
        {
            if (resourceAsking) return false;   // 弹窗还开着时又点了别的浏览器：先不开，等用户回答
            if (quitting || tabs.Any(t => t.key == key) || pending.Any(p => p.key == key)) return true;   // 已经开着 / 正在开：只是切过去
            var (free, total) = memNow();
            double pct = total > 0 ? (double)free / total : 1;
            int? cpu = resourceCpuAt > 0 && Now - resourceCpuAt < 15000 ? resourceCpu : null;
            bool memLow = total > 0 && (pct < 0.15 || free < 1610612736UL);   // 剩不到 15% 或不到 1.5 GB
            bool cpuHigh = cpu != null && cpu >= 90 && highCpuSamples >= 2;   // 连续 10 秒以上满载才算
            if (!memLow && !cpuHigh) return true;
            // 只有明确同意后才复用一分钟。拒绝、关闭和系统时间回拨均须重新确认。
            if (resourceApprovedAt > 0 && Now - resourceApprovedAt is >= 0 and < 60000) return true;
            int open = tabs.Count(t => t.type is "chrome" or "ads" or "bit");
            string why = memLow ? "内存只剩 " + gbStr(free) + "（约 " + Math.Round(pct * 100) + "%）" : "CPU 已经满载（" + cpu + "%）";
            log("resource warn on open", key, why, "open", open);
            resourceAsking = true;
            resourceApprovedAt = 0;
            DialogResult r;
            try
            {
                r = BrandDialog.Show(mainWin,
                "现在" + why + "，已经开着 " + open + " 个浏览器。\n\n再开一个浏览器（大约还要 0.5~1 GB 内存）可能会卡顿、掉线，甚至整台电脑卡死。建议先关掉几个暂时不用的浏览器或其他大型程序。\n\n仍然要打开吗？",
                "电脑资源紧张", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2, new[] { "仍然打开", "先不打开" });
            }
            finally { resourceAsking = false; }
            if (r == DialogResult.Yes) resourceApprovedAt = Now;
            log("resource warn answer", key, r == DialogResult.Yes ? "open" : "skip");
            return r == DialogResult.Yes;
        }
        catch (Exception e) { log("resource check", e.Message); return true; }   // 检查本身出错不挡用户
    }
}
