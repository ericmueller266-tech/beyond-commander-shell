using System.Diagnostics;
using System.IO.Compression;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using BeyondShell.SignalBridge;

// 网页桥 C# 版 和 Node 版逐条对照（tests/bridge-diff/store-driver.mjs 是 Node 一侧）。
// 同一串操作两边各跑一遍（各用自己的目录），比较：每一步的返回值 / 错误文字 / 状态码、写出的文件；
// 再交叉读：C# 读 Node 写的文件、Node 读 C# 写的文件，结果要和各自读自己的一样（新旧版本来回切换不丢数据）。
static partial class BridgeDiffTests
{
    static int fails;
    static void Check(bool ok, string name) { Console.WriteLine((ok ? "PASS " : "FAIL ") + name); if (!ok) fails++; }

    static async Task PanelServiceChecks(string node,string driver,string src)
    {
        var si = new ProcessStartInfo(node) { UseShellExecute=false,CreateNoWindow=true,RedirectStandardError=true };
        si.ArgumentList.Add(Path.Combine(Path.GetDirectoryName(driver),"panel-driver.mjs"));
        si.ArgumentList.Add(Path.GetFullPath(Path.Combine(src,"src","panel-services.mjs")));
        PanelServices.Configure(si);
        using var proc = Process.Start(si);
        try
        {
            var error = proc.StandardError.ReadToEndAsync();
            int restores = 0;
            var panel = new PanelServices(() => Interlocked.Increment(ref restores)==1);
            var pump = panel.Pump(proc.StandardOutput,proc.StandardInput);
            await Task.WhenAll(pump, proc.WaitForExitAsync()).WaitAsync(TimeSpan.FromSeconds(25));
            if (proc.ExitCode != 0) throw new Exception(await error);
            Check(restores==2 && !BeyondShell.SignalPanel.BtSignalPark.RestoreLogin(Environment.ProcessId,1,"",""),
                "panel: login restore is private, rejects stale pid and reports failed restore");
            Check(true,"panel: inherited translation pipe, concurrent replies, route isolation and size limits");
        }
        finally { if(!proc.HasExited) proc.Kill(true); }
    }

    static void CheckChannelSnapshots(string root, string node, string script)
    {
        const string write = """{"op":"mutate","changes":[{"id":"deepl","baseRevision":0,"profile":{"name":"second"}}]}""";
        const string valid = """{"version":1,"revision":1,"items":[{"id":"openai","revision":1,"profile":{"name":"A~B"}}]}""";
        byte[] clean = Encoding.UTF8.GetBytes("\uFEFF" + valid);
        byte[] invalid = (byte[])clean.Clone();
        invalid[Array.IndexOf(invalid, (byte)'~')] = 0xff;
        byte[] duplicate = Encoding.UTF8.GetBytes(valid.Replace("\"name\":", "\"n\\u0061me\":\"first\",\"name\":"));
        foreach (string engine in new[] { "native", "prepared" })
        {
            var dir = Directory.CreateDirectory(Path.Combine(root, "channels-" + engine));
            string file = Path.Combine(dir.FullName, "library.json"), backup = file + ".last-good";
            int Call(string request)
            {
                if (engine == "native") return BeyondShell.SignalPanel.ChannelLibrary.Handle(file, request).status;
                var psi = new ProcessStartInfo(node);
                psi.ArgumentList.Add(script);
                psi.ArgumentList.Add(file);
                var result = TestProcess.Run(psi, request);
                if (result.code != 0) throw new Exception("prepared channel store failed to run");
                var response = JsonNode.Parse(result.stdout);
                return (bool)response["ok"] ? 200 : (int)response["status"];
            }
            foreach (var (sample, bytes) in new[] { ("utf8", invalid), ("duplicate", duplicate) })
            {
                File.WriteAllBytes(file, bytes);
                File.WriteAllBytes(backup, clean);
                int read = Call("""{"op":"read"}"""), save = Call(write);
                bool original = File.ReadAllBytes(file).SequenceEqual(bytes), previous = File.ReadAllBytes(backup).SequenceEqual(clean);
                Console.WriteLine($"Channel sample {engine} {sample} read={read} save={save} original={original} backup={previous}");
                Check(read == 409 && save == 409 && original && previous && dir.GetFileSystemInfos().Length == 2,
                    $"bridge diff: channel storage blocks {sample} on {engine}");
            }
            File.WriteAllBytes(file, clean);
            int saved = Call(write);
            var data = JsonNode.Parse(File.ReadAllText(file));
            Check(saved == 200 && Call("""{"op":"read"}""") == 200 && (int)data["revision"] == 2 &&
                (string)data["items"][0]["profile"]["name"] == "A~B" && (string)data["items"][1]["id"] == "deepl" &&
                File.ReadAllBytes(backup).SequenceEqual(clean) && dir.GetFileSystemInfos().Length == 2,
                $"bridge diff: channel storage accepts restored BOM file on {engine}");
        }
    }

