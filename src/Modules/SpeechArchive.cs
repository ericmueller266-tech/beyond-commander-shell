using System.IO.Compression;
using System.Security.Cryptography;

namespace BeyondShell;

// This child runs in the voice installer's existing, private staging directory.
// Only the two pinned archives are accepted. Do not accept a caller-supplied destination.
internal static class SpeechArchive
{
    internal static int Extract(string stage, string component)
    {
        string digest = component switch
        {
            "whisper" => "6ba69e3482d7826214f90a6a9c84ca07782aec1e1d0c6a7c30c994fd5d816ccb",
            "ffmpeg" => "60f467265b1e312373dbcd92200c2618a74850f98d3d078e94296bb3fa2047ba",
            _ => null
        };
        var dir = new DirectoryInfo(stage);
        if (digest == null || !dir.Name.StartsWith("install-", StringComparison.Ordinal) ||
            !Guid.TryParseExact(dir.Name[8..],"D",out _)) return 2;
        try
        {
            string target = Path.Combine(stage,"runtime",component);
            if (Directory.Exists(target) || File.Exists(target)) return 3;
            foreach (string folder in new[] {stage,Path.Combine(stage,"downloads"),Path.Combine(stage,"runtime")})
                if (File.GetAttributes(folder).HasFlag(FileAttributes.ReparsePoint)) return 3;
            using var source = File.OpenRead(Path.Combine(stage,"downloads",component+".zip"));
            if (!Convert.ToHexString(SHA256.HashData(source)).Equals(digest,StringComparison.OrdinalIgnoreCase))
                return 4;
            source.Position = 0;
            using var archive = new ZipArchive(source, ZipArchiveMode.Read);
            archive.ExtractToDirectory(target, overwriteFiles:false);
            return 0;
        }
        catch (Exception) { return 5; }
    }
}
