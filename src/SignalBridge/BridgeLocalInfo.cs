using System.Globalization;
using System.Text.Json.Nodes;
using System.Xml;
using System.Xml.Linq;
using static BeyondShell.SignalBridge.JsCompat;

namespace BeyondShell.SignalBridge;

internal sealed class BridgeLocalInfo(HttpClient client=null, TimeProvider time=null)
{
    static readonly HttpClient weather=new(new HttpClientHandler { AllowAutoRedirect=false,UseCookies=false })
        { Timeout=TimeSpan.FromSeconds(10), MaxResponseContentBufferSize=4_000_000 };
    static readonly HttpClient local=new(new HttpClientHandler { UseCookies=false,MaxAutomaticRedirections=5 })
        { Timeout=TimeSpan.FromSeconds(12), MaxResponseContentBufferSize=12_000_000 };
    readonly TimeProvider clock=time ?? TimeProvider.System;
    sealed class State
    {
        public readonly Dictionary<string,(DateTimeOffset at,JsonObject value)> Cache=new();
        public int Busy;
    }
    readonly State simple=new(), detailed=new();
    static BridgeReply Fail(string reason) => new(400,new JsonObject { ["error"]=reason });

    public async Task<BridgeReply> Get(bool full,string city,CancellationToken ct)
    {
        if (city==null || city.Length>200 || JsTrim(city).Length==0)
            return Fail(full ? "请先在“城市”里填客户告诉你的城市" : "请填写城市");
        city=JsTrim(city);
        var state=full ? detailed : simple;
        var key=full ? JsLower(city) : city;
        lock (state)
        {
            if (state.Cache.TryGetValue(key,out var hit) && clock.GetUtcNow()-hit.at<TimeSpan.FromMinutes(30))
                return new(200,hit.value.DeepClone());
            if (state.Busy>=2) return Fail(full ? "查询繁忙，稍后再试" : "天气查询繁忙");
            state.Busy++;
        }
        try
        {
            var value=await Query(city,full,ct);
            lock (state)
            {
                state.Cache.Remove(key);
                if (state.Cache.Count>=100) state.Cache.Remove(state.Cache.MinBy(x=>x.Value.at).Key);
                state.Cache[key]=(clock.GetUtcNow(),value.DeepClone().AsObject());
            }
            return new(200,value);
        }
        catch (BridgeHttpException ex) { return Fail(ex.Message); }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch { return Fail("天气服务暂不可用"); }
        finally { lock (state) state.Busy--; }
    }