    public static int Run(string bundle, string node)
    {
        fails = 0;
        string temp = Path.Combine(Path.GetTempPath(), "bt-bridge-diff-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(temp);
        try
        {
            string src = bundle;
            if (bundle.EndsWith(".zip", StringComparison.OrdinalIgnoreCase))
            {
                CheckChannelSnapshots(temp, node, Path.Combine(Path.GetDirectoryName(Path.GetFullPath(bundle)), "bt-channel-library.cjs"));
                ZipFile.ExtractToDirectory(bundle, Path.Combine(temp, "bundle"));
                src = Path.Combine(temp, "bundle", "signalwebapp-main");
            }
            string driver = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "bridge-diff", "store-driver.mjs"));
            if (!File.Exists(driver)) driver = Path.GetFullPath(Path.Combine("tests", "bridge-diff", "store-driver.mjs"));
            Check(File.Exists(Path.Combine(src, "src", "contact-store.js")) && File.Exists(driver), "bridge diff: Node sources and driver found");
            if (fails > 0) return fails;
            Check(JsCompat.Truthy(JsonValue.Create(1)) && JsCompat.Truthy(JsonValue.Create(1L)) &&
                  !JsCompat.Truthy(JsonValue.Create(0)) && !JsCompat.Truthy(JsonValue.Create(0L)),
                  "bridge diff: JsCompat.Truthy handles int/long nodes");
            StoreDiff(src, driver, node, temp);
            var device = File.ReadAllText(Path.Combine(src, "src", "link-device.js")).ReplaceLineEndings("\n");
            Check(device.Contains("export " + BridgeLink.View + "\n", StringComparison.Ordinal), "bridge diff: native installer script matches Node");
            ReadDiff(src, driver, node, temp).GetAwaiter().GetResult();
            TranslationDiff(src, driver, node, temp).GetAwaiter().GetResult();
            SpeechDiff(src, driver, node, temp).GetAwaiter().GetResult();
            PanelServiceChecks(node,driver,src).GetAwaiter().GetResult();
            GifChecks(temp).GetAwaiter().GetResult();
        }
        finally { try { Directory.Delete(temp, true); } catch { } }
        return fails;
    }

    // ---------------- 操作 ----------------

    static JsonObject Op(string op, params (string k, JsonNode v)[] args)
    {
        var o = new JsonObject { ["op"] = op };
        foreach (var (k, v) in args) o[k] = v;
        return o;
    }
    static JsonNode J(string json) => JsonNode.Parse(json);

    static JsonArray Ops()
    {
        var ops = new JsonArray();
        void Add(JsonObject o) => ops.Add(o);
        string C = "$ROOT/contacts", N = "$ROOT/notes-v2", L = "$ROOT/notes.json";

        // 联系人稳定标识
        Add(Op("stableKey", ("contacts", J("""[{"isGroup":true,"groupId":"g1"},{"isGroup":false,"groupId":"g1","serviceId":"s1"},{"serviceId":"s2","username":"U"},{"username":"MiXed.01"},{"username":""},{},null,{"isGroup":true,"groupId":""},{"isGroup":1,"groupId":"g2"},{"serviceId":""},{"username":"İstanbul"}]"""))));

        // JS 基础行为：toLowerCase（全部 BMP 字符 + 词尾 Σ + 补充平面）、数字写法、JSON.stringify / JSON.parse
        var bmp = new StringBuilder();
        for (int c = 1; c < 0x10000; c++) if (c < 0xD800 || c > 0xDFFF) bmp.Append((char)c);
        var perChar = new JsonArray(); foreach (char ch in bmp.ToString()) perChar.Add(ch.ToString());
        for (int cp = 0x10000; cp < 0x20000; cp++) perChar.Add(char.ConvertFromUtf32(cp));
        foreach (int cp in new[] { 0x1E900, 0x1E921, 0x16E40, 0x16E5F, 0x10C80, 0x118A0, 0x10400, 0x104B0, 0x10570, 0x16EA0, 0x1E030 }) perChar.Add(char.ConvertFromUtf32(cp));
        Add(Op("lower", ("texts", perChar)));
        Add(Op("lower", ("texts", new JsonArray("ΟΔΟΣ", "ΟΔΟΣ.", "Σ", "ΑΣ'Β", "ΑΣ\u0301", "x ΑΣ y", "\ud801\udc00\ud801\udc27\ud83d\ude00", "İSTANBUL", "ǅǄ"))));
        var rnd = new Random(20261217);
        var nums = new JsonArray("0", "-0", "1", "-1", "0.1", "1e21", "1e20", "123456789012345680000", "1e-7", "1e-6", "0.000001", "0.0000012345", "1.5e-7", "5e-324", "1.7976931348623157e308",
            "9007199254740993", "1734400000000", "1734400000000.5", "0.30000000000000004", "100", "1e100", "-1.5e-300", "4.35", "2.5e-5", "123e-20");
        for (int k = 0; k < 3000; k++)
        {
            double d = BitConverter.Int64BitsToDouble((long)(rnd.NextInt64() & 0x7FEFFFFFFFFFFFFF));
            if (k % 3 == 0) d = Math.Round(rnd.NextDouble() * Math.Pow(10, rnd.Next(-8, 23)), rnd.Next(0, 6));
            if (k % 2 == 0) d = -d;
            nums.Add(d.ToString("R", System.Globalization.CultureInfo.InvariantCulture));
        }
        Add(Op("numbers", ("texts", nums)));
        var vals = J("""[{"b":1,"a":[1,"x",null,true,false,{},[]],"c":{"d":"\"\\\/\b\f\n\r\t"}},"控制\u0000\u0001\u001f\u007f\u2028\u2029中文😀",[],{},"",0.1,-0.0,1e21]""").AsArray();
        vals.Add("\ud83d"); vals.Add("x\udc00y"); vals.Add("\ud83d\ud83d\ude00");
        Add(Op("stringify", ("values", vals.DeepClone())));
        Add(Op("stringify", ("values", vals.DeepClone()), ("indent", 2)));
        var texts0 = new JsonArray("01", "1.", ".5", "+1", "'a'", "[1,]", "{\"a\":1,}", "tru", "nul", "\"\\x\"", "\"\t\"", "\"\\u12\"", " 1 ", "1 2", "", "{\"a\":1,\"a\":2}", "\"\\ud800\"",
            "1e400", "-0", "[]", "{}", "\u00a01", "\ufeff1", "-", "1e", "1e+", "[1 2]", "{\"a\" 1}", "{a:1}", "\"\\uD83D\\uDE00\"", "\"\\/\"", "0.0e0", "-1.5E+3", "[[[[[]]]]]", "\n\r\t 1",
            "{\"__proto__\":1}", "\"\u007f\"", "nulls", "true false", "[1,,2]", "{\"\":\"\"}");
        Add(Op("parse", ("texts", texts0.DeepClone())));
        // 出错时的文字（网页桥把 e.message 原样回给网页）：位置、行列、上下文截取的三种情况、特殊字符串
        var badJson = texts0.DeepClone().AsArray();
        foreach (string t in new[] { "NaN", "undefined", "Infinity", "[object Object]", "\"abc", "\"a\u0001b\"", "\"\\", "\"\\\u4e2d\"", "\"\\u12G4\"", "\"\\u\"", "{\"a\":1 \"b\":2}", "{,}", "{\"a\"}",
            "[1,2", "-x", "1.e5", "1e+x", "01.5", "-01", "\"x\"y", "{} x", "[\n1,\n\r\n2 3]", "{\"a\":1}\r\n\r\n  x", "{\"key\":\"value\",\"other\":tru}", "{\"key\":\"value\",\"other\":trux}",
            "x" + new string(' ', 30), new string(' ', 30) + "x", new string(' ', 15) + "x" + new string(' ', 15), "[" + new string('1', 40) + ",]", "{\"a\":1,}", "{\"a\":1,\"b\"", "{\"a\":1,\"b\":",
            "[1,", "[", "{", "\"", "-", "t", "fals", "nul", "1e", "1E-", "0x10", "1_000", "\u4e2d", "[\u4e2d]", "{\"a\":\u4e2d}", "\"\ud83d\ude00\"x", "[1]\u3000", "/*c*/1", "'s'", "{'a':1}" })
            badJson.Add(t);
        Add(Op("parseError", ("texts", badJson)));

        // 备注预览：80 字截断、各种空白（JS \s 和 .NET 不一样的那几个）、代理对被截开
        var texts = new JsonArray("", "  短备注  ", new string('a', 80), new string('a', 81), "a\u00a0\u00a0b\u3000c\ufeffd\u0085e\u2028f\tg\r\nh", "\ufeff 前后 \ufeff",
            new string('中', 79) + "😀", new string('中', 80) + "😀", "   " + new string('x', 79), "x\u180ey", "a\u200bb", "line1\n\n\nline2");
        Add(Op("preview", ("texts", texts)));

        // 时区：全部名单、大小写变体、偏移、垃圾
        var names = new JsonArray();
        foreach (string z in TimeZoneNames.All) { names.Add(z); names.Add(z.ToLowerInvariant()); names.Add(z.ToUpperInvariant()); }
        foreach (string z in new[] { "", " ", "x", "Factory", "Etc/GMT+13", "Etc/Unknown", " Asia/Shanghai", "Asia/Shanghai ", "Asia//Shanghai", "Asia/Shanghai/x", "China Standard Time", "Z",
            "+24:00", "+23:59", "-23:59", "+08:60", "+8:00", "+8", "+08:00:00", "+080000", "\u221208:00", "+08:0", "+0800", "+08", "-00:00", "+00", "+08:00.5", "+0860", "+2400", "+2359", "+08:00Z", "08:00", "++08", "\u2212" + "0530" })
            names.Add(z);
        foreach (string z in new[] { "+08\n", "-0930\n", "+08:00\n", "\u221205:30\n", "+05:30\r\n", "UTC\n" })
            names.Add(z);
        Add(Op("tz", ("names", names)));

        // 跟进资料
        Add(Op("contact.identity", ("dir", C)));
        Add(Op("contact.identity", ("dir", C)));
        foreach (string id in new[] { "aci:1", "", new string('x', 256), new string('x', 257), "中文 id", "\ud800lone" })
            Add(Op("contact.file", ("dir", C), ("id", id)));
        Add(Op("contact.file", ("dir", C), ("id", 5)));
        Add(Op("contact.read", ("dir", C), ("id", "aci:1")));
        Add(Op("contact.read", ("dir", C), ("id", "")));
        Add(Op("contact.write", ("dir", C), ("id", "aci:1"), ("input", J("""{"revision":0,"fields":{"name":"张三","phone":"+86 138","timezone":"Asia/Shanghai","extra":"x"},"records":[{"id":"r1","content":"第一次联系","time":1734400000000,"x":1},{"id":"r2","content":"","time":1.5}]}"""))));
        Add(Op("contact.read", ("dir", C), ("id", "aci:1")));
        Add(Op("contact.write", ("dir", C), ("id", "aci:1"), ("input", J("""{"revision":0,"fields":{},"records":[]}"""))));            // 过期 revision -> 409
        Add(Op("contact.write", ("dir", C), ("id", "aci:1"), ("input", J("""{"revision":"1","fields":{},"records":[]}"""))));          // 字符串 revision -> 409
        Add(Op("contact.write", ("dir", C), ("id", "aci:1"), ("input", J("""{"revision":1,"fields":{"name":5},"records":[]}"""))));
        Add(Op("contact.write", ("dir", C), ("id", "aci:1"), ("input", J("""{"revision":1,"fields":{"name":null,"city":"x"},"records":[]}"""))));
        Add(Op("contact.write", ("dir", C), ("id", "aci:1"), ("input", new JsonObject { ["revision"] = 2, ["fields"] = new JsonObject { ["job"] = new string('j', 2000) }, ["records"] = new JsonArray() })));
        Add(Op("contact.write", ("dir", C), ("id", "aci:1"), ("input", new JsonObject { ["revision"] = 3, ["fields"] = new JsonObject { ["job"] = new string('j', 2001) }, ["records"] = new JsonArray() })));
        // 无效偏移不可落盘或推进修订号，用户去掉换行后应能按原修订号重试。
        foreach (string tz in new[] { "+05:30\n", "+05:30" })
        {
            Add(Op("contact.write", ("dir", C), ("id", "aci:zone-line-end"), ("input", new JsonObject { ["revision"] = 0, ["fields"] = new JsonObject { ["timezone"] = tz }, ["records"] = new JsonArray() })));
            Add(Op("contact.read", ("dir", C), ("id", "aci:zone-line-end")));
        }
        // 固定样本独立于生成表，才能发现本机 ICU 不枚举的合法名称。
        foreach (string tz in new[] { "Europe/Kyiv", "Pacific/Kanton", "Asia/Kashgar", "europe/kyiv", "Europe/Kiev", "Pacific/Enderbury" })
        {
            string id = "aci:alias-" + tz.Replace('/', '-');
            foreach (string value in new[] { tz + "/Invalid", tz })
            {
                Add(Op("contact.write", ("dir", C), ("id", id), ("input", new JsonObject { ["revision"] = 0, ["fields"] = new JsonObject { ["timezone"] = value }, ["records"] = new JsonArray() })));
                Add(Op("contact.read", ("dir", C), ("id", id)));
            }
        }
        foreach (string tz in new[] { "asia/tokyo", "+05:30", "Mars/Olympus", "PRC", "Etc/GMT+13" })
            Add(Op("contact.write", ("dir", C), ("id", "aci:tz"), ("input", new JsonObject { ["revision"] = 0, ["fields"] = new JsonObject { ["timezone"] = tz }, ["records"] = new JsonArray() })));
        foreach (string recs in new[] { """[{"id":"a","content":"x","time":1},{"id":"a","content":"y","time":2}]""", "[{\"id\":\"" + new string('i', 101) + "\",\"content\":\"x\",\"time\":1}]",
            """[{"id":"a","content":5,"time":1}]""", """[{"id":"a","content":"x","time":"1"}]""", """[null]""", """[5]""", """[{"id":5,"content":"x","time":1}]""", """{}""", """null""" })
            Add(Op("contact.write", ("dir", C), ("id", "aci:rec"), ("input", J("{\"revision\":0,\"fields\":{},\"records\":" + recs + "}"))));
        var many = new JsonArray(); for (int i = 0; i < 10001; i++) many.Add(new JsonObject { ["id"] = "r" + i, ["content"] = "", ["time"] = i });
        Add(Op("contact.write", ("dir", C), ("id", "aci:many"), ("input", new JsonObject { ["revision"] = 0, ["fields"] = new JsonObject(), ["records"] = many })));
        Add(Op("contact.write", ("dir", C), ("id", "aci:null"), ("input", null)));
        Add(Op("contact.write", ("dir", C), ("id", "aci:arr"), ("input", J("""{"revision":0,"fields":["a"],"records":[]}"""))));
        Add(Op("contact.write", ("dir", C), ("id", "aci:prim"), ("input", "text")));
        // 坏文件：读要报错，写要拒绝覆盖
        string bad = JsCompat.Sha256Hex("aci:bad") + ".json", frac = JsCompat.Sha256Hex("aci:frac") + ".json", nofields = JsCompat.Sha256Hex("aci:nofields") + ".json", extra = JsCompat.Sha256Hex("aci:extra") + ".json";
        Add(Op("writeFile", ("file", C + "/" + bad), ("text", "{\"revision\":1,")));
        Add(Op("writeFile", ("file", C + "/" + frac), ("text", "{\"revision\":1.5,\"fields\":{},\"records\":[]}")));
        Add(Op("writeFile", ("file", C + "/" + nofields), ("text", "{\"revision\":1,\"fields\":\"\",\"records\":[]}")));
        Add(Op("writeFile", ("file", C + "/" + extra), ("text", "{\"revision\":2,\"fields\":{\"timezone\":\"Europe/Paris\"},\"records\":[],\"keep\":true,\"revision\":3}")));
        foreach (string id in new[] { "aci:bad", "aci:frac", "aci:nofields", "aci:extra" })
        {
            Add(Op("contact.read", ("dir", C), ("id", id)));
            Add(Op("contact.write", ("dir", C), ("id", id), ("input", J("""{"revision":3,"fields":{},"records":[]}"""))));
        }
        foreach (string malformed in new[] { """{"revision":1,"fields":[],"records":[]}""",
            """{"revision":1,"fields":{},"records":[{"id":"r","content":"keep","time":1}],"rec\u006frds":[]}""",
            """{"revision":1,"fields":{"name":"keep","name":""},"records":[]}""",
            """{"revision":1,"fields":{"name":"旧名"},"records":[null]}""",
            """{"revision":1,"fields":{},"records":[{"id":"r","content":"a","time":1},{"id":"r","content":"b","time":2}]}""" })
        {
            Add(Op("writeFile", ("file", C + "/" + JsCompat.Sha256Hex("broken") + ".json"), ("text", malformed)));
            Add(Op("contact.adopt", ("dir", C), ("key", "aci:blocked"), ("legacy", "broken")));
            Add(Op("contact.write", ("dir", C), ("id", "broken"), ("input", J("""{"revision":1,"fields":{},"records":[]}"""))));
        }
        var bytes = Encoding.UTF8.GetBytes("""{"revision":1,"fields":{"name":"!"},"records":[]}""");
        bytes[Array.IndexOf(bytes, (byte)'!')] = 0xff;
        Add(Op("writeFile", ("file", C + "/" + JsCompat.Sha256Hex("broken") + ".json"), ("base64", Convert.ToBase64String(bytes))));
        Add(Op("contact.adopt", ("dir", C), ("key", "aci:invalid-utf8"), ("legacy", "broken")));
        Add(Op("contact.write", ("dir", C), ("id", "broken"), ("input", J("""{"revision":1,"fields":{},"records":[]}"""))));
        Add(Op("contact.write", ("dir", C), ("id", "keep"), ("input", J("""{"revision":0,"fields":{"name":"保留"},"records":[]}"""))));
        foreach (string badInput in new[] { """{"revision":1,"fields":[],"records":[]}""", """{"revision":1,"records":[]}""" })
            Add(Op("contact.write", ("dir", C), ("id", "keep"), ("input", J(badInput))));
        Add(Op("contact.read", ("dir", C), ("id", "keep")));
        // 旧会话 id 的资料迁到稳定标识
        Add(Op("contact.write", ("dir", C), ("id", "conv-1"), ("input", J("""{"revision":0,"fields":{"name":"旧","timezone":"America/New_York"},"records":[{"id":"r","content":"旧记录","time":5}]}"""))));
        Add(Op("contact.adopt", ("dir", C), ("key", "aci:new"), ("legacy", "conv-1")));
        Add(Op("contact.read", ("dir", C), ("id", "aci:new")));
        Add(Op("contact.adopt", ("dir", C), ("key", "aci:new"), ("legacy", "conv-1")));       // 已有：不动
        Add(Op("contact.adopt", ("dir", C), ("key", "aci:missing"), ("legacy", "conv-none")));
        Add(Op("contact.adopt", ("dir", C), ("key", "aci:x"), ("legacy", "aci:x")));
        Add(Op("contact.adopt", ("dir", C), ("key", "aci:fromBad"), ("legacy", "aci:bad")));
        Add(Op("contact.adopt", ("dir", C), ("key", "aci:fromExtra"), ("legacy", "aci:extra")));
        Add(Op("contact.read", ("dir", C), ("id", "aci:fromExtra")));
        Add(Op("writeFile", ("file", C + "/" + JsCompat.Sha256Hex("conv-mig") + ".json"), ("text", "{\"migratedFrom\":\"older\",\"revision\":1,\"fields\":{\"a\":1},\"records\":[]}")));
        Add(Op("contact.adopt", ("dir", C), ("key", "aci:mig"), ("legacy", "conv-mig")));
        Add(Op("contact.read", ("dir", C), ("id", "aci:mig")));
        Add(Op("contact.adopt", ("dir", C), ("key", ""), ("legacy", "conv-1")));
        // 时间线时区：新开一个实例从磁盘读
        Add(Op("contact.zones", ("dir", C), ("fresh", true), ("contacts", J("""[{"serviceId":"1"},{"id":"aci:1"},{"id":"conv-1"},{"serviceId":"new"},{"serviceId":"none"},{"id":"aci:extra"},{"id":"aci:frac"},{}]"""))));
        Add(Op("contact.zones", ("dir", "$ROOT/no-such-dir"), ("fresh", true), ("contacts", J("""[{"serviceId":"1"}]"""))));

        // 备注
        Add(Op("notes.read", ("legacy", L), ("dir", N), ("id", "c1")));
        Add(Op("writeFile", ("file", L), ("text", "\ufeff{\"c1\":\"旧备注第一行\\n第二行\",\"c2\":\"" + new string('长', 100) + "\",\"__proto__\":\"p\"}")));
        foreach (string id in new[] { "c1", "c2", "__proto__", "toString", "none" })
        {
            Add(Op("notes.read", ("legacy", L), ("dir", N), ("id", id)));
            Add(Op("notes.read", ("legacy", L), ("dir", N), ("id", id), ("preview", true)));
        }
        string longNote = string.Concat(Enumerable.Repeat("长备注😀\r\n", 900));
        foreach (var (id, note) in new[] { ("c1", "新的备注"), ("c3", longNote), ("c4", ""), ("c5", "\u2028特殊\u0085空白\ufeff"), ("c6", "\ud83d") })
        {
            Add(Op("notes.set", ("legacy", L), ("dir", N), ("id", id), ("note", note)));
            Add(Op("notes.read", ("legacy", L), ("dir", N), ("id", id)));
            Add(Op("notes.read", ("legacy", L), ("dir", N), ("id", id), ("preview", true)));
        }
        Add(Op("writeFile", ("file", N + "/" + JsCompat.Sha256Hex("badhdr") + ".note"), ("text", "no header line")));
        Add(Op("writeFile", ("file", N + "/" + JsCompat.Sha256Hex("v2") + ".note"), ("text", "{\"version\":2,\"preview\":\"x\"}\nbody")));
        Add(Op("writeFile", ("file", N + "/" + JsCompat.Sha256Hex("bigline") + ".note"), ("text", new string('x', 3000) + "\nbody")));
        foreach (string id in new[] { "badhdr", "v2", "bigline" })
        {
            Add(Op("notes.read", ("legacy", L), ("dir", N), ("id", id)));
            Add(Op("notes.set", ("legacy", L), ("dir", N), ("id", id), ("note", "覆盖")));
        }
        // 头部正常、正文只剩半个 UTF-8 字符。两端即使同样返回了替代字符，也不能算成功。
        string damaged = Convert.ToBase64String([.. Encoding.UTF8.GetBytes("{\"version\":1,\"preview\":\"x\"}\nx"), 0xe4, 0xb8]);
        Add(Op("writeFile", ("file", N + "/" + JsCompat.Sha256Hex("damaged") + ".note"), ("base64", damaged)));
        Add(Op("notes.read", ("legacy", L), ("dir", N), ("id", "damaged")));
        Add(Op("notes.set", ("legacy", L), ("dir", N), ("id", "damaged"), ("note", "覆盖")));
        Add(Op("notes.read", ("legacy", L), ("dir", N), ("id", "damaged")));
        Add(Op("notes.set", ("legacy", L), ("dir", N), ("id", "valid"), ("note", "\ufeff\ufffd正文" + longNote)));
        Add(Op("notes.read", ("legacy", L), ("dir", N), ("id", "valid")));
        string L2 = "$ROOT/bad-notes.json", L3 = "$ROOT/arr-notes.json";
        Add(Op("writeFile", ("file", L2), ("text", "{\"a\":1}")));
        Add(Op("writeFile", ("file", L3), ("text", "[]")));
        Add(Op("notes.read", ("legacy", L2), ("dir", "$ROOT/n2"), ("id", "a")));
        Add(Op("notes.set", ("legacy", L3), ("dir", "$ROOT/n3"), ("id", "a"), ("note", "x")));
        Add(Op("notes.readNotes", ("file", L2)));
        string ambiguous = "$ROOT/ambiguous-notes.json";
        Add(Op("writeFile", ("file", ambiguous), ("text", """{"duplicate":"keep","duplic\u0061te":""}""")));
        Add(Op("notes.read", ("legacy", ambiguous), ("dir", N), ("id", "duplicate")));
        Add(Op("notes.set", ("legacy", ambiguous), ("dir", N), ("id", "duplicate"), ("note", "new")));
        Add(Op("writeFile", ("file", N + "/" + JsCompat.Sha256Hex("header") + ".note"), ("text", "{\"version\":2,\"version\":1,\"preview\":\"\"}\nkeep")));
        Add(Op("notes.set", ("legacy", L), ("dir", N), ("id", "header"), ("note", "new")));
        Add(Op("notes.readNotes", ("file", "$ROOT/none.json")));
        Add(Op("notes.writeNotes", ("file", "$ROOT/written-notes.json"), ("notes", J("""{"b":"中文","a":"x\ny","emoji":"😀","q":"\"<>&'"}"""))));
        Add(Op("notes.readNotes", ("file", "$ROOT/written-notes.json")));
        Add(Op("notes.writeNotes", ("file", "$ROOT/empty-notes.json"), ("notes", new JsonObject())));
        return ops;
    }

    // ---------------- C# 一侧执行 ----------------

    static JsonArray RunCs(JsonArray ops, Dictionary<string, ContactStore> contacts, Dictionary<string, LocalNotesStore> notes)
    {
        var results = new JsonArray();
        foreach (JsonObject o in ops)
        {
            try
            {
                JsonNode value = null;
                string dir = (string)o["dir"];
                ContactStore Cs(bool fresh = false) { if (fresh || !contacts.ContainsKey(dir)) contacts[dir] = new ContactStore(dir); return contacts[dir]; }
                LocalNotesStore Ns() { string k = (string)o["legacy"] + "|" + dir; if (!notes.ContainsKey(k)) notes[k] = new LocalNotesStore((string)o["legacy"], dir); return notes[k]; }
                string Id(string key) => JsCompat.IsString(o[key], out string s) ? s : throw new BridgeHttpException("联系人标识无效");
                switch ((string)o["op"])
                {
                    case "stableKey": value = new JsonArray(((JsonArray)o["contacts"]).Select(c => (JsonNode)ContactStore.StableContactKey(c)).ToArray()); break;
                    case "preview": value = new JsonArray(((JsonArray)o["texts"]).Select(t => (JsonNode)LocalNotesStore.NotePreview((string)t)).ToArray()); break;
                    case "tz": value = new JsonArray(((JsonArray)o["names"]).Select(t => (JsonNode)TimeZoneNames.IsValid((string)t)).ToArray()); break;
                    case "lower": value = new JsonArray(((JsonArray)o["texts"]).Select(t => (JsonNode)JsCompat.JsLower((string)t)).ToArray()); break;
                    case "numbers":
                        value = new JsonArray(((JsonArray)o["texts"]).Select(t => (JsonNode)JsCompat.NumberToString(double.Parse((string)t, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture))).ToArray());
                        break;
                    case "stringify": value = new JsonArray(((JsonArray)o["values"]).Select(v => (JsonNode)JsCompat.Stringify(v, JsCompat.IsNumber(o["indent"], out double iv) ? (int)iv : 0)).ToArray()); break;
                    case "parseError":
                        value = new JsonArray(((JsonArray)o["texts"]).Select(t =>
                        {
                            try { JsCompat.Parse((string)t); return (JsonNode)null; }
                            catch (System.Text.Json.JsonException e) { return (JsonNode)e.Message; }
                        }).ToArray());
                        break;
                    case "parse":
                        value = new JsonArray(((JsonArray)o["texts"]).Select(t =>
                        {
                            try { return (JsonNode)new JsonObject { ["ok"] = true, ["value"] = JsCompat.Parse((string)t) }; }
                            catch (Exception) { return new JsonObject { ["ok"] = false }; }
                        }).ToArray());
                        break;
                    case "contact.identity": value = Cs().Identity(); break;
                    case "contact.file": value = Path.GetRelativePath(dir, Cs().FileFor(Id("id"))); break;
                    case "contact.read":
                        // Node 版 read(id) 的 id 检查在 try 里
                        try { value = Cs().Read(Id("id")).DeepClone(); }
                        catch (BridgeHttpException e) when (e.Message == "联系人标识无效") { throw new BridgeHttpException("联系人资料无法读取，已阻止覆盖", 0, e); }
                        break;
                    case "contact.write": value = Cs().Write(Id("id"), o["input"]?.DeepClone()).DeepClone(); break;
                    case "contact.adopt": Cs().Adopt((string)o["key"], (string)o["legacy"]); break;
                    case "contact.zones":
                        {
                            var s = Cs(JsCompat.Truthy(o["fresh"]));
                            s.LoadTimeZones().Wait();
                            value = new JsonArray(((JsonArray)o["contacts"]).Select(c => { var z = s.TimelineZone(c); return z == null ? null : (JsonNode)new JsonObject { ["zone"] = z.Value.Zone, ["revision"] = z.Value.Revision }; }).ToArray());
                            break;
                        }
                    case "notes.read": value = Ns().Read((string)o["id"], JsCompat.Truthy(o["preview"])); break;
                    case "notes.set": Ns().Set((string)o["id"], (string)o["note"]); break;
                    case "notes.readNotes": value = LocalNotesStore.ReadNotes((string)o["file"]).DeepClone(); break;
                    case "notes.writeNotes": LocalNotesStore.WriteNotes((string)o["file"], (JsonObject)o["notes"].DeepClone()); break;
                    case "writeFile":
                        Directory.CreateDirectory(Path.GetDirectoryName((string)o["file"]));
                        File.WriteAllBytes((string)o["file"], o["base64"] != null ? Convert.FromBase64String((string)o["base64"]) : JsCompat.Utf8.GetBytes((string)o["text"]));
                        break;
                    default: throw new Exception("unknown op " + o["op"]);
                }
                results.Add(new JsonObject { ["ok"] = true, ["value"] = value });
            }
            catch (Exception e)
            {
                var b = e as BridgeHttpException ?? e.GetBaseException() as BridgeHttpException;
                results.Add(new JsonObject { ["ok"] = false, ["message"] = (b ?? e.GetBaseException()).Message, ["statusCode"] = b != null && b.StatusCode != 0 ? b.StatusCode : null });
            }
        }
        return results;
    }

    // ---------------- 比较 ----------------

    static readonly Regex Guid36 = new("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$");

    // 两边各自随机 / 各自时刻的值：写入时间换成占位，账号 id 只核对格式；数字统一按 double 比
    static JsonNode Normalize(JsonNode n)
    {
        switch (n)
        {
            case JsonObject o:
                var r = new JsonObject();
                foreach (var kv in o) r[kv.Key] = kv.Key == "updatedAt" && JsCompat.IsNumber(kv.Value, out _) ? "<time>" : Normalize(kv.Value);
                return r;
            case JsonArray a: return new JsonArray(a.Select(Normalize).ToArray());
            case JsonValue v when JsCompat.IsString(v, out string s): return Guid36.IsMatch(s) ? "<uuid>" : s;
            case JsonValue v when JsCompat.IsNumber(v, out double d): return d;
            default: return n?.DeepClone();
        }
    }

    static bool Same(JsonNode a, JsonNode b) => JsonNode.DeepEquals(Normalize(a), Normalize(b));

    static string Short(JsonNode n) { string s = JsCompat.Stringify(n); return s.Length > 300 ? s.Substring(0, 300) + "…" : s; }

    static JsonArray RunNode(string node, string driver, string src, JsonArray ops, string root, string work)
    {
        string opsFile = Path.Combine(work, "ops-" + Guid.NewGuid().ToString("N") + ".json"), outFile = opsFile + ".out";
        File.WriteAllText(opsFile, JsCompat.Stringify(ops), JsCompat.Utf8);
        var psi = new ProcessStartInfo(node) { UseShellExecute = false, RedirectStandardError = true, RedirectStandardOutput = true, CreateNoWindow = true };
        foreach (string a in new[] { driver, src, opsFile, outFile, root }) psi.ArgumentList.Add(a);
        var result = TestProcess.Run(psi);
        if (result.code != 0 || !File.Exists(outFile)) throw new Exception("node driver failed: " + result.stderr);
        return (JsonArray)JsCompat.Parse(File.ReadAllText(outFile, Encoding.UTF8));
    }

    static JsonArray Replace(JsonArray ops, string root) => (JsonArray)JsCompat.Parse(JsCompat.Stringify(ops).Replace("$ROOT", root.Replace("\\", "\\\\")));

    static void StoreDiff(string src, string driver, string node, string temp)
    {
        string nodeRoot = Path.Combine(temp, "node-side"), csRoot = Path.Combine(temp, "cs-side");
        Directory.CreateDirectory(nodeRoot); Directory.CreateDirectory(csRoot);
        var ops = Ops();
        JsonArray nodeResults;
        try { nodeResults = RunNode(node, driver, src, ops, nodeRoot, temp); }
        catch (Exception e) { Check(false, "bridge diff: run Node side (" + e.Message + ")"); return; }
        var csResults = RunCs(Replace(ops, csRoot), new(), new());
        Check(nodeResults.Count == ops.Count && csResults.Count == ops.Count, "bridge diff: both sides ran every step (" + ops.Count + ")");

        int differ = 0;
        for (int i = 0; i < ops.Count; i++)
        {
            JsCompat.IsString(ops[i]["id"], out string id);
            if (id?.StartsWith("aci:alias-", StringComparison.Ordinal) == true && (string)ops[i]["op"] == "contact.write")
            {
                string zone = (string)ops[i]["input"]["fields"]["timezone"];
                bool valid = !zone.EndsWith("/Invalid", StringComparison.Ordinal);
                foreach (var rows in new[] { nodeResults, csResults })
                {
                    var saved = rows[i + 1]["value"];
                    Check((bool)rows[i]["ok"] == valid && (bool)rows[i + 1]["ok"] &&
                        JsCompat.IsNumber(saved?["revision"], out double revision) && revision == (valid ? 1 : 0) &&
                        ((string)saved?["fields"]?["timezone"] ?? "") == (valid ? zone : ""),
                        "bridge diff: zone alias persistence " + zone + (rows == nodeResults ? " Node" : " native"));
                }
            }
            if (id is "broken" or "aci:extra" || (string)ops[i]["legacy"] is "broken" or "aci:extra")
                Check(!(bool)nodeResults[i]["ok"] && !(bool)csResults[i]["ok"], "bridge diff: reject corrupted contact " + (string)ops[i]["op"]);
            if (id == "keep" && (string)ops[i]["op"] == "contact.read")
                Check((string)csResults[i]["value"]?["fields"]?["name"] == "保留", "bridge diff: malformed input cannot clear contact fields");
            if (id is "damaged" or "duplicate" or "header")
                Check(JsCompat.IsNumber(nodeResults[i]["statusCode"], out double code) && code == 409 && (int?)csResults[i]["statusCode"] == 409,
                    "bridge diff: reject damaged note " + (string)ops[i]["op"] + " on both sides");
            if (id == "valid" && (string)ops[i]["op"] == "notes.read")
                Check(((string)csResults[i]["value"]).StartsWith("\ufeff\ufffd正文", StringComparison.Ordinal), "bridge diff: valid BOM and replacement character preserved");
            // 结果里的路径各是各的根目录：换成占位再比
            JsonNode n = JsCompat.Parse(JsCompat.Stringify(nodeResults[i]).Replace(nodeRoot.Replace("\\", "\\\\"), "<root>"));
            JsonNode c = JsCompat.Parse(JsCompat.Stringify(csResults[i]).Replace(csRoot.Replace("\\", "\\\\"), "<root>"));
            if (!Same(n, c))
            {
                differ++;
                if (n?["value"] is JsonArray na && c?["value"] is JsonArray ca && na.Count == ca.Count)
                {
                    // 列表结果：只列出不一样的那几项（连同输入）
                    var input = ops[i]["texts"] as JsonArray ?? ops[i]["names"] as JsonArray ?? ops[i]["values"] as JsonArray ?? ops[i]["contacts"] as JsonArray;
                    int shown = 0, total = 0;
                    for (int k = 0; k < na.Count; k++)
                    {
                        if (Same(na[k], ca[k])) continue;
                        total++;
                        if (shown++ < 25)
                        {
                            string inText = input != null && k < input.Count ? Short(input[k]) : "#" + k;
                            string cp = input?[k] is JsonValue iv && JsCompat.IsString(iv, out string s1) && s1.Length == 1 ? " U+" + ((int)s1[0]).ToString("X4") : "";
                            Console.WriteLine("  step " + i + " " + (string)ops[i]["op"] + " [" + k + "] " + inText + cp + ": node=" + Short(na[k]) + " c#=" + Short(ca[k]));
                        }
                    }
                    Console.WriteLine("  step " + i + ": " + total + " of " + na.Count + " items differ");
                }
                else Console.WriteLine("  step " + i + " " + (string)ops[i]["op"] + ": node=" + Short(n) + "\n           c#=" + Short(c));
            }
        }
        Check(differ == 0, "bridge diff: every step gives the same result / error text / status code as Node (" + ops.Count + " steps, " + differ + " differ)");

        // 写出的文件：文件名一样，内容按 JSON / 备注格式逐个比较
        var nodeFiles = Directory.GetFiles(nodeRoot, "*", SearchOption.AllDirectories).Select(f => Path.GetRelativePath(nodeRoot, f)).OrderBy(f => f, StringComparer.Ordinal).ToList();
        var csFiles = Directory.GetFiles(csRoot, "*", SearchOption.AllDirectories).Select(f => Path.GetRelativePath(csRoot, f)).OrderBy(f => f, StringComparer.Ordinal).ToList();
        Check(nodeFiles.SequenceEqual(csFiles), "bridge diff: same files written (" + nodeFiles.Count + ")" + (nodeFiles.SequenceEqual(csFiles) ? "" : " node-only: " + string.Join(",", nodeFiles.Except(csFiles)) + " c#-only: " + string.Join(",", csFiles.Except(nodeFiles))));
        Check(!csFiles.Any(f => f.EndsWith(".tmp")), "bridge diff: no temp files left behind");
        int contentDiff = 0, byteSame = 0;
        foreach (string rel in nodeFiles.Intersect(csFiles))
        {
            byte[] a = File.ReadAllBytes(Path.Combine(nodeRoot, rel)), b = File.ReadAllBytes(Path.Combine(csRoot, rel));
            if (a.AsSpan().SequenceEqual(b)) { byteSame++; continue; }
            bool same;
            string name = Path.GetFileName(rel);
            if (name == "account-id") same = Guid36.IsMatch(Encoding.UTF8.GetString(a)) && Guid36.IsMatch(Encoding.UTF8.GetString(b));
            else if (rel.EndsWith(".note"))
            {
                int ia = Array.IndexOf(a, (byte)10), ib = Array.IndexOf(b, (byte)10);
                same = ia > 0 && ib > 0 && Same(JsCompat.Parse(Encoding.UTF8.GetString(a, 0, ia)), JsCompat.Parse(Encoding.UTF8.GetString(b, 0, ib))) && a.AsSpan(ia).SequenceEqual(b.AsSpan(ib));
            }
            else
            {
                try { same = Same(JsCompat.Parse(Encoding.UTF8.GetString(a)), JsCompat.Parse(Encoding.UTF8.GetString(b))); }
                catch { same = false; }
            }
            if (!same) { contentDiff++; Console.WriteLine("  file differs: " + rel); }
        }
        Check(contentDiff == 0, "bridge diff: written files have the same content (" + byteSame + " byte-identical, rest same JSON)");

        // 交叉读：各读对方写的文件
        var reads = new JsonArray();
        foreach (JsonObject o in ops)
        {
            string op = (string)o["op"];
            if (op == "contact.write" || op == "contact.read" || op == "contact.adopt")
                foreach (string key in new[] { "id", "key" })
                    if (o[key] is JsonValue v && JsCompat.IsString(v, out string id) && id != "")
                        reads.Add(Op("contact.read", ("dir", o["dir"].DeepClone()), ("id", id)));
            if (op == "notes.set" || op == "notes.read")
            {
                reads.Add(Op("notes.read", ("legacy", o["legacy"].DeepClone()), ("dir", o["dir"].DeepClone()), ("id", o["id"].DeepClone())));
                reads.Add(Op("notes.read", ("legacy", o["legacy"].DeepClone()), ("dir", o["dir"].DeepClone()), ("id", o["id"].DeepClone()), ("preview", true)));
            }
            if (op == "notes.writeNotes") reads.Add(Op("notes.readNotes", ("file", o["file"].DeepClone())));
        }
        reads.Add(Op("contact.zones", ("dir", "$ROOT/contacts"), ("fresh", true), ("contacts", J("""[{"serviceId":"1"},{"id":"aci:1"},{"id":"conv-1"},{"serviceId":"new"},{"id":"aci:extra"}]"""))));
        reads.Add(Op("contact.identity", ("dir", "$ROOT/contacts")));
        JsonArray nodeOwn = RunNode(node, driver, src, reads, nodeRoot, temp), nodeOnCs = RunNode(node, driver, src, reads, csRoot, temp);
        JsonArray csOwn = RunCs(Replace(reads, csRoot), new(), new()), csOnNode = RunCs(Replace(reads, nodeRoot), new(), new());
        int crossA = 0, crossB = 0;
        for (int i = 0; i < reads.Count; i++)
        {
            if (!Same(nodeOwn[i], csOnNode[i])) { crossA++; Console.WriteLine("  c# reading node files, read " + i + ": " + Short(nodeOwn[i]) + " vs " + Short(csOnNode[i])); }
            if (!Same(csOwn[i], nodeOnCs[i])) { crossB++; Console.WriteLine("  node reading c# files, read " + i + ": " + Short(csOwn[i]) + " vs " + Short(nodeOnCs[i])); }
        }
        Check(crossA == 0, "bridge diff: C# reads every file Node wrote the same way Node does (" + reads.Count + " reads)");
        Check(crossB == 0, "bridge diff: Node reads every file C# wrote the same way C# does (" + reads.Count + " reads)");
        // 账号 id：对方读到的必须是同一个（切换版本后账号标识不变）
        string Ident(JsonArray r) => (string)r[reads.Count - 1]["value"];
        Check(Ident(nodeOwn) == Ident(csOnNode) && Ident(csOwn) == Ident(nodeOnCs), "bridge diff: account id survives switching versions");
    }
}
