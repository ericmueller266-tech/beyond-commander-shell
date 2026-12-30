using System.Text.Json;
using System.Text.Json.Nodes;

namespace BeyondShell;

// The three-way merge needs an independent *version* per browser, not a
// mutable DOM per browser. Only identical serialized snapshots can share space.
internal sealed class CrmBaselines
{
    readonly Dictionary<string,string> byBrowser = new(StringComparer.Ordinal);
    public int Count => byBrowser.Count;
    public bool Contains(string key) => byBrowser.ContainsKey(key);

    public CrmBaselines(JsonObject tables)
    {
        foreach (var (key, table) in tables) Set(key, table.AsObject());
    }

    public JsonObject Read(string key) => byBrowser.TryGetValue(key, out var snapshot)
        ? JsonNode.Parse(snapshot).AsObject() : null;

    public bool Set(string key, JsonObject table)
    {
        string snapshot = table.ToJsonString(J.Opts);
        if (byBrowser.TryGetValue(key, out var last) && last == snapshot) return false;
        // No global intern pool. The last browser replacing its snapshot
        // releases it even if that version contained private contact details.
        byBrowser[key] = byBrowser.Values.FirstOrDefault(value => value == snapshot) ?? snapshot;
        return true;
    }

    // Preserve v1 on disk. A downgraded client must see every complete base,
    // including an explicitly empty table. No browser references another key.
    public Action CaptureSave(JsonObject hub, string file)
    {
        var contacts = hub.DeepClone().AsObject();
        var bases = byBrowser.ToArray();
        return () => DurableFile.Write(file, SecureFile.ProtectUtf8(Serialize(contacts, bases)), keepBak: true);
    }

    static byte[] Serialize(JsonObject hub, KeyValuePair<string,string>[] bases)
    {
        using var buffer = new MemoryStream();
        using (var writer = new Utf8JsonWriter(buffer, new JsonWriterOptions { Encoder = J.Opts.Encoder }))
        {
            writer.WriteStartObject();
            foreach (var (key, value) in hub)
            {
                writer.WritePropertyName(key);
                if (value == null) writer.WriteNullValue();
                else value.WriteTo(writer, J.Opts);
            }
            writer.WriteStartObject("bases");
            foreach (var (key, snapshot) in bases)
            {
                writer.WritePropertyName(key);
                // Set is the only producer and serializes a validated JsonObject.
                writer.WriteRawValue(snapshot, skipInputValidation: true);
            }
            writer.WriteEndObject();
            writer.WriteEndObject();
        }
        return buffer.ToArray();
    }

    internal int DistinctSnapshots => byBrowser.Values.Distinct(ReferenceEqualityComparer.Instance).Count();
}
