namespace BeyondShell;

// 照 window-group.js：一次移动 / 改大小手势只认开始时的那个框；外部窗口的摆放每个 HWND 只留最新一次
internal static class GroupGesture
{
    static readonly HashSet<int> HITS = new() { 2, 10, 11, 12, 13, 14, 15, 16, 17 };
    public sealed class G { public Rc frame; public W.POINT point; public int hit; public (int w, int h) minimum; }

    public static G Begin(Rc frame, W.POINT point, int hit, (int w, int h) minimum)
    {
        if (!HITS.Contains(hit) || frame.w <= 0 || frame.h <= 0 || minimum.w <= 0 || minimum.h <= 0) throw new Exception("窗口联动参数无效");
        return new G { frame = frame.Copy(), point = point, hit = hit, minimum = minimum };
    }

    public static Rc Update(G g, W.POINT point)
    {
        int dx = point.x - g.point.x, dy = point.y - g.point.y;
        double left = g.frame.x, top = g.frame.y, right = g.frame.x + g.frame.w, bottom = g.frame.y + g.frame.h;
        int hit = g.hit;
        if (hit == 2) { left += dx; top += dy; right += dx; bottom += dy; }
        else
        {
            if (hit is 10 or 13 or 16) left = Math.Min(right - g.minimum.w, left + dx);
            if (hit is 11 or 14 or 17) right = Math.Max(left + g.minimum.w, right + dx);
            if (hit is 12 or 13 or 14) top = Math.Min(bottom - g.minimum.h, top + dy);
            if (hit is 15 or 16 or 17) bottom = Math.Max(top + g.minimum.h, bottom + dy);
        }
        return new Rc((int)Math.Round(left), (int)Math.Round(top), (int)Math.Round(right - left), (int)Math.Round(bottom - top));
    }
}

internal sealed class GroupMember { public nint hwnd; public uint pid; public Tab tab; public long epoch; public bool reveal; }

internal sealed class WindowGroup
{
    readonly Action<Rc> apply; readonly Func<GroupMember, bool> valid; readonly Action<Exception> onError;
    long generation; string mode = "normal";
    (GroupMember member, GroupGesture.G geometry)? gesture;
    (GroupMember member, Rc frame)? pending;
    JsTimer timer;

    public WindowGroup(Func<GroupMember, bool> valid, Action<Rc> apply, Action<Exception> onError) { this.valid = valid; this.apply = apply; this.onError = onError; }

    public void Cancel() { generation++; timer?.Clear(); timer = null; pending = null; gesture = null; }

    void Flush(long expected)
    {
        if (expected != generation) return;
        timer = null;
        var item = pending; pending = null;
        if (item == null || mode != "normal" || !valid(item.Value.member)) return;
        try { apply(item.Value.frame); } catch (Exception e) { Cancel(); onError(e); }
    }

    public bool Point(W.POINT position)
    {
        if (gesture == null || mode != "normal") return false;
        if (!valid(gesture.Value.member)) { Cancel(); return false; }
        pending = (gesture.Value.member, GroupGesture.Update(gesture.Value.geometry, position));
        if (timer == null) { long expected = generation; timer = Js.SetTimeout(() => Flush(expected), 0); }
        return true;
    }

    public bool Begin(GroupMember member, Rc frame, W.POINT position, int hit, (int w, int h) minimum)
    {
        Cancel();
        if (mode != "normal" || !valid(member)) return false;
        gesture = (member, GroupGesture.Begin(frame, position, hit, minimum));
        return true;
    }

    public bool End(W.POINT position)
    {
        if (!Point(position)) return false;
        timer?.Clear(); timer = null; Flush(generation); Cancel(); return true;
    }

    public void SetMode(string next)
    {
        if (!(next is "normal" or "minimized" or "maximized" or "closed")) throw new Exception("无效窗口组状态");
        Cancel(); mode = next;
    }

    public (string mode, bool active, long generation) State() => (mode, gesture != null, generation);
}

internal sealed class PlacementQueue
{
    readonly Action<GroupMember, Rc> apply; readonly Func<GroupMember, bool> valid; readonly Action<Exception> onError;
    long generation; JsTimer timer;
    readonly Dictionary<nint, (GroupMember member, Rc frame)> pending = new();
    readonly List<nint> order = new();

    public PlacementQueue(Func<GroupMember, bool> valid, Action<GroupMember, Rc> apply, Action<Exception> onError) { this.valid = valid; this.apply = apply; this.onError = onError; }

    public void Clear() { generation++; pending.Clear(); order.Clear(); timer?.Clear(); timer = null; }

    void Flush(long expected)
    {
        if (expected != generation) return;
        timer = null;
        var requests = order.Where(pending.ContainsKey).Select(h => pending[h]).ToList(); pending.Clear(); order.Clear();
        foreach (var item in requests)
        {
            if (expected != generation) break;
            if (!valid(item.member)) continue;
            try { apply(item.member, item.frame); } catch (Exception e) { onError(e); }
        }
    }

    public void Set(GroupMember member, Rc frame)
    {
        if (frame == null || frame.w <= 0 || frame.h <= 0) return;
        if (!pending.ContainsKey(member.hwnd)) order.Add(member.hwnd);
        pending[member.hwnd] = (member, frame.Copy());
        if (timer == null) { long expected = generation; timer = Js.SetTimeout(() => Flush(expected), 0); }
    }

    public bool Remove(nint hwnd) { order.Remove(hwnd); return pending.Remove(hwnd); }
}
