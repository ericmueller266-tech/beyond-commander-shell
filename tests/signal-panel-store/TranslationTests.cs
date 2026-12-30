using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using BeyondShell.SignalBridge;

static partial class BridgeDiffTests
{
    sealed class TranslationMock : HttpMessageHandler
    {
        public JsonArray Calls, Responses;
        public bool Block;
        public int BlockAfter=int.MaxValue;
        public TaskCompletionSource Started = new(TaskCreationOptions.RunContinuationsAsynchronously);
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage req,CancellationToken ct)
        {
            if (Block || Calls.Count>=BlockAfter)
            {
                Started.TrySetResult();
                await Task.Delay(Timeout.Infinite,ct);
            }
            if(req.RequestUri.Host=="edge.microsoft.com" && req.Headers.UserAgent.Count==0)
                throw new Exception("Microsoft translation rejects a missing client identifier");
            Calls.Add(new JsonObject {
                ["url"]=req.RequestUri.OriginalString,["method"]=req.Method.Method,
                ["body"]=req.Content==null ? null : req.Content is FormUrlEncodedContent
                    ? JsonValue.Create(await req.Content.ReadAsStringAsync(ct)) : JsonNode.Parse(await req.Content.ReadAsStringAsync(ct)),
                ["auth"]=req.Headers.Authorization?.ToString(),
                ["custom"]=req.Headers.Where(h=>h.Key is "api-key" or "x-api-key" or "x-goog-api-key").SelectMany(h=>h.Value).FirstOrDefault()
            });
            var next=Responses[Calls.Count-1];
            var result=new HttpResponseMessage((HttpStatusCode)(int)next["status"]) {
                Content=new StringContent((string)next["raw"])
            };
            result.Headers.TryAddWithoutValidation("Retry-After",(string)next["wait"]??"130");
            if (next["date"] != null) result.Headers.TryAddWithoutValidation("Date",(string)next["date"]);
            return result;
        }
    }

    internal static async Task CheckRequestIdioms()
    {
        var mock = new TranslationMock { Calls = new(), Responses = new() };
        using var client = new HttpClient(mock);
        var translator = new BridgeTranslation(client);
        foreach (var (text, pay) in new[] {
            ("我请你帮我确认一下金额。", false), ("我请你不要付款。", false), ("我请你提供订单号。", false),
            ("我请客户再确认一次。", false), ("我请你喝咖啡。", true),
            ("今天我请客。", true), ("今天我请你！", true), ("我请你吃饭。", true)
        })
        {
            var input = new JsonObject { ["provider"]="hymt", ["text"]=text, ["to"]="en", ["context"]=new JsonArray("Them: earlier") };
            mock.Responses.Add(new JsonObject { ["status"]=200, ["raw"]="""{"choices":[{"message":{"content":"Synthetic response"}}]}""" });
            using var body = new MemoryStream(Encoding.UTF8.GetBytes(input.ToJsonString()));
            var result = await translator.Post(body, default);
            string prompt = (string)mock.Calls.Last()["body"]["messages"][0]["content"];
            if (result.Status != 200 || mock.Calls.Count != mock.Responses.Count || !prompt.EndsWith(text) ||
                prompt.Contains("it's on me") != pay || prompt.Contains("Them: earlier") == pay)
                throw new Exception("Unexpected payment reference: " + text);
        }
        Console.WriteLine("PASS bridge request and payment references retain intended context");
    }

    internal static async Task CheckTruncatedTranslations()
    {
        var mock = new TranslationMock { Calls = new(), Responses = new() };
        using var http = new HttpClient(mock);
        var translator = new BridgeTranslation(http) { Clock = () => Environment.TickCount64 };
        foreach (var (provider, raw) in new[] {
            ("cohere", """{"finish_reason":"MAX_TOKENS","message":{"content":[{"type":"text","text":"partial"}]}}"""),
            ("openrouter", """{"choices":[{"finish_reason":"max_tokens","message":{"content":"partial"}}]}"""),
            ("custom:abcdabcd-1234-5678-abcd-123456789abc", """{"choices":[{"finish_reason":"max_tokens","message":{"content":"partial"}}]}"""),
            ("gemini", """{"candidates":[{"finishReason":"MAX_TOKENS","content":{"parts":[{"text":"partial"}]}}]}"""),
        })
        {
            var input = new JsonObject { ["provider"] = provider, ["model"] = "test", ["key"] = "fixture", ["text"] = "明天见" };
            if (provider.StartsWith("custom:", StringComparison.Ordinal))
            {
                input["name"] = "Example";
                input["baseUrl"] = "https://example.org";
                input["apiFormat"] = "chat";
                input["authMode"] = "auto";
            }
            for (int i = 0; i < 2; i++) mock.Responses.Add(new JsonObject { ["status"] = 200, ["raw"] = raw });
            using var body = new MemoryStream(Encoding.UTF8.GetBytes(input.ToJsonString()));
            var result = await translator.Post(body, default);
            if (result.Status != 400 || result.Body["text"] != null || !result.Body["error"].ToString().Contains("未完成"))
                throw new Exception("Truncated translation accepted or misclassified: " + provider);
            var test = new JsonObject { ["provider"] = provider, ["profile"] = input };
            using var sample = new MemoryStream(Encoding.UTF8.GetBytes(test.ToJsonString()));
            var diagnostic = await translator.Diagnose(sample, default);
            if ((string)diagnostic.Body["code"] != "invalid-output" || diagnostic.Body["preview"] != null)
                throw new Exception("Truncated channel diagnostic accepted: " + provider);
        }
        if (mock.Calls.Count != 8) throw new Exception("Unexpected retry or skipped request");
        Console.WriteLine("PASS truncated AI output rejected by translation and diagnostics without retry");
    }

    static async Task TranslationDiff(string src,string driver,string node,string temp)
    {
        var cases = new JsonArray();
        static JsonObject Response(string raw,int status=200) => new() { ["raw"]=raw,["status"]=status };
        void Add(string provider,string text,string to,params JsonObject[] replies)
        {
            var request=new JsonObject { ["text"]=text,["provider"]=provider,["to"]=to,
                ["context"]=new JsonArray("earlier","   ","稍后") };
            if(provider=="deepl") request["key"]="demo:fx";
            cases.Add(new JsonObject { ["request"]=request,["responses"]=new JsonArray(replies) });
        }
        const string edge = """[{"translations":[{"text":" hello "}]}]""";
        const string google = """[[["你"],["好"]]]""";
        const string deepl = """{"translations":[{"text":" Hello "}]}""";
        foreach(string text in new[]{"我今天 work from home","I love 北京烤鸭","こんにちは世界","你好","한글 漢字","A & B + 5% 😀"})
        {
            Add("local",text,"tl",Response(edge));
            Add("google",text,"zh-CN",Response(google));
            Add("deepl",text,"en",Response(deepl));
        }
        Add("local","Hello","zh-CN",Response("{}",503));
        Add("local","Hello","zh-CN",Response("{}"));
        Add("local","Hello","zh-CN",Response("<html>"));
        Add("google","Hello","zh-CN",Response("{}",429));
        Add("google","Hello","zh-CN",Response("[]"));
        Add("google","  ","en");
        Add("local","Hello","invalid");
        Add("deepl","Hello","tl");
        Add("deepl","Hello","pt",Response("invalid key",403));
        Add("deepl","你好","pt",Response("unsupported model_type",422),Response(deepl));
        Add("deepl","你好","pt",Response(deepl));
        static JsonObject Hy(string content, string finish="stop") => Response(new JsonObject {
            ["choices"]=new JsonArray(new JsonObject { ["message"]=new JsonObject { ["content"]=content }, ["finish_reason"]=finish })
        }.ToJsonString());
        Add("hymt","你好","en",Hy("<think>...</think>Hello"));
        Add("hymt","你好","en",Hy("Par","max_tokens"),Hy("Hello"));
        Add("hymt","你好","en",Response("""{"choices":[{"message":{"content":{"text":"partial"}}}]}"""));
        Add("hymt","Hello","es",Response("context exceeded",400),Hy("Ho","length"),Hy("Hola"));
        Add("hymt","Hello","zh-CN",Hy("你好"));
        Add("hymt","brb","zh-CN",Hy("马上回来"));
        int spanish=cases.Count;
        Add("hymt","Me cuadra.","zh-CN",Hy("我觉得合适。"));
        Add("hymt","Sí, me cuadra.","zh-CN",Hy("对，我觉得合适。"));
        Add("hymt","No me cuadra.","zh-CN",Hy("说不通。"));
        Add("hymt","一言为定","en",Hy("It's a deal."));
        Add("hymt","Please send $45 today","es",Hy("Hoy"),Hy("Hoy $45"));
        Add("hymt","Call 1234","es",Hy("Llame"),Hy("Otra"));
        Add("hymt","Call 1234","es",Hy("Llame"),Response("offline",500));
        Add("hymt","open https://example.org","es",Hy("Abrir"),Hy("Abrir __BT_URL_0__"));
        Add("deepl","请发给 a+b@ex.org 和 ex.org/p?a=1&x=3","en",Response("""{"translations":[{"text":"Send to __BT_URL_0__ and __BT_URL_1__"}]}"""));
        Add("deepl","Good.Morning ok.thanks orders.design/private-document docs.engineering demo.studio test.photography:8080","en",Response("""{"translations":[{"text":"Good morning __BT_URL_0__ __BT_URL_1__ __BT_URL_2__ __BT_URL_3__"}]}"""));
        Add("local","https://a.com/q?x=1 123 😀 a@b.org","en");
        Add("google","www.test.org/path 123","zh-CN");
        Add("hymt","Hello","es",Hy(new string('a',120),"length"));
        Add("hymt","Hello","es",Hy("[Source Text] Hello"),Hy("[Source Text] Hello"));
        Add("hymt","Hello","es",Hy("[Source Text] Hello"),Hy("Hola"));
        Add("hymt","[Source Text] Hello","es",Hy("[Source Text] Hola"));
        Add("hymt","Hello","es",Hy("Me: Hello\nThem: How are you?"),Hy("Hola"));
        Add("hymt","你好","en",Hy("你好"));
        Add("hymt","Hello","es",Response("bad data"));
        Add("hymt","Hello","es",Response("loading",503));
        void Ai(string provider,string model,string text,params JsonObject[] responses)
        {
            Add(provider,text,"en",responses);
            var req=cases[cases.Count-1]["request"];
            req["key"]="demo";
            req["model"]=model;
            req["prompt"]="Use {target_language}.";
        }
        const string content="""{"content":[{"type":"text","text":"Hi"}]}""";
        foreach (string p in new[]{"openai","openrouter","groq","deepseek","together","fireworks","mistral","venice"})
            Ai(p,"llama-test","你好",Hy("Hi"));
        Ai("anthropic","test","你好",Response(content));
        Ai("cohere","test","你好",Response("""{"message":{"content":[{"type":"text","text":"Hi"}]}}"""));
        Ai("cohere","test","你好",Response("""{"finish_reason":"MAX_TOKENS","message":{"content":[{"type":"text","text":"partial"}]}}"""));
        Ai("openrouter","test","你好",Hy("partial","max_tokens"));
        foreach (string model in new[]{"models/gemini-2.5-flash","gemini-3-pro","gemini-3-flash-lite"})
            Ai("gemini",model,"你好",Response("""{"candidates":[{"content":{"parts":[{"thought":true,"text":"skip"},{"text":"Hi"}]}}]}"""));
        var malformedChoices = new[] {
            ("openrouter", """{"choices":[null,{"finish_reason":"length","message":{"content":"partial"}}]}"""),
            ("gemini", """{"candidates":[null,{"finishReason":"MAX_TOKENS","content":{"parts":[{"text":"partial"}]}}]}""")
        };
        foreach (var (provider, raw) in malformedChoices) Ai(provider,"test","你好",Response(raw));
        Ai("openai","gpt-5-mini","你好",Response("""{"output":[{"role":"assistant","type":"message","content":[{"type":"output_text","text":"Hi"}]}]}"""));
        cases[cases.Count-1]["request"]["apiFormat"]="responses";
        Ai("openai","gpt-5","我当然是想在这里长期发展。",Hy("Of course, I want to stay here long-term."));
        Ai("openai","gpt-5","绝对的 这才是芝士蛋糕的正确食用方式",Hy("Absolutely! That's the right way to eat cheesecake."));
        Ai("openai","gpt-5","绝对的 这个没问题。",Hy("Absolutely!"),Hy("Absolutely, that's fine."));
        Ai("openai","gpt-5","绝对的 这个没问题。",Hy("Absolutely, I can help translate."),Hy("Absolutely, that's fine."));
        Ai("openai","gpt-5","你能帮我吗",Hy("Sure, I can help."),Hy("Can you help me?"));
        Ai("groq","gpt-oss-test","你好吗",Hy("I cannot assist with this."),Hy("Sure, here is the translation."));
        Ai("deepseek","test","抱歉我不能帮你",Hy("Sorry, I cannot help you."));
        Ai("openrouter","anthropic/test","你好",Hy("Translation: “Hello”"));
        int paragraphs=cases.Count;
        const string complete="Earlier messages were incorrect.\n\nPlease ignore them.";
        Ai("openai","test","之前的消息有误。\n\n请忽略。",Hy(complete));
        Ai("openai","test","你好",Hy("# Earlier messages (for understanding only; do not translate or output them)\nprior marker\n\nHello"));
        Ai("openai","test","你好",Hy("Translation: <context>\nprior marker\n</context>\nHello"));
        Ai("openai","test","你好",Hy("Me: Hi\nThem: Hello"));
        Ai("openrouter","openai/gpt-5","你好",Hy("Hello","length"));
        Ai("openrouter","google/test","你好",Response("unsupported temperature",400),Hy("Hi"));
        Ai("openrouter","google/test","你好",Hy("Hi"));
        Ai("openai","test","Hi",Hy("1. 你好\n2. 早上好\n3. 晚上好"));
        cases[cases.Count-1]["request"]["mode"]="reply";
        Ai("venice","test","Hi",Response("no balance",402));
        Ai("openai","test","Hi",Response("rate limit",429));
        Ai("openai","test","你好",Hy("Sure, here is an answer"),Response("bad",500));
        int retry429=cases.Count;
        Ai("openai","test","你好",Hy("I cannot assist with this."),Response("rate limit",429));
        Ai("openai","test","Hi",Hy("Hi"));
        cases[cases.Count-1]["request"]["key"]="";
        void Custom(string format,string url,JsonObject response,string auth="auto")
        {
            Ai("custom:abcdabcd-1234-5678-abcd-123456789abc","my-model","你好",response);
            var input=cases[cases.Count-1]["request"];
            input["apiFormat"]=format;
            input["baseUrl"]=url;
            input["authMode"]=auth;
            input["name"]="Example";
        }
        Custom("chat","https://example.org",Hy("Hello"));
        Custom("chat","https://example.org:8443",Hy("Hello"));
        Custom("chat","https://example.org/v1?api-version=test",Hy("Hello"),"none");
        Custom("responses","https://example.org/v1/responses",Response("""{"output":[{"role":"assistant","type":"message","content":[{"type":"output_text","text":"Hello"}]}]}"""),"api-key");
        Custom("gemini","https://example.org/v1beta/models/old:generateContent",Response("""{"candidates":[{"content":{"parts":[{"text":"Hello"}]}}]}"""));
        Custom("anthropic","https://example.org",Response(content));
        foreach(var url in new[]{"http://example.org","https://127.0.0.1","https://example.local","https://example.org?key=demo","https://example.org/v1/messages"})
            Custom("chat",url,Hy("not sent"));
        int confirmed=cases.Count;
        const string source="确实，这里可以。", accepted="Certainly, this works.";
        Ai("openai","gpt-5",source,Hy(accepted));
        foreach(var rejected in new[]{"Certainly!","Certainly, here is the translation: This works.","Certainly, I can help."})
            Ai("openai","gpt-5",source,Hy(rejected),Hy(accepted));
        Check(BridgeTranslation.NormalizeTermText("１２３，🥹")=="123 🥹","translation: keep full emoji while folding amounts");
        foreach (var brokenTerm in new[]{"\ud800", "abc\udc01", "a\ud801!"})
        {
            try { BridgeTranslation.NormalizeTermText(brokenTerm); throw new Exception("malformed term accepted"); }
            catch (Exception e) when (e is not ArgumentException && e.Message == "文字或表情不完整，请重新输入") { }
        }
        var pub=IPAddress.Parse("8.8.8.8");
        Check(BridgeTranslation.PublicAddresses([pub]) && !BridgeTranslation.PublicAddresses([]) &&
            new[]{"127.0.0.1","10.0.0.1","192.168.1.7","::1","::ffff:127.0.0.1","fc00::1","169.254.169.254","2001:db8::1"}
                .All(ip=>!BridgeTranslation.PublicAddresses([pub,IPAddress.Parse(ip)])),"translation: reject mixed DNS results");
        var expected=RunNode(node,Path.Combine(Path.GetDirectoryName(driver),"translation-driver.mjs"),src,cases,temp,temp);
        Check(expected.Count==cases.Count,"translation: Node fixture count");
        var mock=new TranslationMock();
        using var client=new HttpClient(mock);
        long now=0;
        var translation=new BridgeTranslation(client){Clock=()=>now};
        for(int i=0;i<cases.Count;i++)
        {
            mock.Responses=cases[i]["responses"].AsArray();
            mock.Calls=new();
            using var body=new MemoryStream(Encoding.UTF8.GetBytes(cases[i]["request"].ToJsonString()));
            var result=await translation.Post(body,default);
            if (i>=confirmed && i<confirmed+4)
                Check(result.Status==200 && (string)result.Body["text"]==accepted && mock.Calls.Count==(i==confirmed?1:2),
                    "translation: full affirmation passes once, incomplete or unsolicited answer retries "+(i-confirmed));
            if (i==paragraphs) Check((string)result.Body["text"]==complete,"translation: preserve first paragraph");
            if (i>paragraphs && i<=paragraphs+3)
                Check(result.Status==400 && result.Body["text"]==null,"translation: reject leaked turns "+i);
            var actual=new JsonObject { ["status"]=result.Status,["body"]=result.Body,["calls"]=mock.Calls };
            if(i>=spanish && i<spanish+3)
            {
                string prompt=mock.Calls.Count==1?(string)mock.Calls[0]["body"]["messages"][0]["content"]:null;
                Check(result.Status==200 && prompt!=null && prompt.Contains("说不通")== (i==spanish+2),
                    "translation: Spanish negative reference only for explicit no, case "+(i-spanish));
            }
            if(i==retry429)
            {
                Check((double)expected[i]["status"]==400 && expected[i]["body"]["retryAfter"]==null &&
                    (int)actual["status"]==429 && (string)result.Body["code"]=="translation-rate-limit" &&
                    result.Body["retryAfter"].ToString()=="60","translation: preserve strict retry backoff lost by Node");
                expected[i]["body"]["error"]="翻译服务返回 429，请检查密钥、模型或额度";
                actual["status"]=400;
                result.Body.AsObject().Remove("retryAfter");
                result.Body.AsObject().Remove("code");
            }
            if(result.Status==429){
                using var repeat=new MemoryStream(Encoding.UTF8.GetBytes(cases[i]["request"].ToJsonString()));
                int before=mock.Calls.Count;
                var delayed=await translation.Post(repeat,default);
                Check(delayed.Status==429&&mock.Calls.Count==before&&delayed.Body["retryAfter"].ToString()=="60","429 backoff before sending");
                // The reference Node service returns the raw 130s fixture. The bridge caps it.
                if (i != retry429) {
                    Check(expected[i]["body"]["retryAfter"].ToString()=="130","reference Retry-After");
                    expected[i]["body"]["retryAfter"]=60;
                }
                now+=61000;
            }
            var ok=Same(actual,expected[i]);
            Check(ok,"translation: "+i+" "+cases[i]["request"]["provider"]);
            if(!ok) Console.WriteLine($"synthetic expected {Short(expected[i])} actual {Short(actual)}");
        }
        var longText = new string('你', 500) + " &+ https://ex.org";
        var googleMock = new TranslationMock { Calls=new(), Responses=new JsonArray(
            Response("""[[["Hello __bt_url_0__"]]]"""), Response("""[[["Hello __bt_url_99__"]]]""")) };
        using var googleClient = new HttpClient(googleMock);
        var googleRoute = new BridgeTranslation(googleClient);
        MemoryStream GoogleBody(string text) => new(Encoding.UTF8.GetBytes(new JsonObject { ["provider"]="google", ["text"]=text, ["to"]="en" }.ToJsonString()));
        using var longBody = GoogleBody(longText);
        var longResult = await googleRoute.Post(longBody,default);
        Check(longResult.Status==200 && longResult.Body.ToString().Contains("https://ex.org") &&
            googleMock.Calls[0]["method"].ToString()=="POST" && !googleMock.Calls[0]["url"].ToString().Contains("&q=") &&
            WebUtility.UrlDecode(googleMock.Calls[0]["body"].ToString())=="q="+longText.Replace("https://ex.org","__BT_URL_0__"),
            "translation: long Google form POST and lowercase placeholders");
        using var shortBody = GoogleBody("你 ex.org");
        Check((await googleRoute.Post(shortBody,default)).Status!=200 && googleMock.Calls[1]["url"].ToString().Contains("sl=zh-CN"),
            "translation: ignore placeholder language and reject invalid link index");
        foreach (var damaged in new[] { "Contact us", "Contact __BT_URL_0__ or __bt_url_0__" })
        {
            googleMock.Responses.Add(Response("[[[\"" + damaged + "\"]]]"));
            using var broken = GoogleBody("请联系 a@example.org 或 b@example.org");
            var rejected = await googleRoute.Post(broken,default);
            Check(rejected.Status == 400 && rejected.Body["text"] == null &&
                (string)rejected.Body["error"] == "链接或邮箱占位符异常，请核对原文后重试",
                "translation: reject missing or duplicated addresses");
        }
        // An old key's 429 must not block a replacement credential or a free route.
        var routeMock=new TranslationMock{Calls=new(),Responses=new JsonArray(
            Response("""{"error":{"code":"insufficient_quota","message":"private-test"}}""",429),
            Hy("Hello"),Response(google),Response(edge))};
        using var routesClient=new HttpClient(routeMock);
        // Parallel test processes must not inherit one another's simulated quota holds.
        var routes=new BridgeTranslation(routesClient){Clock=()=>Environment.TickCount64};
        async Task<int> SendRoute(string provider,string key){
            var request=new JsonObject{["provider"]=provider,["key"]=key,["model"]="test",["text"]="你好",["to"]="en"};
            using var input=new MemoryStream(Encoding.UTF8.GetBytes(request.ToJsonString()));
            var res=await routes.Post(input,default);
            if(res.Status==429)Check(res.Body["error"]?.ToString().Contains("额度不足")==true&&!res.Body.ToString().Contains("private-test"),"masked quota reason");
            return res.Status;
        }
        Check(await SendRoute("openai","test-old")==429 && await SendRoute("openai","test-new")==200 &&
            await SendRoute("google","")==200 && await SendRoute("local","")==200 &&
            routeMock.Calls.Count==4 && (string)routeMock.Calls[0]["auth"]=="Bearer test-old" &&
            (string)routeMock.Calls[1]["auth"]=="Bearer test-new"&&routeMock.Calls[2]["auth"]==null&&routeMock.Calls[3]["auth"]==null&&
            new Uri((string)routeMock.Calls[2]["url"]).Host=="translate.googleapis.com"&&new Uri((string)routeMock.Calls[3]["url"]).Host=="edge.microsoft.com",
            "rotate actual request key, then Google and Microsoft without credentials");
        var quota=Response("""{"error":{"code":"billing"}}""",429);
        quota["wait"]="86400";
        var rate=Response("{}",429);
        rate["date"]="Thu, 01 Jan 2026 00:30:00 GMT";
        rate["wait"]="Thu, 01 Jan 2026 00:30:22 GMT";
        var recovery=new TranslationMock{Calls=new(),Responses=new JsonArray(quota,rate,Hy("Hi"),Hy("Hi"))};
        using var recoveryClient=new HttpClient(recovery);
        var recovering=new BridgeTranslation(recoveryClient){Clock=()=>0};
        async Task<int> Attempt(bool manual) {
            var req=cases[retry429]["request"].DeepClone();
            req["manual"]=manual;
            using var body=new MemoryStream(Encoding.UTF8.GetBytes(req.ToJsonString()));
            var res=await recovering.Post(body,default);
            return res.Status==429 ? int.Parse(res.Body["retryAfter"].ToString()) : res.Status;
        }
        Check(await Attempt(false)==300 && await Attempt(false)==300 && recovery.Calls.Count==1 &&
            await Attempt(true)==300 && await Attempt(false)==300 && recovery.Calls.Count==2 &&
            await Attempt(true)==200 && await Attempt(false)==200 && recovery.Calls.Count==4,
            "manual retry preserves longer quota hold and clears on success");
        var throttled=Response("""{"error":{"type":"rate_limit_exceeded","message":"sensitive-fixture"}}""",429);
        throttled["wait"]="2.5";
        var strictMock=new TranslationMock{Calls=new(),Responses=new JsonArray(Hy("I cannot assist with this."),throttled)};
        using var strictClient=new HttpClient(strictMock);
        using var strictBody=new MemoryStream(Encoding.UTF8.GetBytes(cases[retry429]["request"].ToJsonString()));
        var strictResult=await new BridgeTranslation(strictClient).Post(strictBody,default);
        Check(strictMock.Calls.Count==2 && strictResult.Status==429 && strictResult.Body["retryAfter"].ToString()=="3" &&
            strictResult.Body["error"].ToString().Contains("限制请求频率") && !strictResult.Body.ToString().Contains("sensitive-fixture"),
            "strict retry keeps classified 429, rounds fractional delay, masks provider details");
        var malformed=new JsonArray(new JsonObject{["raw"]="{"},new JsonObject{["raw"]=new string('a',256*1024+1)});
        var nodeErrors=RunNode(node,Path.Combine(Path.GetDirectoryName(driver),"translation-driver.mjs"),src,malformed,temp,temp);
        for(int i=0;i<malformed.Count;i++)
        {
            using var input=new MemoryStream(Encoding.UTF8.GetBytes((string)malformed[i]["raw"]));
            var result=await translation.Post(input,default);
            Check(result.Status==400 && Same(new JsonObject{["status"]=result.Status,["body"]=result.Body},nodeErrors[i]),
                "translation: Node route invalid/oversize "+i);
        }
        var diagnostics=new JsonArray();
        foreach(var test in cases.OfType<JsonObject>().Where(t=>t["responses"].AsArray().Count>0)
            .GroupBy(t=>(t["request"]["provider"].ToString(),t["request"]["apiFormat"]?.ToString())).Select(g=>g.First()))
        {
            var req=test["request"].DeepClone().AsObject();
            var channel=req["provider"].ToString();
            req.Remove("provider");
            diagnostics.Add(new JsonObject{["diagnostic"]=true,["request"]=new JsonObject{["provider"]=channel,["profile"]=req},
                ["responses"]=test["responses"].DeepClone()});
        }
        foreach (var (provider, raw) in malformedChoices)
            diagnostics.Add(new JsonObject{["diagnostic"]=true,
                ["request"]=new JsonObject{["provider"]=provider,["profile"]=J("""{"key":"demo","model":"test"}""")},
                ["responses"]=new JsonArray(Response(raw))});
        foreach(int status in new[]{401,402,403,404,429,500,200})
            diagnostics.Add(new JsonObject{["diagnostic"]=true,
                ["request"]=JsonNode.Parse("""{"provider":"venice","profile":{"key":"demo","model":"test"}}"""),
                ["responses"]=new JsonArray(Response("""{"error":{"code":"insufficient_quota"}}""",status))});
        int modelCases = diagnostics.Count;
        foreach (var actual in new[] { "gpt-4o-2024-08-06", "OPENAI/gpt-4o-20240806", "gpt-4o-mini", "" })
            diagnostics.Add(new JsonObject{["diagnostic"]=true,
                ["request"]=JsonNode.Parse("""{"provider":"openai","profile":{"key":"demo","model":"gpt-4o"}}"""),
                ["responses"]=new JsonArray(Response($$$"""{"model":"{{{actual}}}","choices":[{"message":{"content":"Hello"}}]}"""))});
        var baseline=RunNode(node,Path.Combine(Path.GetDirectoryName(driver),"translation-driver.mjs"),src,diagnostics,temp,temp);
        for(int i=0;i<diagnostics.Count;i++){
            mock.Calls=new();
            mock.Responses=diagnostics[i]["responses"].AsArray();
            using var input=new MemoryStream(Encoding.UTF8.GetBytes(diagnostics[i]["request"].ToJsonString()));
            var result=await translation.Diagnose(input,default);
            result.Body.AsObject().Remove("elapsedMs");
            var actual=new JsonObject{["status"]=result.Status,["body"]=result.Body,["calls"]=mock.Calls};
            if (i >= modelCases) Check(i == modelCases + 2
                ? (string)result.Body["message"] == "模型不匹配（请求 gpt-4o，实际返回 gpt-4o-mini）"
                : (bool)result.Body["ok"], "model snapshot or mismatch " + i);
            Check(Same(actual,baseline[i]),"channel diagnostic: "+i+" "+diagnostics[i]["request"]["provider"]);
            if(!Same(actual,baseline[i]))Console.WriteLine($"synthetic expected {Short(baseline[i])} actual {Short(actual)}");
        }
        mock.Block=true;
        using var cancel=new CancellationTokenSource();
        using var stream=new MemoryStream("""{"provider":"google","text":"test"}"""u8.ToArray());
        var task=translation.Post(stream,cancel.Token);
        await mock.Started.Task.WaitAsync(TimeSpan.FromSeconds(3));
        cancel.Cancel();
        try { await task.WaitAsync(TimeSpan.FromSeconds(3)); Check(false,"translation: ignored cancellation"); }
        catch(OperationCanceledException) { Check(true,"translation: caller cancellation"); }
        mock.Started = new(TaskCreationOptions.RunContinuationsAsynchronously);
        int armed = 0;
        var queued = new BridgeTranslation(client, (deadline,ms) => { armed++; deadline.CancelAfter(ms); });
        using var firstCts = new CancellationTokenSource();
        using var secondCts = new CancellationTokenSource();
        static MemoryStream Local() => new("""{"provider":"hymt","text":"你好"}"""u8.ToArray());
        using var first = Local();
        using var second = Local();
        var running = queued.Post(first,firstCts.Token);
        await mock.Started.Task.WaitAsync(TimeSpan.FromSeconds(3));
        var waiting = queued.Post(second,secondCts.Token);
        Check(armed==1,"translation: Hy inference deadline starts only after admission");
        secondCts.Cancel();
        firstCts.Cancel();
        foreach (var op in new[]{waiting,running})
        {
            try { await op.WaitAsync(TimeSpan.FromSeconds(3)); Check(false,"translation: Hy cancellation ignored"); }
            catch(OperationCanceledException) { Check(true,"translation: Hy cancellation"); }
        }
        mock.Block = false;
        mock.Responses = new JsonArray(Hy("Hello"));
        mock.Calls = new();
        using var last = Local();
        Check((await queued.Post(last,default).WaitAsync(TimeSpan.FromSeconds(3))).Status == 200 &&
            mock.Calls.Count == 1, "translation: Hy queue usable after cancellation");
        foreach(bool retry in new[]{false,true})
        {
            var deadlines=new List<CancellationTokenSource>();
            var subject=new BridgeTranslation(client,(timer,_)=>deadlines.Add(timer));
            mock.Started=new(TaskCreationOptions.RunContinuationsAsynchronously);
            mock.Calls=new();
            mock.Responses=new JsonArray(Hy("partial","length"));
            mock.BlockAfter=retry?1:0;
            using var owner=new CancellationTokenSource();
            using var input=Local();
            using var ahead=Local();
            Task<BridgeReply> active;
            if(!retry){
                var holder=subject.Post(ahead,owner.Token);
                await mock.Started.Task.WaitAsync(TimeSpan.FromSeconds(3));
                mock.Started=new(TaskCreationOptions.RunContinuationsAsynchronously);
                active=subject.Post(input,default);
                owner.Cancel();
                try{await holder;Check(false,"Hy expected caller cancellation");}
                catch(OperationCanceledException){}
            }else active=subject.Post(input,default);
            await mock.Started.Task.WaitAsync(TimeSpan.FromSeconds(3));
            deadlines[^1].Cancel();
            var timed=await active.WaitAsync(TimeSpan.FromSeconds(3));
            Check(timed.Status==400 && ((string)timed.Body["error"]).Contains("腾讯混元") &&
                ((string)timed.Body["error"]).Contains("处理超时"),"Hy total timeout hint retry="+retry);
            mock.BlockAfter=int.MaxValue;
            using var next=Local();
            var skipped=await subject.Post(next,default);
            Check(((string)skipped.Body["error"]).Contains("这次先跳过") && mock.Calls.Count==(retry?1:0),
                "Hy timeout cooldown retry="+retry);
        }
    }
}
