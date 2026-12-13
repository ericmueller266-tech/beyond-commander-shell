namespace BeyondShell;

internal static class WindowIntent
{
    // GetActiveWindow is thread-local and can remain nonzero after Alt+Tab.
    internal static bool InFront(nint host, nint page, nint foreground) =>
        foreground != 0 && (foreground == host || foreground == page);

    internal static bool StillTypingHere(nint host, nint foreground, nint before, nint current) =>
        host != 0 && foreground == host && before == current;

    internal static bool RetryWake(string reason) =>
        reason is not ("composing" or "focus-changed" or "address" or "recent" or "unsupported" or "gone" or "background" or "lifted" or "parked" or "busy-ui");

    internal static uint DockFlags(nint host, nint page, nint foreground) =>
        W.SWP.NOACTIVATE | W.SWP.NOOWNERZORDER | W.SWP.ASYNC |
        (InFront(host,page,foreground) ? 0u : W.SWP.NOZORDER);
}
