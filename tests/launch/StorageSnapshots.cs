using System.Text.Json.Nodes;

namespace BeyondShell;

internal static partial class Core
{
    internal static void CheckCrmWindowBases()
    {
        var root = Directory.CreateTempSubdirectory("crm-base-").FullName;
        try
        {
            string file = Path.Combine(root, "crm-hub.json");
            const string live = """{"u":{"name":"Keep","records":[]}}""";
            const string older = """{"contacts":{"other":{}}}""";
            // An acknowledged empty table must stay distinct from no snapshot.
            // Multiple windows may share bytes but never a mutable edit.
            var tables = new JsonObject();
            for (int i=0;i<50;i++) tables["window-"+i]=JsonNode.Parse(live);
            var index=new CrmBaselines(tables);
            if (index.Count!=50 || index.DistinctSnapshots!=1 || index.Contains("new") ||
                index.Read("new")!=null || index.Set("window-0",JsonNode.Parse(live).AsObject()))
                throw new Exception("Identical CRM snapshots not shared");
            var edited=index.Read("window-0");
            edited["u"]["name"]="独立 📁";
            if (!index.Set("window-0",edited) || !index.Set("empty",new JsonObject()) ||
                index.DistinctSnapshots!=3 || index.Read("empty").Count!=0)
                throw new Exception("CRM snapshot replacement or empty base lost");
            edited["u"]["name"]="late edit";
            var data=new JsonObject{["contacts"]=JsonNode.Parse(live),["rev"]=5,["future"]=null};
            string roundtrip=Path.Combine(root,"many.json");
            var writer=new CrmWriter { Dirty=true };
            using var release=new ManualResetEventSlim(false);
            var save=writer.Begin(()=>{
                var persist=index.CaptureSave(data,roundtrip);
                return ()=>{
                    if(!release.Wait(TimeSpan.FromSeconds(10)))throw new TimeoutException("CRM write ran inline");
                    persist();
                };
            });
            try
            {
                if(save.IsCompleted || writer.Dirty || writer.Begin(()=>throw new Exception("duplicate write"))!=save)
                    throw new Exception("CRM backup did not join the active save");
                data["rev"]=6;
                index.Set("late",new JsonObject());
                writer.Dirty=true;
            }
            finally { release.Set(); }
            if(save.GetAwaiter().GetResult()!=null || !writer.Complete(save) || !writer.Dirty)
                throw new Exception("CRM edit lost during save");
            var failed=writer.Begin(()=>()=>throw new IOException("test disk error"));
            if(failed.GetAwaiter().GetResult() is not IOException || writer.Complete(save) ||
               !writer.Complete(failed) || !writer.Dirty)throw new Exception("CRM retry lost");
            var retry=writer.Begin(()=>index.CaptureSave(data,roundtrip));
            if(retry.GetAwaiter().GetResult()!=null || !writer.Complete(retry) || writer.Dirty ||
               writer.Begin(()=>throw new Exception("already saved"))!=null)
                throw new Exception("CRM save retry failed");
            var latest=ReadCrmHub(roundtrip,out bool invalid);
            if(invalid || latest["rev"].GetValue<int>()!=6 || latest["bases"]["late"]==null)
                throw new Exception("CRM last version missing");
            roundtrip+=".bak";
            var restored=ReadCrmHub(roundtrip,out bool repaired);
            var after=restored["bases"].AsObject();
            if (repaired || after.Count!=51 || !restored.ContainsKey("future") ||
                restored["rev"].GetValue<int>()!=5 || after["empty"].AsObject().Count!=0 ||
                after["window-0"]["u"]["name"].GetValue<string>()!="独立 📁" ||
                !JsonNode.DeepEquals(after["window-1"],data["contacts"]) ||
                !index.Set("window-0",index.Read("window-1")) || index.DistinctSnapshots!=2)
                throw new Exception("CRM baselines changed across encrypted v1 round-trip");
            Console.WriteLine("PASS 50 matching browser snapshots share one immutable payload and preserve divergent edits");
            foreach (var bad in new[] {
                """{"u":{"name":"Keep","records":[null]}}""",
                """{"u":{"records":[{"id":"r","content":"a"},{"id":"r","content":"b"}]}}""",
                """{"u":null}""", "[]", "null"
            })
            {
                var source = new JsonObject {
                    ["contacts"] = JsonNode.Parse(live),
                    ["bases"] = new JsonObject { ["damaged"] = JsonNode.Parse(bad), ["valid"] = JsonNode.Parse(live) }
                };
                var bytes = SecureFile.Protect(source.ToJsonString());
                DurableFile.WriteText(file + ".bak", older);
                DurableFile.Write(file, bytes);
                var hub = ReadCrmHub(file, out bool dirty);
                var contacts = hub["contacts"].AsObject();
                var bases = hub["bases"].AsObject();
                var empty = CrmBrowserTable(new JsonObject { [CRM_DATA_KEY] = new JsonObject() }, out bool missing);
                bool first = missing || !J.Truthy(bases["damaged"]);
                crmMergeBrowser(contacts, bases["damaged"] as JsonObject ?? new JsonObject(), empty, first);
                if (contacts.Count == 0) throw new Exception("Damaged CRM baseline deleted the live customer");
                if (!dirty || !first || bases.ContainsKey("damaged") || !JsonNode.DeepEquals(contacts, JsonNode.Parse(live)) ||
                    !JsonNode.DeepEquals(bases["valid"], contacts) || !File.ReadAllBytes(file).SequenceEqual(bytes) ||
                    File.ReadAllText(file + ".bak") != older)
                    throw new Exception("Baseline recovery replaced live data or a healthy window");

                DurableFile.Write(file, SecureFile.Protect(hub.ToJsonString()), keepBak: true);
                var again = ReadCrmHub(file, out dirty);
                if (dirty || !JsonNode.DeepEquals(again, hub)) throw new Exception("Unstable CRM baseline repair");
                var valid = bases["valid"].AsObject();
                var absent = CrmBrowserTable(new JsonObject(), out bool absentKey);
                if (!absentKey || crmMergeBrowser(contacts, valid, absent, absentKey) || contacts.Count != 1 ||
                    missing || !crmMergeBrowser(contacts, valid, empty, missing) || contacts.Count != 0)
                    throw new Exception("Healthy window lost the distinction between absent and empty");
                DurableFile.WriteText(file, """{"contacts":{"u":false}}""");
                var fallback = ReadCrmHub(file, out dirty);
                if (!dirty || !JsonNode.DeepEquals(fallback["contacts"], JsonNode.Parse(live)) ||
                    !JsonNode.DeepEquals(fallback["bases"], again["bases"]))
                    throw new Exception("Recovered backup retained an unsafe CRM baseline");
            }
            Console.WriteLine("PASS isolated damaged CRM window baselines and kept healthy deletion semantics");
        }
        finally { Directory.Delete(root, true); }
    }

