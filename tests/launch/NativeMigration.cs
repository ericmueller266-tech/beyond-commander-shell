using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;

namespace BeyondShell;

internal static partial class DesktopShortcut
{
    static (string target,string args,string icon) ReadShortcut(string path)
    {
        var link = (IShellLinkW)new ShellLink();
        try
        {
            ((IPersistFile)link).Load(path, 0);
            var buf = new StringBuilder(32768);
            link.GetPath(buf,buf.Capacity,IntPtr.Zero,0);
            string target = buf.ToString();
            buf.Clear();
            link.GetArguments(buf,buf.Capacity);
            string args = buf.ToString();
            buf.Clear();
            link.GetIconLocation(buf,buf.Capacity,out int index);
            return (target,args,buf.ToString());
        }
        finally { Marshal.FinalReleaseComObject(link); }
    }

    internal static void CheckMigration()
    {
        var root = Directory.CreateTempSubdirectory("链接 兼容-");
        try
        {
            string dir = root.FullName;
            string exe = Environment.ProcessPath;
            string other = Path.Combine(Environment.SystemDirectory,"notepad.exe");
            string conflict = Create(dir,"测试",other,dir);
            byte[] untouched = File.ReadAllBytes(conflict);
            UpdateLinks(dir,exe,null,exe,true);
            string account = Create(dir,"account",exe,dir,"Account2");
            UpdateLinks(dir,exe.Replace('\\','/'),"测试"+Suffix[..^4],null,false);
            string renamed = Path.Combine(dir,"测试"+Suffix[..^4]+" (2).lnk");
            if (ReadShortcut(renamed).target != exe || !untouched.SequenceEqual(File.ReadAllBytes(conflict)))
                throw new Exception("shortcut rename collision");
            using var picture = new Bitmap(96,48);
            using (var g = Graphics.FromImage(picture)) g.Clear(Color.Coral);
            using var png = new MemoryStream();
            picture.Save(png,System.Drawing.Imaging.ImageFormat.Png);
            string custom = SaveIcon(dir,png.ToArray(),false);
            using (var icon = new System.Drawing.Icon(custom,32,32))
                if (icon.Width!=32) throw new Exception("ico dimensions");
            var bytes = File.ReadAllBytes(custom);
            if (BitConverter.ToUInt16(bytes,4)!=7 || !bytes.SequenceEqual(File.ReadAllBytes(SaveIcon(dir,bytes,true))))
                throw new Exception("ico roundtrip");
            UpdateLinks(dir,exe,null,custom,true);
            if(ReadShortcut(renamed).icon != custom || ReadShortcut(account).args!="--signal-desktop=Account2")
                throw new Exception("shortcut icon or account changed");
            UpdateLinks(dir,exe,null,exe,true);
            if(ReadShortcut(renamed).icon != exe) throw new Exception("icon reset");
            var start = Core.PanelStartInfo(dir);
            if (!start.CreateNoWindow || start.UseShellExecute || !start.ArgumentList.Contains("-STA") ||
                start.ArgumentList.Last()!=Path.Combine(dir,"SignalPanel.ps1")) throw new Exception("panel launch");
            var staging = Path.Combine(dir,"install-"+Guid.NewGuid());
            Directory.CreateDirectory(Path.Combine(staging,"runtime"));
            Directory.CreateDirectory(Path.Combine(staging,"downloads"));
            File.WriteAllText(Path.Combine(staging,"downloads","whisper.zip"),"bad");
            if(SpeechArchive.Extract(staging,"whisper")!=4 || SpeechArchive.Extract(staging,"../other")!=2)
                throw new Exception("speech archive validation");
            Console.WriteLine("PASS native icon, reset, name collision, Signal arguments, panel path and speech integrity");
        }
        finally { root.Delete(true); }
    }
}
