namespace BeyondShell;

internal static partial class Core
{
    static bool PreviewSite(Uri url) => url.Scheme == "https" && (url.Host switch {
        "voice.google.com" or "web.whatsapp.com" or "www.messenger.com" => true,
        "www.facebook.com" => url.AbsolutePath.StartsWith("/messages/"),
        "instagram.com" or "www.instagram.com" => url.AbsolutePath.StartsWith("/direct/"),
        _ => false
    }) || url.Scheme == "http" && url.Host == "127.0.0.1" && url.Port > 1024 &&
        url.Port != 7790 && url.AbsolutePath == "/";

    // Reuse both buffers. A discarded poll must not advance the per-page baseline.
    internal sealed class UnreadSources
    {
        Dictionary<string,int> previous = new(), sample = new();
        public string Candidate { get; private set; }

        public void Begin()
        {
            sample.Clear();
            Candidate = null;
        }

        public void Record(string id, int count, Uri url)
        {
            sample[id] = count;
            if (count > previous.GetValueOrDefault(id))
                Candidate = Candidate == null && PreviewSite(url) ? id : "";
        }

        public void Commit() => (previous, sample) = (sample, previous);
    }

    // A loading page can briefly report zero. Confirm decreases as one
    // snapshot, including per-account counts used for desktop/web deduplication.
    static bool AcceptUnread(Tab t, int count, Dictionary<int,int> signals, long now, Func<Task<UnreadPreview>> read = null)
    {
        static bool Same(Dictionary<int,int> a, Dictionary<int,int> b) =>
            a.Count == b.Count && a.All(x => b.TryGetValue(x.Key, out var n) && n == x.Value);
        var prior = t.pendingDecrease;
        t.pendingDecrease = null;
        if (count == t.unread && Same(t.signalCounts, signals))
        {
            t.unreadInitialized = true;
            return false;
        }
        if (count < t.unread || (count == t.unread && t.signalCounts.Any(x => signals.GetValueOrDefault(x.Key) < x.Value)))
        {
            if (prior is not {} sample || sample.count != count || !Same(sample.signals, signals) ||
                now < sample.at || now - sample.at > 15000)
            {
                t.pendingDecrease = (count, signals, now);
                return false;
            }
            if (now - sample.at < 900) { t.pendingDecrease = sample; return false; }
        }
        ConfirmUnread(t, count, signals, read);
        return true;
    }

    static bool ApplyUnreadSample(Tab t, int count, Dictionary<int,int> signals, long now,
        UnreadSources sources, Func<Task<UnreadPreview>> read = null)
    {
        if (!AcceptUnread(t, count, signals, now, read)) return false;
        sources?.Commit();
        return true;
    }
}
