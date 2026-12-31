using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization.Metadata;

namespace BeyondShell.SignalBridge;

internal static partial class JsCompat
{
    // 照 V8（Node 22）json-parser.cc 的流程写：出错位置和报错文字都和 JSON.parse 一样（网页桥把 e.message 原样回给网页）
    sealed class JsReader
    {
        enum Tok { Eos, String, Number, LBrace, RBrace, LBrack, RBrack, True, False, Null, Colon, Comma, Ws, Illegal }
        readonly string s; int i;
        const int MaxContext = 10, MinLengthForContext = MaxContext * 2 + 1;
        readonly bool snapshot;
        public JsReader(string text, bool snapshot = false)
        {
            s = text ?? throw new ArgumentNullException(nameof(text));
            this.snapshot = snapshot;
        }

        static Tok TokFor(int c) => c switch
        {
            -1 => Tok.Eos,
            '"' => Tok.String,
            '-' or (>= '0' and <= '9') => Tok.Number,
            '{' => Tok.LBrace, '}' => Tok.RBrace, '[' => Tok.LBrack, ']' => Tok.RBrack,
            't' => Tok.True, 'f' => Tok.False, 'n' => Tok.Null,
            ':' => Tok.Colon, ',' => Tok.Comma,
            ' ' or '\t' or '\n' or '\r' => Tok.Ws,
            _ => Tok.Illegal,
        };
        int Cur => i < s.Length ? s[i] : -1;
        Tok Peek => TokFor(Cur);
        void SkipWs() { while (i < s.Length && (s[i] == ' ' || s[i] == '\t' || s[i] == '\n' || s[i] == '\r')) i++; }

        string Where(string prefix = " in JSON")
        {
            int line = 1, lastBreak = 0, k = 0;
            for (; k < i; k++)
            {
                if (s[k] == '\r' && k < i - 1 && s[k + 1] == '\n') k++;
                if (s[k] == '\r' || s[k] == '\n') { line++; lastBreak = k + 1; }
            }
            return prefix + " at position " + i + " (line " + line + " column " + (1 + k - lastBreak) + ")";
        }

        JsonException Unexpected(Tok tok, string message = null)
        {
            if (message != null) return new JsonException(message + Where(message.EndsWith(" after JSON") ? "" : " in JSON"));
            switch (tok)
            {
                case Tok.Eos: return new JsonException("Unexpected end of JSON input");
                case Tok.Number: return new JsonException("Unexpected number" + Where());
                case Tok.String: return new JsonException("Unexpected string" + Where());
            }
            if (s is "[object Object]" or "undefined" or "Infinity" or "NaN") return new JsonException("\"" + s + "\" is not valid JSON");
            string ch = s[i].ToString();
            if (s.Length < MinLengthForContext) return new JsonException("Unexpected token '" + ch + "', \"" + s + "\" is not valid JSON");
            if (i < MaxContext) return new JsonException("Unexpected token '" + ch + "', \"" + s.Substring(0, i + MaxContext) + "\"... is not valid JSON");
            if (i < s.Length - MaxContext) return new JsonException("Unexpected token '" + ch + "', ...\"" + s.Substring(i - MaxContext, 2 * MaxContext) + "\"... is not valid JSON");
            return new JsonException("Unexpected token '" + ch + "', ...\"" + s.Substring(i - MaxContext) + "\" is not valid JSON");
        }
        JsonException UnexpectedChar(int c) => Unexpected(c == -1 ? Tok.Eos : c <= 0xFF ? TokFor(c) : Tok.Illegal);

        void ExpectNext(Tok t, string message = null) { SkipWs(); if (Peek != t) throw Unexpected(Peek, message); }

        public JsonNode ParseDocument()
        {
            var v = Value(0);
            SkipWs();
            if (Peek != Tok.Eos) throw Unexpected(Peek, "Unexpected non-whitespace character after JSON");
            return v;
        }

