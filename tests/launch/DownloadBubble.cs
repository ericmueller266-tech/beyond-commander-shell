using System.Text.Json.Nodes;

namespace BeyondShell;

internal static partial class Core
{
    internal static void CheckDownloadBubble()
    {
        var root=Directory.CreateTempSubdirectory("download-bubble-");
        var previous=config;
        try {
            config=new();
            string profile=Path.Combine(root.FullName,"Default");
            Directory.CreateDirectory(profile);
            string prefs=Path.Combine(profile,"Preferences");
            const string existing="""{"download_bubble":{"partial_view_enabled":true,"other":7},"download":{"prompt_for_download":true},"safebrowsing":{"enabled":true}}""";
            File.WriteAllText(prefs,existing);
            if(!writeChromeScheme(root.FullName))throw new Exception("managed preferences failed");
            var updated=JsonNode.Parse(File.ReadAllText(prefs));
            if(!J.IsFalse(J.At(updated,"download_bubble","partial_view_enabled")))
                throw new Exception("native download bubble exposes the staging name");
            if(J.N0(updated["download_bubble"],"other")!=7 || !J.IsTrue(J.At(updated,"download","prompt_for_download")) ||
               !J.IsTrue(J.At(updated,"safebrowsing","enabled")))
                throw new Exception("download prompt or safety preferences changed");
            using(var read=new FileStream(prefs,FileMode.Open,FileAccess.Read,FileShare.Read)){
                if(!writeChromeScheme(root.FullName))throw new Exception("unchanged preferences rewritten");
            }
            File.Delete(prefs);
            if(!writeChromeScheme(root.FullName) || !J.IsFalse(J.At(JsonNode.Parse(File.ReadAllText(prefs)),"download_bubble","partial_view_enabled")))
                throw new Exception("fresh profile allows native auto-open");
            Console.WriteLine("PASS managed downloads suppress only the automatic bubble");
        } finally {config=previous;root.Delete(true);}
    }
}
