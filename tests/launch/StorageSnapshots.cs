using System.Text.Json.Nodes;

namespace BeyondShell;

internal static partial class Core
{
    static void CheckStorageSnapshots()
    {
        var root = Directory.CreateTempSubdirectory("library-preview-").FullName;
        var key = "chrome:fixture-" + Guid.NewGuid().ToString("N");
        var file = PatchStore.FileFor(key);
        var scheduler = Js.UiSched;
        try
        {
            Js.UiSched = TaskScheduler.Default;
            const string name = "2026-03-04";
            var backup = Path.Combine(root, "backups", "daily", name);
            var patch = Path.Combine(backup, "patch-data", Path.GetFileName(file));
            var replies = Path.Combine(backup, "shared-replies.dat");
            var config = Path.Combine(root, "config.json");
            DurableFile.WriteText(config, """{"live":true}""");
            DurableFile.WriteText(Path.Combine(backup,"config.json"), "{}");
            string good = new JsonObject { ["key"]=key, ["items"]=new JsonObject { ["site"]="original" } }.ToJsonString();
            const string library = """{"phrases":[],"terms":[],"revision":1,"sources":{}}""";
            DurableFile.WriteText(patch, good);
            DurableFile.WriteText(replies, library);
            if (!Maint.CheckBackup(root, name).ok) throw new Exception("Valid library rejected");

            void Reject(string target, string content)
            {
                DurableFile.WriteText(target, content);
                if (Maint.CheckBackup(root, name).ok) throw new Exception("Broken backup accepted: "+Path.GetExtension(target));
                try { Maint.restoreBackup(root, name); throw new Exception("Invalid snapshot restored"); }
                catch (InvalidDataException) { }
                if (File.ReadAllText(config)!="""{"live":true}""") throw new Exception("Changed live data");
            }
            Reject(patch, "{}");
            Reject(patch, good.Replace(key, "chrome:another"));
            Reject(patch, good.Replace("""{"site":"original"}""", "[]"));
            var duplicate = good.Replace("""{"site":"original"}""", """{"site":{"id":1,"id":2}}""");
            Reject(patch, duplicate);
            DurableFile.WriteText(patch, good);
            var prior = Path.Combine(backup,"config.json.bak");
            Reject(prior, """{"notes":{"key":"one","key":"two"}}""");
            File.Delete(prior);
            Reject(replies, "{}");
            Reject(replies, library.Replace("\"terms\":[]", "\"terms\":{}"));
            Reject(replies, library.Replace("\"phrases\":[]", "\"phrases\":[null]"));
            Reject(replies, library.Replace("\"sources\":{}", "\"sources\":{\"a\":true,\"a\":false}"));
            DurableFile.WriteText(replies, library);
            if (!Maint.CheckBackup(root, name).ok) throw new Exception("Retry preview failed");

            DurableFile.WriteText(file + ".bak", good);
            if (!PatchStore.Exists(key) || (string)PatchStore.For(key).Get(true,null)["site"] != "original")
                throw new Exception("Missing primary hid the only backup from workspace migration");
            PatchStore.Delete(key);
            DurableFile.WriteText(file + ".bak", good);
            DurableFile.WriteText(file, good.Replace("original","newer"));
            using (File.Open(file, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
            {
                try { PatchStore.For(key); throw new Exception("Locked workspace was loaded as a stale backup"); }
                catch (IOException) { }
            }
            if ((string)PatchStore.For(key).Get(true,null)["site"] != "newer")
                throw new Exception("Stale snapshot cached after the workspace lock was released");
            PatchStore.Delete(key);
            DurableFile.WriteText(file + ".bak", good);
            DurableFile.WriteText(file, duplicate);
            var store = PatchStore.For(key);
            if ((string)store.Get(true,null)["site"] != "original" ||
                !Directory.EnumerateFiles(PatchStore.Dir, Path.GetFileName(file)+".broken-*").Any(p=>File.ReadAllText(p)==duplicate))
                throw new Exception("Bad patch data displaced the last good snapshot");
            Console.WriteLine("PASS environment ownership, nested duplicate keys, shared library shape and backup fallback");
        }
        finally
        {
            PatchStore.Delete(key);
            Js.UiSched = scheduler;
            Directory.Delete(root,true);
        }
    }
}
