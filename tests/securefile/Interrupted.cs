using System.Reflection;

namespace BeyondShell;

internal static class Interrupted
{
    public static void Check(string directory, Action<bool,string> check)
    {
        var commit = typeof(DurableFile).GetMethod("Commit", BindingFlags.Static | BindingFlags.NonPublic);
        byte[] first = [1,2,3,4], backup = [5,6,7,8], next = [9,10,11];
        foreach (string mode in new[] {"sharing", "readonly", "cancel", "disk-full", "interrupt"})
        {
            string path = Path.Combine(directory, mode + ".json");
            File.WriteAllBytes(path, first);
            File.WriteAllBytes(path + ".bak", backup);
            bool refused = false;
            try
            {
                if (mode == "readonly") File.SetAttributes(path, FileAttributes.ReadOnly);
                using var held = mode == "sharing" ? File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read) : null;
                if (mode == "sharing" || mode == "readonly") DurableFile.Write(path, next, keepBak:true);
                else
                {
                    var pending = new DurableFile.PendingWrites();
                    // Interrupt after partial output but before publication. Keep the
                    // runner filesystem healthy while exercising real staging and cleanup.
                    Action<FileStream> stage = output => {
                        output.Write(next.AsSpan(0, 1));
                        if (mode == "cancel") pending.Cancel();
                        else if (mode == "disk-full") throw new IOException("fixture", unchecked((int)0x80070070));
                        else throw new OperationCanceledException();
                    };
                    commit.Invoke(null, [path,stage,true,pending]);
                    refused = mode == "cancel";
                }
            }
            catch (Exception e) when (mode is "sharing" or "readonly" && (e is IOException or UnauthorizedAccessException)) { refused = true; }
            catch (TargetInvocationException e) when (
                mode == "disk-full" && e.InnerException?.HResult == unchecked((int)0x80070070) ||
                mode == "interrupt" && e.InnerException is OperationCanceledException) { refused = true; }
            finally { if (mode == "readonly") File.SetAttributes(path, FileAttributes.Normal); }
            check(refused && File.ReadAllBytes(path).SequenceEqual(first), mode + " preserves primary");
            check(File.Exists(path + ".bak") && File.ReadAllBytes(path + ".bak").SequenceEqual(backup), mode + " preserves prior backup");
            check(!Directory.EnumerateFiles(directory, ".beyond-*.tmp").Any(), mode + " releases staging files");
            DurableFile.Write(path, next, keepBak:true);
            check(File.ReadAllBytes(path).SequenceEqual(next) && File.ReadAllBytes(path + ".bak").SequenceEqual(first), mode + " retries safely");
        }
    }
}