    async Task<JsonObject> Query(string city,bool full,CancellationToken ct)
    {
        async Task<string> Fetch(string url)
        {
            try
            {
                using var request=new HttpRequestMessage(HttpMethod.Get,url);
                if (request.RequestUri.Host=="api.weather.gov")
                {
                    request.Headers.UserAgent.ParseAdd("BeyondCommander (follow-up panel)");
                    request.Headers.Accept.ParseAdd("application/geo+json");
                }
                using var response=await (client ?? (full ? local : weather)).SendAsync(request,ct);
                response.EnsureSuccessStatusCode();
                string raw=await response.Content.ReadAsStringAsync(ct);
                if (raw.Length>(full ? 3000000 : 1000000)) throw new BridgeHttpException("天气响应过大");
                return raw;
            }
            catch when (full && !ct.IsCancellationRequested) { return null; }
        }
        async Task<JsonNode> Json(string url)
        {
            string raw=await Fetch(url);
            if (raw==null) return null;
            try { return JsonNode.Parse(raw); }
            catch (System.Text.Json.JsonException) when (full) { return null; }
        }
        Task<JsonNode> Geo(string lang) => Json("https://geocoding-api.open-meteo.com/v1/search?name="+Uri.EscapeDataString(city)+"&count=1&language="+lang);
        var zh=Geo("zh");
        var en=full ? Geo("en") : zh;
        await Task.WhenAll(zh,en);
        var g=(zh.Result?["results"] as JsonArray)?.FirstOrDefault();
        if (g==null) throw new BridgeHttpException(full ? "没查到这个城市，请核对“城市”里填的名字（可以写英文，例如 Houston, Texas）" : "未找到城市，请试英文城市名");
        var english=(en.Result?["results"] as JsonArray)?.FirstOrDefault() ?? g;
        string place=string.Join(full ? "，" : " · ",new[]{"name","admin1","country"}.Select(k=>(string)g[k]).Where(s=>!string.IsNullOrEmpty(s)));
        if (!IsFiniteNumber(g["latitude"]) || !IsFiniteNumber(g["longitude"])) throw new BridgeHttpException("天气服务暂不可用");
        double lat=(double)g["latitude"],lon=(double)g["longitude"];
        string coords=FormattableString.Invariant($"latitude={lat}&longitude={lon}");
        string forecast="https://api.open-meteo.com/v1/forecast?"+coords+"&current=temperature_2m,weather_code&timezone=auto";
        if (!full)
        {
            var current=(await Json(forecast))?["current"] as JsonObject;
            var result=new JsonObject { ["city"]=place };
            if (current?.ContainsKey("temperature_2m")==true) result["temperature"]=current["temperature_2m"]?.DeepClone();
            if (current?.ContainsKey("weather_code")==true) result["code"]=current["weather_code"]?.DeepClone();
            return result;
        }
        bool us=(string)g["country_code"]=="US";
        var since=clock.GetUtcNow().AddDays(-7).ToString("yyyy-MM-dd",CultureInfo.InvariantCulture);
        string name=(string)english["name"], region=(string)english["admin1"];
        string search="\""+name+"\""+(!string.IsNullOrEmpty(region) && name!=region ? " "+region : "")+" when:7d";
        var wx=Json(forecast+"&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum,wind_gusts_10m_max&forecast_days=3");
        var quake=Json("https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&"+coords+"&maxradiuskm=300&minmagnitude=4&orderby=time&limit=5&starttime="+since);
        var alert=us ? Json(FormattableString.Invariant($"https://api.weather.gov/alerts/active?point={lat:F4},{lon:F4}")) : Task.FromResult<JsonNode>(null);
        var rss=Fetch("https://news.google.com/rss/search?q="+Uri.EscapeDataString(search)+"&hl=zh-CN&gl=US&ceid=US:zh-Hans");
        await Task.WhenAll(wx,quake,alert,rss);
        var value=new JsonObject { ["lat"]=lat,["lon"]=lon,["place"]=place, ["tz"]=(string)g["timezone"] ?? "", ["us"]=us };
        if (wx.Result?["current"] is JsonObject now) value["weather"]=new JsonObject {
            ["temp"]=now["temperature_2m"]?.DeepClone(), ["desc"]=Describe(now["weather_code"]) };
        if (wx.Result?["daily"] is JsonObject days && days["time"] is JsonArray dates) Daily(value,days,dates.Count);
        if (alert.Result?["features"] is JsonArray alerts)
        {
            var list=new JsonArray();
            foreach (var a in alerts.Take(4))
                if (a?["properties"] is JsonObject p && Truthy(p["event"]))
                    list.Add(new JsonObject { ["title"]=(string)p["event"], ["area"]=(string)p["areaDesc"] ?? "",
                        ["until"]=(string)p["ends"] ?? (string)p["expires"] ?? "" });
            value["alerts"]=list;
        }
        if (quake.Result?["features"] is JsonArray quakes)
        {
            var list=new JsonArray();
            foreach (var q in quakes.Take(5))
            {
                if (q?["properties"] is not JsonObject p || q["geometry"]?["coordinates"] is not JsonArray {Count:>=2} point ||
                    !IsFiniteNumber(point[0]) || !IsFiniteNumber(point[1])) continue;
                const double r=Math.PI/180;
                double a=Math.Pow(Math.Sin(((double)point[1]-lat)*r/2),2)+ Math.Cos(lat*r)*Math.Cos((double)point[1]*r)*Math.Pow(Math.Sin(((double)point[0]-lon)*r/2),2);
                list.Add(new JsonObject { ["mag"]=p["mag"]?.DeepClone(), ["place"]=(string)p["place"] ?? "",
                    ["time"]=p["time"]?.DeepClone(), ["url"]=p["url"]?.DeepClone(),
                    ["km"]=Math.Floor(12742*Math.Asin(Math.Sqrt(Math.Clamp(a,0,1)))+0.5) });
            }
            value["quakes"]=list;
        }
        if (!string.IsNullOrEmpty(rss.Result)){
            var news=News(rss.Result);
            value["news"]=news;
            bool Han(string title)=>System.Text.RegularExpressions.Regex.IsMatch(title,"[一-龥]");
            var foreign=news.OfType<JsonObject>().Where(x=>!Han((string)x["title"])&&((string)x["title"]).Count(char.IsLetter)>=3).ToArray();
            if(foreign.Length>0){
                var titles = foreign.Select(x => new string(((string)x["title"]).ReplaceLineEndings(" ").Take(160).ToArray())).ToArray();
                async Task<string> Translate(string title)
                {
                    var output = await Json("https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q=" + Uri.EscapeDataString(title));
                    return output is JsonArray a && a.FirstOrDefault() is JsonArray parts
                        ? string.Concat(parts.OfType<JsonArray>().Select(x => x.FirstOrDefault()?.ToString())).Trim() : "";
                }
                string translated = await Translate(string.Join("\n", titles));
                var lines = translated.Split('\n');
                if (translated.Length > 0 && lines.Length != titles.Length)
                {
                    lines = new string[titles.Length];
                    for (int i = 0; i < titles.Length; i++) lines[i] = await Translate(titles[i]);
                }
                for (int i = 0; i < foreign.Length && i < lines.Length; i++)
                    if (Han(lines[i])) foreign[i]["zh"] = lines[i];
            }
        }
        return value;
    }

