using System.Reflection;
using System.Security.Cryptography;

namespace BeyondShell;

internal static class TrustedUi
{
    internal static bool IsPage(string url,string name) =>
        Uri.TryCreate(url,UriKind.Absolute,out var page) && page.Scheme=="https" &&
        page.Host=="beyond.ui" && page.IsDefaultPort && page.UserInfo.Length==0 &&
        page.AbsolutePath=="/"+name;

    internal static void Verify(string directory,Assembly build)
    {
        const string prefix="Beyond.Ui/";
        var files=build.GetCustomAttributes<AssemblyMetadataAttribute>()
            .Where(a=>a.Key.StartsWith(prefix,StringComparison.Ordinal))
            .ToDictionary(a=>a.Key[prefix.Length..],a=>a.Value,StringComparer.Ordinal);
        if(!files.ContainsKey("index.html")||!files.ContainsKey("app.js")||!files.ContainsKey("menu.html"))
            throw new InvalidDataException("当前程序缺少正式界面校验清单。");
        foreach(var (name,hash) in files){
            using var input=File.OpenRead(Path.Combine(directory,name));
            if(!StringComparer.OrdinalIgnoreCase.Equals(Convert.ToHexString(SHA256.HashData(input)),hash))
                throw new InvalidDataException("界面文件与安装版本不符："+name);
        }
    }
}
