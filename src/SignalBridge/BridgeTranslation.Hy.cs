using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using static BeyondShell.SignalBridge.JsCompat;

namespace BeyondShell.SignalBridge;

internal sealed partial class BridgeTranslation
{
    sealed class HyFailure(string message) : Exception(message);
    const string HyHint = "原文已保留。想继续在本机翻译：在指挥舱首页下载并启动“腾讯混元”；也可以在翻译设置里改用微软免费或谷歌免费（内容会发给第三方）。";
    static readonly HttpClient Loopback = new(new SocketsHttpHandler {
        UseProxy = false, UseCookies = false, AllowAutoRedirect = false
    }) { Timeout = Timeout.InfiniteTimeSpan };
    readonly TranslationQueue.PrioritySlots hySlot = new(1);
    long skipUntil;
    string skipReason;

    static int HyTimeout(string text) => 40000 + Math.Min(80000, text.Length * 120);
    static readonly string[] ChineseNames = ["英语","日语","韩语","西班牙语","法语","德语","葡萄牙语","俄语","中文","意大利语","荷兰语","波兰语","土耳其语","阿拉伯语","印尼语","越南语","泰语","马来语","印地语","菲律宾语","丹麦语","瑞典语","芬兰语","希腊语","爱尔兰语","捷克语","斯洛伐克语","匈牙利语","罗马尼亚语","保加利亚语","克罗地亚语","斯洛文尼亚语","爱沙尼亚语","拉脱维亚语","立陶宛语","马耳他语","乌克兰语","白俄罗斯语","挪威语","萨米语（北萨米语）","冰岛语","塞尔维亚语","波斯尼亚语","黑山语","马其顿语","阿尔巴尼亚语","卢森堡语","罗曼什语","加泰罗尼亚语","拉丁语","威尔士语","巴斯克语","加利西亚语","苏格兰盖尔语","法罗语","亚美尼亚语","格鲁吉亚语","阿塞拜疆语","哈萨克语"];
    static readonly string[] EnglishNames = ["English","Japanese","Korean","Spanish","French","German","Portuguese","Russian","Chinese","Italian","Dutch","Polish","Turkish","Arabic","Indonesian","Vietnamese","Thai","Malay","Hindi","Filipino","Danish","Swedish","Finnish","Greek","Irish","Czech","Slovak","Hungarian","Romanian","Bulgarian","Croatian","Slovenian","Estonian","Latvian","Lithuanian","Maltese","Ukrainian","Belarusian","Norwegian","Northern Sami","Icelandic","Serbian","Bosnian","Montenegrin","Macedonian","Albanian","Luxembourgish","Romansh","Catalan","Latin","Welsh","Basque","Galician","Scottish Gaelic","Faroese","Armenian","Georgian","Azerbaijani","Kazakh"];
    static string Background(JsonArray context)
    {
        int left = 2400;
        var lines = new Stack<string>();
        foreach (var item in context.Reverse())
        {
            var line = (string)item;
            if (JsTrim(line).Length == 0) continue;
            if (line.Length > 600) line = line[..600] + "…";
            if (line.Length > left) break;
            left -= line.Length;
            lines.Push(line);
        }
        return string.Join("\n",lines);
    }

    static string HyPrompt(string text,string to,string background,List<(string word,string target)> refs)
    {
        bool zh = to == "zh-CN" || Chinese(text);
        string target = (zh ? ChineseNames : EnglishNames)[Array.IndexOf(Languages,to)];
        if(refs.Count>0){
            string pairs=string.Join("\n",refs.Select(pair=>pair.word+(zh?" 翻译成 ":" translates to ")+pair.target));
            return zh ? $"参考下面的翻译：\n{pairs}\n\n将以下文本翻译为{target}，注意只需要输出翻译后的结果，不要额外解释：\n{text}"
                : $"Reference the following translations:\n{pairs}\n\nTranslate the following text into {target}. Note that you must ONLY output the translated result without any additional explanation:\n{text}";
        }
        if (background.Length > 0)
            return zh ? $"【背景信息】\n{background}\n\n请结合背景信息将以下文本翻译为{target}。\n\n【待翻译文本】\n{text}"
                : $"[Background Information]\n{background}\n\nPlease translate the following text into {target}, taking the provided background information into consideration.\n\n[Source Text]\n{text}";
        return zh ? $"将以下文本翻译为{target}，注意只需要输出翻译后的结果，不要额外解释：\n\n{text}"
            : $"Translate the following text into {target}. Note that you should only output the translated result without any additional explanation:\n\n{text}";
    }

