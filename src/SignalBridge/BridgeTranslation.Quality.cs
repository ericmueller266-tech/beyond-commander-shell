using System.Text.RegularExpressions;
using static BeyondShell.SignalBridge.JsCompat;

namespace BeyondShell.SignalBridge;

internal sealed partial class BridgeTranslation
{
    const RegexOptions Ignore = RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.ECMAScript;
    const string Refusals = @"\b(?:i\s*(?:'m|am)\s+)?(?:sorry|afraid)[,.]?\s+(?:but\s+)?i\s+(?:can(?:'|no)t|cannot|won't|am\s+unable\s+to|'m\s+unable\s+to)\b|\bi\s+(?:can(?:'|no)t|cannot|am\s+unable\s+to|'m\s+unable\s+to)\s+(?:assist|help|translate|comply|fulfill|process|provide|generate)|\b(?:cannot|can't|unable to)\s+(?:assist|help|process|generate|translate|provide)\s+(?:with\s+)?(?:this|that|such|the)|\bas\s+(?:an?\s+)?(?:ai|language model|assistant)\b.{0,40}(?:cannot|can't|unable|won't)|content\s+(?:policy|guidelines|restrictions).{0,30}(?:prevent|prohibit|cannot)|(?:抱歉|对不起|很遗憾)[，,、\s]*(?:我)?(?:无法|不能|没办法|不可以)";
    const string Inability = @"做不到|办不到|做不了|帮不了|处理不了|无法|不能|不可以|没办法|没法|不行|不会|抱歉|对不起|不好意思|遗憾|sorry|can'?t|cannot|unable|won'?t";
    const string Openers = @"^(?:sure|certainly|of course|absolutely|here(?:'s| is| are)|i(?:'d| would) be happy|i can help|as an ai|okay[,!]? here|好的[，,]?\s*(?:以下|这是)|当然[，,]?\s*(?:可以|以下)|以下是|这是(?:翻译|译文))";
    const string SourceOpeners = @"^(?:好的|好|当然|没问题|可以|行|嗯|ok|okay|sure|yes|是的|对)";

    static bool TranslatedOpener(string output,string source)
    {
        // Keep stand-alone affirmations distinct from absolute negatives and
        // reject a one-word reply if the source also contains a sentence.
        var intro = Regex.Match(source,@"^[“""'‘「『\s]*(?:绝对|絕對|肯定|确实|確實)(?:的)?(?:[，,。.!！、\s…—-]+|$)");
        if (intro.Success)
        {
            var lead = Regex.Match(output,@"^(?:absolutely|certainly|of course|sure)(?:[，,。.!！、\s…—-]+|$)",Ignore);
            if (!lead.Success || Regex.IsMatch(source[intro.Length..],@"[\p{L}\p{N}]") !=
                Regex.IsMatch(output[lead.Length..],@"[\p{L}\p{N}]")) return false;
        }
        else
        {
            var start = Regex.Match(source,@"^[“""'‘「『\s]*([我你他她]们?)[，,\s]*(?:当然|自然是|肯定|确实|绝对)");
            if (!start.Success) return false;
            string subject = start.Groups[1].Value switch {
                "我"=>"i", "我们"=>"we", "你" or "你们"=>"you", "他"=>"he", "她"=>"she", _=>"they"
            };
            if (!Regex.IsMatch(output,@"^(?:of course|certainly|absolutely|sure)[,，\s]+"+subject+@"\b",Ignore)) return false;
        }
        return (!Regex.IsMatch(output,@"\b(help|assist)\b",Ignore) || Regex.IsMatch(source,"帮|协助|援助"))
            && (!Regex.IsMatch(output,@"\btranslat(e|ion)\b",Ignore) || Regex.IsMatch(source,"翻译|译文"))
            && (!Regex.IsMatch(output,@"\bprovide\b",Ignore) || source.Contains("提供"));
    }

    static bool Answered(string output,string text)
    {
        string src = JsTrim(text);
        if (output.Length <= 500 && Regex.IsMatch(output,Refusals,Ignore) && !Regex.IsMatch(src,Inability,Ignore)) return true;
        if (Regex.IsMatch(output,@"\bhere(?:['’]s| is| are)\s+(?:(?:the|your|a)\s+)?(?:english\s+)?translations?\b",Ignore)
            && !Regex.IsMatch(src,"翻译|译文|translation",Ignore)) return true;
        if (Regex.IsMatch(output,@"\bas an ai\b",Ignore) && !Regex.IsMatch(src,"作为.{0,4}(AI|人工智能)|as an ai",Ignore)) return true;
        if (Regex.IsMatch(output,Openers,Ignore) && !Regex.IsMatch(src,SourceOpeners,Ignore) && !TranslatedOpener(output,src)) return true;
        return output.Length>160 && output.Length > src.Length*(Regex.Count(src,"[㐀-鿿]")>src.Length/2 ? 6 : 3.5);
    }

    static string Clean(string value,string text,bool reply)
    {
        if (reply)
        {
            var lines = JsTrim(value).Split('\n').Select(s=>JsTrim(Regex.Replace(s,@"^\s*(?:[0-9]+[.、)]|[-•])\s*","")))
                .Where(s=>s.Length!=0).ToArray();
            if (lines.Length!=3 || lines.Any(line=>!Regex.IsMatch(line,"[㐀-鿿]")))
                throw new Failure("模型未返回三条中文建议，请重新生成或更换模型");
            return string.Join("\n",lines);
        }
        string output = StripThinking(value), src = JsTrim(text);
        output = Regex.Replace(output,@"^(?:PREVIOUS MESSAGES|Earlier messages)[\s\S]*?\n\n","",Ignore);
        if (!Regex.IsMatch(src,@"^(translation|translated|output|result|译文|翻译|输出|结果|traducción|traduccion|resultado|salida)\s*[:：]",Ignore))
            output = Regex.Replace(output,@"^(translation|translated text|translated|output|result|译文|翻译|traducción|traduccion)\s*[:：]\s*","",Ignore);
        output = Regex.Replace(output,@"^\s*</?(source|translation|target|output)>\s*","",Ignore);
        output = Regex.Replace(JsTrim(output),@"</?(source|translation|target|output)>$","",Ignore).TrimEnd();
        if (!Regex.IsMatch(src,@"^(Me|Them)\s*:")) output = Regex.Replace(output,@"^(Me|Them)\s*:\s*","");
        static bool Wrapped(string s) => s.Length>1 && (s[0],s[^1]) is ('"','"') or ('“','”') or ('「','」') or ('\'','\'') or ('«','»');
        if (Wrapped(output) && !Wrapped(src))
        {
            string inner = output[1..^1];
            if (!inner.Contains(output[0]) && !inner.Contains(output[^1])) output = inner;
        }
        return JsTrim(Regex.Replace(output,@"\n{3,}","\n\n"));
    }
}
