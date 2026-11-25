using System.ComponentModel;
using System.Net.Http;
using System.Net.Sockets;

namespace BeyondShell;

// 给客户看的出错原因。
// 我们自己写的提示、中文 Windows 给的系统提示本来就是中文：原样用。
// .NET 自带的错误是英文（比如文件被占用、磁盘满了、等太久）：换成看得懂的中文，英文原文放在括号里方便客服查。
internal static class Friendly
{
    public static string Why(Exception e)
    {
        if (e == null) return "";
        while (e is AggregateException ag && ag.InnerExceptions.Count == 1) e = ag.InnerExceptions[0];
        string m = (e.Message ?? "").Trim();
        if (HasChinese(m)) return m.TrimEnd('。', '.', ' ', '\r', '\n');   // 句号去掉：常常要接在“……失败：”后面再往下写
        int code = e.HResult & 0xFFFF;
        string why = e switch
        {
            UnauthorizedAccessException => "没有权限读写文件（可能被杀毒软件拦住了，或者程序装在了受保护的文件夹里）",
            FileNotFoundException => "找不到文件",
            DirectoryNotFoundException => "找不到文件夹",
            PathTooLongException => "文件路径太长",
            IOException when code is 32 or 33 => "文件正被别的程序占用（多半是还开着的浏览器）",
            IOException when code is 39 or 112 => "磁盘空间不够了",
            IOException => "读写文件出错",
            TaskCanceledException or TimeoutException => "等了太久没有回应",
            OperationCanceledException => "已取消",
            HttpRequestException { InnerException: SocketException { SocketErrorCode: SocketError.ConnectionRefused } } => "连不上（对方程序没有运行，或者端口不对）",
            HttpRequestException => "网络连接出错",
            SocketException => "网络连接出错",
            Win32Exception { NativeErrorCode: 2 or 3 } => "找不到要运行的程序",
            Win32Exception { NativeErrorCode: 5 } => "没有权限运行这个程序（可能被杀毒软件拦住了）",
            Win32Exception { NativeErrorCode: 1223 } => "已取消",
            _ => "系统报错",
        };
        return m == "" ? why : why + "（" + Js.Slice(m, 0, 120) + "）";
    }

    public static bool HasChinese(string s)
    {
        foreach (char c in s ?? "") if (c >= '一' && c <= '鿿') return true;
        return false;
    }
}
