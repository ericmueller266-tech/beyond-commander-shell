using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace BeyondShell.SignalBridge;

// One instance per local Signal account. All filesystem paths come from the host.
internal sealed class TranslationVault(string root)
{
    internal readonly record struct Entry(string Hash, string Variant, int Generation);
    sealed record Stored(string Hash, string Variant, string Text);
    readonly ReaderWriterLockSlim lifetime = new();
    readonly object[] stripes = Enumerable.Range(0, 32).Select(_ => new object()).ToArray();
    int generation;

    static string Digest(params string[] parts) =>
        Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(parts)));

    internal Entry? Identify(JsonObject input, string target, string source)
    {
        if (input["cache"] is not JsonObject m || !JsonNode.DeepEquals(m["kind"], "bubble") ||
            !JsonNode.DeepEquals(m["isViewOnce"], false) || !JsonNode.DeepEquals(m["disappearing"], false) ||
            m["expireTimer"] != null || m["expiresAt"] != null || m["expirationStartTimestamp"] != null ||
            m["viewOnce"] != null || m["ephemeral"] != null ||
            m["room"] is not JsonValue r || !r.TryGetValue<string>(out var room) ||
            m["messageId"] is not JsonValue id || !id.TryGetValue<string>(out var message) ||
            string.IsNullOrWhiteSpace(room) || string.IsNullOrWhiteSpace(message) ||
            room.Length > 512 || message.Length > 512) return null;
        var hash = Digest("v1", "bubble", target, room, message, source);
        string[] options = ["provider","model","apiFormat","baseUrl","prompt","context","noExtras"];
        return new(hash, Digest(options.Select(k => input[k]?.ToJsonString()).ToArray()), Volatile.Read(ref generation));
    }

    internal string Read(Entry entry) => Access(entry, null);
    internal void Write(Entry entry, string text)
    {
        if (!string.IsNullOrWhiteSpace(text) && text.Length <= 64000) Access(entry, text);
    }

    string Access(Entry entry, string value)
    {
        lifetime.EnterReadLock();
        try
        {
            if (entry.Generation != generation) return null;
            string path = Path.Combine(root, entry.Hash[..2], entry.Hash + ".bin");
            lock (stripes[(uint)entry.Hash.GetHashCode() % stripes.Length])
            {
                if (value != null)
                {
                    var record = new Stored(entry.Hash, entry.Variant, value);
                    DurableFile.Write(path, SecureFile.Protect(JsonSerializer.Serialize(record)));
                    return null;
                }
                if (!File.Exists(path) || new FileInfo(path).Length > 1024 * 1024) return null;
                var bytes = File.ReadAllBytes(path);
                if (!SecureFile.IsProtected(bytes)) return null;
                var saved = JsonSerializer.Deserialize<Stored>(SecureFile.Decode(bytes, out _));
                return saved?.Hash == entry.Hash && saved.Variant == entry.Variant &&
                    !string.IsNullOrWhiteSpace(saved.Text) ? saved.Text : null;
            }
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException
            or SecureFile.UnreadableException or CryptographicException) { return null; }
        finally { lifetime.ExitReadLock(); }
    }

    internal void Clear()
    {
        lifetime.EnterWriteLock();
        try
        {
            generation++;
            if (Directory.Exists(root)) Directory.Delete(root, true);
        }
        finally { lifetime.ExitWriteLock(); }
    }
}
