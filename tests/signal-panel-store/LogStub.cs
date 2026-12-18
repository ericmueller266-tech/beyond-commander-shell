namespace BeyondShell;

// 测试里用的日志替身：真的 Log.cs 牵连整个主程序（路径、健康监控），这里只要能编译、能看到输出
internal static class Log
{
    public static void Write(params object[] a) => Console.WriteLine("  log: " + string.Join(" ", a));
}