    static string Describe(JsonNode code) => code?.ToString() switch
    {
        "0"=>"晴","1"=>"大致晴","2"=>"局部多云","3"=>"阴","45"=>"雾","48"=>"雾凇","51"=>"小毛毛雨","53"=>"毛毛雨",
        "55"=>"大毛毛雨","61"=>"小雨","63"=>"中雨","65"=>"大雨","66"=>"冻雨","67"=>"强冻雨","71"=>"小雪",
        "73"=>"中雪","75"=>"大雪","77"=>"雪粒","80"=>"阵雨","81"=>"强阵雨","82"=>"暴雨","85"=>"阵雪",
        "86"=>"强阵雪","95"=>"雷暴","96"=>"雷暴伴冰雹","99"=>"强雷暴伴冰雹",_=>""
    };
    static void Daily(JsonObject value,JsonObject daily,int count)
    {
        var days=new JsonArray();
        var warnings=new JsonArray();
        for (int i=0;i<Math.Min(count,3);i++)
        {
            JsonNode At(string key) => daily[key] is JsonArray a && a.Count>i ? a[i] : null;
            double N(string key) => IsNumber(At(key),out double n) ? n : double.NaN;
            string day=i==0?"今天":i==1?"明天":"后天";
            if (i<2) days.Add(new JsonObject { ["day"]=day,["max"]=At("temperature_2m_max")?.DeepClone(),
                ["min"]=At("temperature_2m_min")?.DeepClone(), ["desc"]=Describe(At("weather_code")) });
            var hit=new List<string>();
            if (N("weather_code")>=95) hit.Add("雷暴");
            if (N("precipitation_sum") is >=50 and var rain) hit.Add($"暴雨（{Math.Floor(rain+.5)} 毫米）");
            if (N("snowfall_sum") is >=10 and var snow) hit.Add($"大雪（{Math.Floor(snow+.5)} 厘米）");
            if (N("wind_gusts_10m_max") is >=75 and var wind) hit.Add($"大风（阵风 {Math.Floor(wind+.5)} 公里/小时）");
            if (N("temperature_2m_max") is >=38 and var high) hit.Add($"高温 {Math.Floor(high+.5)}°C");
            if (N("temperature_2m_min") is <=-15 and var low) hit.Add($"严寒 {Math.Floor(low+.5)}°C");
            if (hit.Count>0) warnings.Add(day+"："+string.Join("、",hit));
        }
        value["days"]=days;
        value["forecastWarn"]=warnings;
    }

    internal static JsonArray News(string raw)
    {
        var rows=new JsonArray();
        try
        {
            using var reader=XmlReader.Create(new StringReader(raw),new XmlReaderSettings {
                DtdProcessing=DtdProcessing.Prohibit,XmlResolver=null,MaxCharactersInDocument=3000000 });
            foreach (var item in XDocument.Load(reader).Descendants("item").Take(8))
            {
                string Tag(string tag)=>item.Element(tag)?.Value.Trim() ?? "";
                string title=Tag("title"),link=Tag("link");
                int suffix=title.LastIndexOf(" - ",StringComparison.Ordinal);
                if (suffix>=0 && !title[(suffix+3)..].Contains('-')) title=title[..suffix];
                if (title=="" || !Uri.TryCreate(link,UriKind.Absolute,out var url) || url.Scheme!="https") continue;
                DateTimeOffset.TryParse(Tag("pubDate").Replace(" GMT"," +00:00"),CultureInfo.InvariantCulture,DateTimeStyles.AssumeUniversal,out var date);
                rows.Add(new JsonObject { ["title"]=title,["link"]=link,["source"]=Tag("source"),["time"]=date==default ? 0L : date.ToUnixTimeMilliseconds() });
            }
        }
        catch (XmlException) { }
        return rows;
    }
}
