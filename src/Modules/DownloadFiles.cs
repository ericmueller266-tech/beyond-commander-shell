using System.Text.RegularExpressions;

namespace BeyondShell;

// All paths stay on the host. Resolving or committing a file needs no live UI or browser.
internal static class DownloadFiles
{
    [System.Runtime.InteropServices.DllImport("shell32.dll", ExactSpelling=true, PreserveSig=false)]
    static extern void SHGetKnownFolderPath(in Guid id, uint flags, nint token,
        [System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.LPWStr)] out string path);

    internal static string WindowsDownloads()
    {
        // FOLDERID_Downloads follows the user's Location setting, including redirected folders.
        SHGetKnownFolderPath(new Guid("374DE290-123F-4565-9164-39C4925E467B"), 0x4000, 0, out var folder);
        if (!Path.IsPathFullyQualified(folder)) throw new IOException("Downloads unavailable");
        return folder;
    }

    // The Chromium "allow" mode silently overwrites downloads from other windows.
    // Stage under a browser-generated GUID, then claim the final name without replacing anything.
    internal static string FinishDownload(string folder,string id,string name)
    {
        if(!Guid.TryParseExact(id,"D",out _)||!Path.IsPathFullyQualified(folder))throw new InvalidDataException();
        string path=Path.Combine(folder,id);
        if(string.IsNullOrWhiteSpace(name)||name!=Path.GetFileName(name)||name.IndexOfAny(Path.GetInvalidFileNameChars())>=0||
           name.EndsWith(' ')||name.EndsWith('.')||Regex.IsMatch(name,@"^(con|prn|aux|nul|com[1-9]|lpt[1-9])\s*(\.|$)",RegexOptions.IgnoreCase))
            throw new InvalidDataException();
        string stem=Path.GetFileNameWithoutExtension(name),ext=Path.GetExtension(name);
        for(int i=0;i<10000;i++){
            string dest=Path.Combine(folder,i==0?name:$"{stem} ({i}){ext}");
            try{File.Move(path,dest,false);return dest;}
            catch(IOException) when(File.Exists(dest)||Directory.Exists(dest)){}
        }
        throw new IOException();
    }

    internal static System.Diagnostics.ProcessStartInfo DownloadLocation(string path)
    {
        if(!Path.IsPathFullyQualified(path)||!File.Exists(path))throw new FileNotFoundException();
        return new System.Diagnostics.ProcessStartInfo(
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"explorer.exe"))
        {
            UseShellExecute=false,
            Arguments="/select,\""+Path.GetFullPath(path)+"\""
        };
    }
}