    static void CheckExtensionListing(string root)
    {
        // 只用临时清单，不加载扩展，也不读取本机浏览器配置。
        string profile = Path.Combine(root, "fixture-profile");
        string id = new string('a', 32), component = new string('b', 32);
        string dir = Path.Combine(profile, "Extensions", id, "1.0");
        DurableFile.WriteText(Path.Combine(dir, "manifest.json"),
            """{"name":"__MSG_title__","action":{"default_popup":"/open.html"}}""");
        DurableFile.WriteText(Path.Combine(dir, "_locales", "zh_CN", "messages.json"),
            """{"TITLE":{"message":"示例"}}""");
        var scanned = ExtensionManifests.Read(profile).Single();
        if (scanned.id != id || scanned.name != "示例" || scanned.popup != "open.html" || scanned.off)
            throw new Exception("Extension folder fallback lost the action or localized name");
        var settings = new JsonObject {
            [id] = new JsonObject { ["path"] = "missing", ["disable_reasons"] = new JsonArray(1) },
            [component] = new JsonObject { ["location"] = 5, ["manifest"] = JsonNode.Parse("""{"name":"component","action":{}}""") }
        };
        DurableFile.WriteText(Path.Combine(profile, "Secure Preferences"),
            new JsonObject { ["extensions"] = new JsonObject { ["settings"] = settings } }.ToJsonString());
        var declared = ExtensionManifests.Read(profile).Single();
        if (declared.id != id || !declared.off || declared.name != scanned.name || declared.popup != scanned.popup)
            throw new Exception("Extension state or missing-path fallback changed");
        Console.WriteLine("PASS extension enumeration, disabled state, localized name and folder fallback");
    }

