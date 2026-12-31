using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization.Metadata;

namespace BeyondShell.SignalBridge;

// 网页桥迁 C# 时要和 Node 版行为一模一样的那些细节（读写同一批文件，新旧版本可以来回切换）
internal static partial class JsCompat
{
    public static readonly JsonSerializerOptions Compact = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping, TypeInfoResolver = new DefaultJsonTypeInfoResolver() };
    public static readonly UTF8Encoding Utf8 = new(false);
    // 落盘资料一旦解码失败就不能继续整表写回。一般 JS 字符串转换仍遵循替代字符语义。
    public static readonly UTF8Encoding StrictUtf8 = new(false, true);

    // JSON.parse，规则和 JS 完全一样：
    // - 同名键后一个生效（System.Text.Json 的 JsonNode 遇到重名键会报错）
    // - 字符串里可以有落单的代理项转义（"\ud83d"）：Node 写的备注预览把表情截成一半时就会这样，System.Text.Json 读不了
    // - 数字一律是 double；不许注释、尾逗号、单引号、前导 0
    public static JsonNode Parse(string text) => new JsReader(text).ParseDocument();

    // 同一个对象内的重名字段会被 JS 静默合并，磁盘资料不能用合并后的值整表回写。
    public static JsonNode ParseSnapshot(string text) => new JsReader(text, snapshot: true).ParseDocument();

    // JSON.stringify(value)（indent > 0 时是 JSON.stringify(value, null, indent)），输出和 Node 逐字节一样：
    // 只转义 " \ 和控制字符（\b \f \n \r \t 用短写，其余 \u00xx 小写），落单的代理项写成 \udxxx；数字按 JS 的写法
    public static string Stringify(JsonNode node, int indent = 0)
    {
        var sb = new StringBuilder();
        Write(sb, node, indent, 0);
        return sb.ToString();
    }

    static void Write(StringBuilder sb, JsonNode n, int indent, int level)
    {
        switch (n)
        {
            case null: sb.Append("null"); return;
            case JsonObject o:
                {
                    if (o.Count == 0) { sb.Append("{}"); return; }
                    sb.Append('{');
                    bool first = true;
                    foreach (var kv in o)
                    {
                        if (!first) sb.Append(',');
                        first = false;
                        if (indent > 0) { sb.Append('\n'); sb.Append(' ', indent * (level + 1)); }
                        Quote(sb, kv.Key); sb.Append(':'); if (indent > 0) sb.Append(' ');
                        Write(sb, kv.Value, indent, level + 1);
                    }
                    if (indent > 0) { sb.Append('\n'); sb.Append(' ', indent * level); }
                    sb.Append('}');
                    return;
                }
            case JsonArray a:
                {
                    if (a.Count == 0) { sb.Append("[]"); return; }
                    sb.Append('[');
                    for (int k = 0; k < a.Count; k++)
                    {
                        if (k > 0) sb.Append(',');
                        if (indent > 0) { sb.Append('\n'); sb.Append(' ', indent * (level + 1)); }
                        Write(sb, a[k], indent, level + 1);
                    }
                    if (indent > 0) { sb.Append('\n'); sb.Append(' ', indent * level); }
                    sb.Append(']');
                    return;
                }
            case JsonValue v:
                switch (Kind(v))
                {
                    case JsonValueKind.String: Quote(sb, v.GetValue<string>()); return;
                    case JsonValueKind.True: sb.Append("true"); return;
                    case JsonValueKind.False: sb.Append("false"); return;
                    case JsonValueKind.Number: IsNumber(v, out double num); sb.Append(NumberToString(num)); return;
                    default: sb.Append("null"); return;
                }
        }
    }

    static void Quote(StringBuilder sb, string s)
    {
        sb.Append('"');
        for (int k = 0; k < s.Length; k++)
        {
            char c = s[k];
            switch (c)
            {
                case '"': sb.Append("\\\""); break;
                case '\\': sb.Append("\\\\"); break;
                case '\b': sb.Append("\\b"); break;
                case '\f': sb.Append("\\f"); break;
                case '\n': sb.Append("\\n"); break;
                case '\r': sb.Append("\\r"); break;
                case '\t': sb.Append("\\t"); break;
                default:
                    if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4"));
                    else if (char.IsHighSurrogate(c) && k + 1 < s.Length && char.IsLowSurrogate(s[k + 1])) { sb.Append(c).Append(s[k + 1]); k++; }
                    else if (char.IsSurrogate(c)) sb.Append("\\u").Append(((int)c).ToString("x4"));
                    else sb.Append(c);
                    break;
            }
        }
        sb.Append('"');
    }

    // Number.prototype.toString()：最短能还原的数字，按 JS 规则决定写成普通小数还是 1e+21 这种指数形式
    public static string NumberToString(double d)
    {
        if (double.IsNaN(d) || double.IsInfinity(d)) return "null";   // JSON.stringify 对 NaN / Infinity 写 null
        if (d == 0) return "0";                                         // -0 也写 0
        // 取最短能还原的有效数字（.NET Core 3.0 起 "R" 就是最短表示，和 JS 一样）
        string shortest = Math.Abs(d).ToString("R", System.Globalization.CultureInfo.InvariantCulture);
        string digits; int exp;   // 值 = 0.digits × 10^exp（JS 规范里的 s 和 n）
        int ePos = shortest.IndexOfAny(new[] { 'E', 'e' });
        string mant = ePos >= 0 ? shortest.Substring(0, ePos) : shortest;
        int e10 = ePos >= 0 ? int.Parse(shortest.Substring(ePos + 1), System.Globalization.CultureInfo.InvariantCulture) : 0;
        int dot = mant.IndexOf('.');
        string intPart = dot >= 0 ? mant.Substring(0, dot) : mant, frac = dot >= 0 ? mant.Substring(dot + 1) : "";
        string all = (intPart + frac).TrimStart('0');
        int lead = (intPart + frac).Length - all.Length;
        exp = intPart.Length - lead + e10;
        digits = all.TrimEnd('0');
        if (digits.Length == 0) return "0";
        int k = digits.Length, n = exp;
        var sb = new StringBuilder();
        if (d < 0) sb.Append('-');
        if (k <= n && n <= 21) { sb.Append(digits); sb.Append('0', n - k); }
        else if (0 < n && n <= 21) { sb.Append(digits, 0, n).Append('.').Append(digits, n, k - n); }
        else if (-6 < n && n <= 0) { sb.Append("0.").Append('0', -n).Append(digits); }
        else
        {
            sb.Append(digits[0]);
            if (k > 1) sb.Append('.').Append(digits, 1, k - 1);
            int e = n - 1;
            sb.Append('e').Append(e >= 0 ? "+" : "-").Append(Math.Abs(e));
        }
        return sb.ToString();
    }

    // String(x)
    public static string JsString(JsonNode n) => n switch
    {
        null => "null",
        JsonArray a => string.Join(",", a.Select(x => x == null ? "" : JsString(x))),
        JsonObject => "[object Object]",
        JsonValue v => Kind(v) switch
        {
            JsonValueKind.String => v.GetValue<string>(),
            JsonValueKind.Number => IsNumber(v, out double num) ? NumberToString(num) : "NaN",
            JsonValueKind.True => "true",
            JsonValueKind.False => "false",
            _ => "null",
        },
        _ => "",
    };

    // String.prototype.toLowerCase()：按 Unicode 完整映射（İ -> i\u0307；词尾的 Σ -> ς），.NET 的 ToLowerInvariant 只做一对一映射
    public static string JsLower(string s)
    {
        var sb = new StringBuilder(s.Length);
        for (int k = 0; k < s.Length; k++)
        {
            char c = s[k];
            // 词尾 Σ 要看上下文；其余按 Node 22（ICU 78.3）导出的码位表，和 .NET 自带的 Unicode 版本无关
            if (c == '\u03a3') { sb.Append(FinalSigma(s, k) ? '\u03c2' : '\u03c3'); continue; }
            if (char.IsHighSurrogate(c) && k + 1 < s.Length && char.IsLowSurrogate(s[k + 1]))
            {
                string pair = JsLowerMap.Lower(char.ConvertToUtf32(c, s[k + 1]));
                if (pair == null) sb.Append(c).Append(s[k + 1]); else sb.Append(pair);
                k++; continue;
            }
            string one = JsLowerMap.Lower(c);
            if (one == null) sb.Append(c); else sb.Append(one);
        }
        return sb.ToString();
    }

    // Unicode Final_Sigma：前面（跳过可忽略字符）是有大小写的字母，后面（跳过可忽略字符）不是
    static bool FinalSigma(string s, int at)
    {
        static bool Ignorable(char c) => System.Globalization.CharUnicodeInfo.GetUnicodeCategory(c) is System.Globalization.UnicodeCategory.NonSpacingMark or System.Globalization.UnicodeCategory.EnclosingMark or System.Globalization.UnicodeCategory.Format or System.Globalization.UnicodeCategory.ModifierSymbol
            || c == '\'' || c == '.' || c == ':' || c == '·' || c == '’' || c == '\u00ad';
        static bool Cased(char c) => char.IsUpper(c) || char.IsLower(c) || System.Globalization.CharUnicodeInfo.GetUnicodeCategory(c) == System.Globalization.UnicodeCategory.TitlecaseLetter;
        int b = at - 1;
        while (b >= 0 && Ignorable(s[b])) b--;
        if (b < 0 || !Cased(s[b])) return false;
        int f = at + 1;
        while (f < s.Length && Ignorable(s[f])) f++;
        return f >= s.Length || !Cased(s[f]);
    }

    // JsonValue.GetValueKind() 对 ±Infinity 的 double 会抛异常（JS 的 JSON.parse("1e400") 就是 Infinity）
    public static JsonValueKind Kind(JsonValue v) => v.TryGetValue(out double _) ? JsonValueKind.Number : v.GetValueKind();

    // typeof x === 'number'（值可能是解析出来的 double，也可能是代码里用 int / long 建的）
    public static bool IsNumber(JsonNode n, out double v)
    {
        v = 0;
        if (n is not JsonValue jv || Kind(jv) != JsonValueKind.Number) return false;
        if (jv.TryGetValue(out double d)) { v = d; return true; }
        if (jv.TryGetValue(out int i)) { v = i; return true; }
        if (jv.TryGetValue(out long l)) { v = l; return true; }
        if (jv.TryGetValue(out float f)) { v = f; return true; }
        if (jv.TryGetValue(out decimal m)) { v = (double)m; return true; }
        if (jv.TryGetValue(out JsonElement e) && e.TryGetDouble(out d)) { v = d; return true; }
        return double.TryParse(jv.ToJsonString(), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out v);
    }
    public static bool IsFiniteNumber(JsonNode n) => IsNumber(n, out double v) && double.IsFinite(v);
    public static bool IsInteger(JsonNode n) => IsNumber(n, out double v) && double.IsFinite(v) && Math.Floor(v) == v;
    // JSON 转义可以留下半个代理对。规范化之前拒绝它，避免替换字符改变待发正文。
    public static bool WellFormedText(string text)
    {
        for (int i = 0; i < text.Length; i++)
        {
            if (!char.IsSurrogate(text[i])) continue;
            if (!char.IsSurrogatePair(text, i)) return false;
            i++;
        }
        return true;
    }

    public static bool IsString(JsonNode n, out string s)
    {
        s = null;
        return n is JsonValue jv && Kind(jv) == JsonValueKind.String && jv.TryGetValue(out s);
    }

    // JS 的“真值”（!x 为假）
    public static bool Truthy(JsonNode n)
    {
        if (n == null) return false;
        if (n is JsonObject || n is JsonArray) return true;
        var jv = (JsonValue)n;
        return Kind(jv) switch
        {
            JsonValueKind.False => false,
            JsonValueKind.True => true,
            JsonValueKind.String => jv.GetValue<string>().Length > 0,
            JsonValueKind.Number => IsNumber(jv, out double d) && d != 0 && !double.IsNaN(d),
            _ => false,
        };
    }

    // JS 正则 \s 和 String.prototype.trim 认的空白（和 .NET 的 \s / char.IsWhiteSpace 不同：JS 有 \ufeff，没有 \u0085）
    public static bool IsJsWhite(char c) => c switch
    {
        '\t' or '\n' or '\v' or '\f' or '\r' or ' ' or '\u00a0' or '\u1680' or '\u2028' or '\u2029' or '\u202f' or '\u205f' or '\u3000' or '\ufeff' => true,
        _ => c >= '\u2000' && c <= '\u200a',
    };

    public static string JsTrim(string s)
    {
        int a = 0, b = s.Length;
        while (a < b && IsJsWhite(s[a])) a++;
        while (b > a && IsJsWhite(s[b - 1])) b--;
        return s.Substring(a, b - a);
    }

    // s.replace(/\s+/g, ' ')
    public static string CollapseWhite(string s)
    {
        var sb = new StringBuilder(s.Length);
        bool inWhite = false;
        foreach (char c in s)
        {
            if (IsJsWhite(c)) { if (!inWhite) sb.Append(' '); inWhite = true; }
            else { sb.Append(c); inWhite = false; }
        }
        return sb.ToString();
    }

    // createHash('sha256').update(string).digest('hex')：字符串按 UTF-8（落单的代理项变成 U+FFFD，和 Node 一样）
    public static string Sha256Hex(string s) => System.Convert.ToHexString(SHA256.HashData(Utf8.GetBytes(s))).ToLowerInvariant();

    // 先写临时文件、刷到磁盘再改名替换（Node 版：writeFileSync + fsync + renameSync）。临时文件最后总会删掉
    public static void WriteDurable(string file, string temp, byte[] bytes, bool createNew = false, string backup = null)
    {
        try
        {
            using (var fs = new FileStream(temp, createNew ? FileMode.CreateNew : FileMode.Create, FileAccess.Write, FileShare.None))
            {
                fs.Write(bytes);
                fs.Flush(true);
            }
            if (backup == null) File.Move(temp, file, true);
            else File.Replace(temp, file, backup);
        }
        finally { try { File.Delete(temp); } catch { } }
    }
}

// Node 版的错误：StatusCode = error.statusCode，0 = 没设（各接口自己决定，比如 e.statusCode || 400）
internal sealed class BridgeHttpException : Exception
{
    public int StatusCode { get; }
    public BridgeHttpException(string message, int statusCode = 0, Exception inner = null) : base(message, inner) { StatusCode = statusCode; }
    // 对 null 取属性时 Node 抛的 TypeError 文字（接口原样回给网页）
    public static BridgeHttpException NullRead(string property) => new("Cannot read properties of null (reading '" + property + "')");
}