    static string StripThinking(string value)
    {
        int end = value.LastIndexOf("</think>",StringComparison.OrdinalIgnoreCase);
        if (end >= 0) value = value[(end+8)..];
        int open = value.IndexOf("<think>",StringComparison.OrdinalIgnoreCase);
        return JsTrim(open < 0 ? value : value[..open]);
    }

    static bool Repeated(string value)
    {
        if (value.Length < 120) return false;
        var tail = value[^40..];
        int first = value.IndexOf(tail,StringComparison.Ordinal);
        return first < value.Length-40 && value.IndexOf(tail,first+1,StringComparison.Ordinal) < value.Length-40;
    }

    HyFailure Pause(int seconds,string reason,string error)
    {
        skipUntil = Environment.TickCount64 + seconds * 1000;
        skipReason = reason;
        return new HyFailure(error);
    }

    static bool DialogueEcho(string output,string source)
    {
        // Match the context markers in bt-translate-core, including a single unlabelled turn.
        const string header=@"</?context>|(?:earlier|previous) messages[ \t]*\((?:for understanding only|context only)\b|^[ \t]*(?:#{1,6}[ \t]*)?(?:earlier|previous) messages[ \t]*(?:[:：][ \t]*)?\r?\n";
        const string turns=@"^[ \t]*(?:[-*•][ \t]*)?(?:\*\*)?(?:【(?:我|对方|對方|他们|他們)】|\[(?:me|them|我|对方)\]|(?:me|them|我|对方|對方|他们|他們|她们|她們|本人|用户|用戶)[ \t]*[:：])";
        const RegexOptions options=RegexOptions.IgnoreCase|RegexOptions.CultureInvariant|RegexOptions.Multiline;
        return Regex.IsMatch(output,header,options) && !Regex.IsMatch(source,header,options) ||
            Regex.Count(output,turns,options)>=2 && !Regex.IsMatch(source,turns,options);
    }

    static bool PromptEcho(string output,string source)
    {
        const string markers=@"只需要输出翻译后的结果|only output the translated result|【待翻译文本】|\[Source Text\]|【背景信息】|\[Background Information\]|背景对话（仅供理解语境）|参考下面的翻译|Reference the following translations";
        const RegexOptions options=RegexOptions.IgnoreCase|RegexOptions.CultureInvariant|RegexOptions.Multiline;
        return DialogueEcho(output,source) ||
            Regex.Matches(output,markers,options).Any(m=>!source.Contains(m.Value,StringComparison.OrdinalIgnoreCase));
    }