        JsonNode Value(int depth)
        {
            if (depth > 4096) throw new JsonException("JSON nested too deeply");
            SkipWs();
            switch (Peek)
            {
                case Tok.String: return JsonValue.Create(Str());
                case Tok.Number: return JsonValue.Create(Num());
                case Tok.True: Literal("true"); return JsonValue.Create(true);
                case Tok.False: Literal("false"); return JsonValue.Create(false);
                case Tok.Null: Literal("null"); return null;
                case Tok.LBrace:
                    {
                        i++;
                        var o = new JsonObject();
                        SkipWs();
                        if (Peek == Tok.RBrace) { i++; return o; }
                        ExpectNext(Tok.String, "Expected property name or '}'");
                        while (true)
                        {
                            string k = Str();
                            if (snapshot && o.ContainsKey(k)) throw new InvalidDataException("资料字段重复");
                            ExpectNext(Tok.Colon, "Expected ':' after property name");
                            i++;
                            var v = Value(depth + 1);
                            if (!snapshot) o.Remove(k);
                            o[k] = v;
                            SkipWs();
                            if (Peek == Tok.Comma) { i++; ExpectNext(Tok.String, "Expected double-quoted property name"); continue; }
                            if (Peek != Tok.RBrace) throw Unexpected(Peek, "Expected ',' or '}' after property value");
                            i++;
                            return o;
                        }
                    }
                case Tok.LBrack:
                    {
                        i++;
                        var a = new JsonArray();
                        SkipWs();
                        if (Peek == Tok.RBrack) { i++; return a; }
                        while (true)
                        {
                            a.Add(Value(depth + 1));
                            SkipWs();
                            if (Peek == Tok.Comma) { i++; continue; }
                            if (Peek != Tok.RBrack) throw Unexpected(Peek, "Expected ',' or ']' after array element");
                            i++;
                            return a;
                        }
                    }
                default:
                    throw UnexpectedChar(Cur);
            }
        }

        // ScanLiteral：后面几个字母对不上时报那个字母；字符串提前结束报 Unexpected end
        void Literal(string w)
        {
            int remaining = s.Length - i;
            if (remaining >= w.Length && string.CompareOrdinal(s, i + 1, w, 1, w.Length - 1) == 0) { i += w.Length; return; }
            i++;
            for (int k = 0; k < Math.Min(w.Length - 1, remaining - 1); k++)
            {
                if (w[1 + k] != s[i]) throw UnexpectedChar(s[i]);
                i++;
            }
            throw Unexpected(Tok.Eos);
        }

        static bool Digit(int c) => c >= '0' && c <= '9';

        double Num()
        {
            int start = i;
            if (Cur == '-')
            {
                i++;
                if (!Digit(Cur)) throw Unexpected(Cur == -1 ? Tok.Eos : TokForLatin1(Cur), "No number after minus sign");
            }
            if (Cur == '0')
            {
                i++;
                if (Digit(Cur)) throw Unexpected(Tok.Number);
            }
            else while (Digit(Cur)) i++;
            if (Cur == '.')
            {
                i++;
                if (!Digit(Cur)) throw Unexpected(Cur == -1 ? Tok.Eos : TokForLatin1(Cur), "Unterminated fractional number");
                while (Digit(Cur)) i++;
            }
            if (Cur == 'e' || Cur == 'E')
            {
                i++;
                if (Cur == '-' || Cur == '+') i++;
                if (!Digit(Cur)) throw Unexpected(Cur == -1 ? Tok.Eos : TokForLatin1(Cur), "Exponent part is missing a number");
                while (Digit(Cur)) i++;
            }
            // double.Parse 和 JS 一样按 IEEE 最近值舍入；超出范围是 ±Infinity（JS 也是）
            return double.Parse(s.AsSpan(start, i - start), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture);
        }

        static Tok TokForLatin1(int c) => c <= 0xFF ? TokFor(c) : Tok.Illegal;

        string Str()
        {
            i++;   // 开头的 "
            var sb = new StringBuilder();
            while (true)
            {
                if (i >= s.Length) throw Unexpected(Tok.Illegal, "Unterminated string");
                char c = s[i];
                if (c == '"') { i++; return sb.ToString(); }
                if (c < 0x20) throw Unexpected(Tok.Illegal, "Bad control character in string literal");
                if (c != '\\') { sb.Append(c); i++; continue; }
                i++;
                int e = Cur;
                if (e < 0 || e > 0xFF) throw UnexpectedChar(e);
                switch (e)
                {
                    case '"': sb.Append('"'); break;
                    case '\\': sb.Append('\\'); break;
                    case '/': sb.Append('/'); break;
                    case 'b': sb.Append('\b'); break;
                    case 'f': sb.Append('\f'); break;
                    case 'n': sb.Append('\n'); break;
                    case 'r': sb.Append('\r'); break;
                    case 't': sb.Append('\t'); break;
                    case 'u':
                        {
                            int value = 0;
                            for (int k = 0; k < 4; k++)
                            {
                                i++;
                                int h = Cur, digit = h >= '0' && h <= '9' ? h - '0' : h >= 'a' && h <= 'f' ? h - 'a' + 10 : h >= 'A' && h <= 'F' ? h - 'A' + 10 : -1;
                                if (digit < 0) throw Unexpected(Tok.Illegal, "Bad Unicode escape");
                                value = value * 16 + digit;
                            }
                            sb.Append((char)value);
                            break;
                        }
                    default: throw Unexpected(Tok.Illegal, "Bad escaped character");
                }
                i++;
            }
        }
    }
}