    static void CheckStorageSnapshots()
    {
        CheckCrmWindowBases();
        var root = Directory.CreateTempSubdirectory("library-preview-").FullName;
        var key = "chrome:fixture-" + Guid.NewGuid().ToString("N");
        var file = PatchStore.FileFor(key);
        var scheduler = Js.UiSched;
        try
        {
            Js.UiSched = TaskScheduler.Default;
            CheckExtensionListing(root);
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
            foreach (var damaged in new[] { "null", "[]", """{"u":{"records":[null]}}""",
                """{"u":{"records":[{"id":"r","content":"a"},{"id":"r","content":"b"}]}}""" })
            {
                Reject(patch, good.Replace("""{"site":"original"}""", "{\"" + CRM_DATA_KEY + "\":" + damaged + "}"));
            }
            DurableFile.WriteText(patch, good.Replace("""{"site":"original"}""", "{\"" + CRM_DATA_KEY + "\":{}}"));
            if (!Maint.CheckBackup(root, name).ok) throw new Exception("Valid empty CRM rejected");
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
            var revision = store.CrmRevision;
            store.Set(new JsonObject { ["other"] = "setting" });
            store.Set(new JsonObject { [CRM_DATA_KEY] = new JsonObject { ["a"] = new JsonObject() } }, revision);
            void RejectStale(string stale)
            {
                var original = store.Get(true, null);
                try
                {
                    store.Set(new JsonObject { [CRM_DATA_KEY] = new JsonObject(), ["bt:crm:trash"] = new JsonArray() }, stale);
                    throw new Exception("Stale CRM snapshot accepted");
                }
                catch (InvalidOperationException e) when (e.Message.Contains("其他页面")) { }
                if (!JsonNode.DeepEquals(original, store.Get(true, null))) throw new Exception("Stale update partially committed");
            }
            RejectStale(revision);
            revision = store.CrmRevision;
            store.Remove([CRM_DATA_KEY]);
            RejectStale(revision);
            revision = store.CrmRevision;
            PatchStore.Delete(key);
            store = PatchStore.For(key);
            RejectStale(revision);
            Console.WriteLine("PASS stale CRM write refused across edits, deletion and environment recreation");
            string aliases = store.AliasRevision, contactsVersion = store.CrmRevision;
            store.Set(new JsonObject { [PatchStore.AliasKey] = new JsonObject { ["first"] = "saved" } }, aliases);
            try
            {
                store.Set(new JsonObject { [PatchStore.AliasKey] = new JsonObject() }, aliases);
                throw new Exception("Stale alias snapshot accepted");
            }
            catch (InvalidOperationException e) when (e.Message.Contains("其他页面")) { }
            if (store.CrmRevision != contactsVersion || (string)store.Get(false, [PatchStore.AliasKey])[PatchStore.AliasKey]["first"] != "saved")
                throw new Exception("Learning one alias invalidated a contact edit or lost the earlier mapping");
            store.Remove([PatchStore.AliasKey]);
            const string undo = "bt:data:before-import";
            string added = AiKeys.TranslateConfigPrefix + "https://new.test";
            store.Set(new JsonObject { [undo] = "prior", [added] = "setting" });
            revision = store.PackRevision;
            var restore = new JsonObject { [CRM_DATA_KEY] = new JsonObject() };
            try
            {
                store.Set(restore, revision, [undo, "unrelated"]);
                throw new Exception("Invalid undo keys accepted");
            }
            catch (InvalidDataException) { }
            if (store.Get(true, null).ContainsKey(CRM_DATA_KEY) || store.PackRevision != revision) throw new Exception("Invalid undo partly applied");
            var events = store.Set(restore, revision, [undo, added]);
            if (events.Count != 3 || !events.ContainsKey(CRM_DATA_KEY) || events[undo].AsObject().ContainsKey("newValue") ||
                J.S(events[added],"oldValue") != "setting" || store.Keys().Contains(undo) || store.Keys().Contains(added))
                throw new Exception("Incomplete undo change set");
            store.Set(new JsonObject { [undo] = "next" });
            try { store.Set(restore, revision, [undo]); throw new Exception("Late undo accepted"); }
            catch (InvalidOperationException e) when (e.Message.Contains("其他页面")) { }
            if (J.S(store.Get(true, null), undo) != "next") throw new Exception("Lost subsequent undo point");
            Console.WriteLine("PASS atomic undo and settings removal, invalid or stale cleanup keeps the current state");

            // 另一页在读取整包快照后只改语言，撤销也不能删除它刚保存的站点设置。
            store.Set(new JsonObject { [added] = "original" });
            var customerRevision = store.CrmRevision;
            var packRevision = store.PackRevision;
            store.Set(new JsonObject { [added] = "new preference" });
            var preferences = store.Get(true, null);
            try { store.Set(restore, packRevision, [undo, added]); throw new Exception("Stale undo erased an acknowledged settings change"); }
            catch (InvalidOperationException e) when (e.Message.Contains("其他页面")) { }
            var imported = new JsonObject { [added] = "imported", [undo] = "import snapshot" };
            try { store.Set(imported, packRevision, []); throw new Exception("Stale import erased an acknowledged settings change"); }
            catch (InvalidOperationException e) when (e.Message.Contains("其他页面")) { }
            if (!JsonNode.DeepEquals(preferences, store.Get(true, null))) throw new Exception("Stale undo partly applied after settings changed");
            store.Set(restore, customerRevision);
            if (J.S(store.Get(true, null), added) != "new preference") throw new Exception("Unrelated CRM edit erased settings");
            store.Set(imported, store.PackRevision, []);
            if (J.S(store.Get(true, null), added) != "imported") throw new Exception("Fresh import refused after preference changes");
            Console.WriteLine("PASS concurrent preferences invalidate pack import and undo without blocking customer edits");

            var current = JsonNode.Parse("""{"u":{"name":"Current","records":[{"id":"c","content":"newer"}]}}""");
            var old = JsonNode.Parse("""{"u":{"phone":"555","records":[{"id":"b","content":"older"}]},"previous":{}}""");
            store.Set(new JsonObject { [CRM_DATA_KEY] = current });
            var legacy = new JsonObject { [CRM_DATA_KEY] = old };
            store.MergeLegacy(legacy, CRM_DATA_KEY);
            store.MergeLegacy(legacy, CRM_DATA_KEY);
            var combined = store.Get(true, null)[CRM_DATA_KEY];
            if (combined["u"]["records"].AsArray().Count != 2 || combined["previous"] == null ||
                J.S(combined["u"],"phone") != "555" || J.S(combined["u"],"name") != "Current")
                throw new Exception("Lost same-customer follow-ups or fields during extension migration");
            foreach (var damaged in new JsonNode[] { null, new JsonArray(), JsonNode.Parse("""{"u":{"records":[null]}}""") })
            {
                try
                {
                    store.MergeLegacy(new JsonObject { ["other"] = "replaced", [CRM_DATA_KEY] = damaged }, CRM_DATA_KEY);
                    throw new Exception("Malformed legacy CRM accepted");
                }
                catch (InvalidDataException) { }
                var live = store.Get(true, null);
                if (live.ContainsKey("other") || !JsonNode.DeepEquals(live[CRM_DATA_KEY], combined))
                    throw new Exception("Failed migration overwrote live data");
            }
            var colliding = new JsonObject { [CRM_DATA_KEY] = JsonNode.Parse("""{"u":{"name":"Legacy","records":[{"id":"c","content":"previous version"}]}}""") };
            store.MergeLegacy(colliding, CRM_DATA_KEY);
            var disputed = store.Get(true, null)[CRM_DATA_KEY];
            var versions = disputed["u"]["records"].AsArray().Select(r => J.S(r, "content")).ToList();
            if (J.S(disputed["u"], "name") != "Current" || !versions.Contains("newer") || !versions.Contains("older") ||
                !versions.Any(x => x.Contains("previous version")) || !versions.Any(x => x.Contains("Legacy")))
                throw new Exception("Conflicting migration lost a name or a follow-up version");
            store.MergeLegacy(colliding, CRM_DATA_KEY);
            if (!JsonNode.DeepEquals(disputed, store.Get(true, null)[CRM_DATA_KEY])) throw new Exception("Repeated migration duplicated a conflict");
            Console.WriteLine("PASS legacy extension CRM migration merges follow-ups and rejects damaged sources");
            var profile = store.GetOrCreateProfile();
            // --files creates WinForms controls before this synchronous check, but has no message loop.
            var context = SynchronizationContext.Current;
            try
            {
                SynchronizationContext.SetSynchronizationContext(null);
                var saving = store.ConfirmSaved();
                var secondProfile = PatchStore.For(key).GetOrCreateProfile();
                if (profile != secondProfile || !Guid.TryParse(profile, out _) || !saving.GetAwaiter().GetResult())
                    throw new Exception("Simultaneous first opens split the workspace identity");
            }
            finally { SynchronizationContext.SetSynchronizationContext(context); }
            var persisted = J.Parse(SecureFile.Decode(File.ReadAllBytes(file), out _));
            if (J.S(persisted["items"], PatchStore.ProfileKey) != profile) throw new Exception("Workspace identity not persisted");
            store.Set(new JsonObject { [PatchStore.ProfileKey] = "legacy-id" });
            if (store.GetOrCreateProfile() != "legacy-id") throw new Exception("Existing Signal binding changed");
            store.Set(new JsonObject { [PatchStore.ProfileKey] = 17 });
            try { store.GetOrCreateProfile(); throw new Exception("Damaged workspace identity replaced"); }
            catch (InvalidDataException) { }
            Console.WriteLine("PASS simultaneous Signal pages share one durable workspace identity");
            foreach (var keyName in new[] { "ordinaryChrome", "mutedBrowsers", "nativeHidden", "adsHidden", "icons", "navTopH" })
            {
                var damaged = new JsonObject { [keyName] = "invalid" }.ToJsonString();
                Reject(prior, damaged);
                DurableFile.WriteText(config + ".bak", """{"notes":{"chrome:test":"saved"}}""");
                DurableFile.WriteText(config, damaged);
                if (Config.Load(config).notes.GetValueOrDefault("chrome:test") != "saved" ||
                    !Directory.EnumerateFiles(root,"config.json.unreadable-*").Any(p => File.ReadAllText(p) == damaged))
                    throw new Exception("Malformed workspace collection not recovered: " + keyName);
                DurableFile.WriteText(config, """{"live":true}""");
            }
            Console.WriteLine("PASS invalid workspace collection types rejected during backup preview and startup");
        }
        finally
        {
            PatchStore.Delete(key);
            Js.UiSched = scheduler;
            Directory.Delete(root,true);
        }
    }
}