    async Task<string> HyTranslate(string text,string to,JsonArray context,CancellationToken ct,CancellationToken caller,bool interactive,Action startDeadline)
    {
        using (var queue = CancellationTokenSource.CreateLinkedTokenSource(caller))
        {
            queue.CancelAfter(HyTimeout(text) + 5000);
            try { await hySlot.WaitAsync(interactive,queue.Token); }
            catch (OperationCanceledException) when (!caller.IsCancellationRequested)
            { throw new HyFailure("混元正忙（前面还有消息在翻），这条没等到"); }
        }
        int timeout = HyTimeout(text);
        try
        {
            startDeadline();
            var remaining = skipUntil - Environment.TickCount64;
            if (remaining > 0) throw new HyFailure($"{skipReason}，这次先跳过（{(remaining+999)/1000} 秒后再试）");
            var refs=Idioms.References(text,to);
            var expected=Tokens(text);
            string background = refs.Count==0?Background(context):"";
            string first=null;
            int lost=0;
            bool longer = false;
            using var attempt = CancellationTokenSource.CreateLinkedTokenSource(ct);
            attempt.CancelAfter(timeout);
            for (int number=1; ; number++)
            {
                attempt.Token.ThrowIfCancellationRequested();
                if(number>2)throw new HyFailure("本次翻译未完成，请重试");
                var body = new JsonObject {
                    ["model"]="Hy-MT2-1.8B", ["stream"]=false,
                    ["messages"]=new JsonArray(new JsonObject { ["role"]="user", ["content"]=HyPrompt(text,to,background,refs) }),
                    ["temperature"]=0.7, ["top_p"]=0.6, ["top_k"]=20, ["repeat_penalty"]=1.05,
                    ["max_tokens"]=Math.Clamp(text.Length * (longer ? 12 : 5),longer ? 512 : 256,4096)
                };
                using var request = new HttpRequestMessage(HttpMethod.Post,"http://127.0.0.1:8991/v1/chat/completions") {
                    Content=new StringContent(Stringify(body), Encoding.UTF8,"application/json")
                };
                using var response = await (transport ?? Loopback).SendAsync(request,HttpCompletionOption.ResponseHeadersRead,attempt.Token);
                int status = (int)response.StatusCode;
                string raw = await Read(response.Content, 1<<20, attempt.Token);
                if(first!=null && !response.IsSuccessStatusCode)return first;
                if (status is 400 or 500 && background.Length > 0 &&
                    Regex.IsMatch(raw,"context|n_ctx|exceed|kv cache|too long",RegexOptions.IgnoreCase | RegexOptions.CultureInvariant))
                {
                    background = "";
                    continue;
                }
                if (status == 503) throw Pause(8,"混元模型刚才还在加载","模型还在加载（503）：指挥舱刚启动时要等几秒到几十秒");
                if (!response.IsSuccessStatusCode) throw Pause(10,$"混元模型服务刚才报错（{status}）",$"模型服务报错（{status}）");
                JsonObject result;
                try {result=JsonNode.Parse(raw) as JsonObject;}
                catch(JsonException) when(first!=null){return first;}
                var choice = FirstCandidate(result?["choices"]);
                string output = IsString((choice?["message"] as JsonObject)?["content"], out var content) ? StripThinking(content) : "";
                if (Truncated(result))
                {
                    if(first!=null)return first;
                    if (Repeated(output)) throw new HyFailure("模型一直在重复同一段话，没翻完");
                    if (!longer && number<2) { longer = true; continue; }
                    if (output.Length != 0) throw new HyFailure("译文太长被截断，没翻完");
                }
                if (output.Length == 0) return first??throw new HyFailure("模型没给出译文");
                if (!JsCompat.WellFormedText(output)) throw new HyFailure("译文中的文字或表情不完整，请重试");
                bool echo=PromptEcho(output,text);
                if(echo && (background.Length>0 || refs.Count>0) && number<2){ background="";refs.Clear();continue; }
                if (to is not ("zh-CN" or "ja") && Regex.IsMatch(output,"[㐀-䶿一-鿿]"))
                    return first??throw new HyFailure("模型没翻成目标语言（译文里还有中文）");
                if (echo)
                    return first??throw new HyFailure("模型把提示词也输出了");
                var missing=Missing(expected,output);
                if(first!=null)return missing.Count<lost?output:first;
                if(missing.Count>0 && number<2){
                    first=output;
                    lost=missing.Count;
                    refs.InsertRange(0,missing.Take(8).Select(x=>(x,x)));
                    background="";
                    continue;
                }
                return output;
            }
        }
        catch (Exception e) when (e is JsonException or Failure) { throw new HyFailure("模型服务回的内容读不懂"); }
        catch (OperationCanceledException) when (!caller.IsCancellationRequested)
        {
            if (ct.IsCancellationRequested)
                throw Pause(20,"混元模型刚才处理超时","排队或重试后处理超时，请稍后再试");
            int seconds = (timeout+500)/1000;
            throw Pause(20,$"混元模型刚才 {seconds} 秒没翻完",$"{seconds} 秒没翻完：这台电脑跑它太慢，或者正忙");
        }
        catch (Exception e) when (e is HttpRequestException or IOException)
        {
            caller.ThrowIfCancellationRequested();
            throw Pause(15,"混元模型刚才连不上","连不上（127.0.0.1:8991）：模型还没下载或没启动。在指挥舱首页点“腾讯混元”");
        }
        finally { hySlot.Release(); }
    }
}
