using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace BeyondShell;

internal static partial class DesktopShortcut
{
    [DllImport("shell32.dll", CharSet=CharSet.Unicode)]
    static extern void SHChangeNotify(int change, uint flags, string path, IntPtr unused);

    internal static string SaveIcon(string dir, byte[] bytes, bool ico)
    {
        string path = Path.Combine(dir, "icon-" + Convert.ToHexString(SHA256.HashData(bytes)) + ".ico");
        using var input = new MemoryStream(bytes, false);
        if (ico)
        {
            using var check = new System.Drawing.Icon(input);
            DurableFile.Write(path, bytes);
            return path;
        }
        using var image = Image.FromStream(input, false, true);
        int[] sizes = [16, 24, 32, 48, 64, 128, 256];
        using var output = new MemoryStream();
        using var writer = new BinaryWriter(output);
        writer.Write((ushort)0);
        writer.Write((ushort)1);
        writer.Write((ushort)sizes.Length);
        int offset = 6 + sizes.Length * 16;
        foreach (int size in sizes)
        {
            using var bitmap = new Bitmap(size, size);
            using (var g = Graphics.FromImage(bitmap))
            {
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                double scale = size / (double)Math.Max(image.Width, image.Height);
                int w = Math.Max(1, Convert.ToInt32(image.Width * scale));
                int h = Math.Max(1, Convert.ToInt32(image.Height * scale));
                g.DrawImage(image, Convert.ToInt32((size-w)/2d), Convert.ToInt32((size-h)/2d), w, h);
            }
            using var png = new MemoryStream();
            bitmap.Save(png, ImageFormat.Png);
            writer.Write((byte)(size % 256));
            writer.Write((byte)(size % 256));
            writer.Write((ushort)0);
            writer.Write((ushort)1);
            writer.Write((ushort)32);
            writer.Write((int)png.Length);
            writer.Write(offset);
            long next = output.Position;
            output.Position = offset;
            png.WriteTo(output);
            offset = (int)output.Position;
            output.Position = next;
        }
        DurableFile.Write(path, output.ToArray());
        return path;
    }

    static string Available(string folder, string stem, string current, int first)
    {
        string file = Path.Combine(folder, stem + ".lnk");
        for (int n=first; !string.Equals(file,current,StringComparison.OrdinalIgnoreCase) &&
            (File.Exists(file) || Directory.Exists(file)); n++)
            file = Path.Combine(folder, $"{stem} ({n}).lnk");
        return file;
    }

    internal static void UpdateLinks(string folder, string exe, string name, string icon, bool create)
    {
        exe = Path.GetFullPath(exe);
        bool found = false;
        foreach (string path in Directory.GetFiles(folder, "*.lnk"))
        {
            var link = (IShellLinkW)new ShellLink();
            string dest = path;
            try
            {
                var file = (IPersistFile)link;
                try { file.Load(path, 0); }
                catch (COMException) { continue; } // 非标准链接可能属于其他软件。
                var buf = new StringBuilder(32768);
                link.GetPath(buf, buf.Capacity, IntPtr.Zero, 0);
                string existingTarget = buf.ToString();
                if (!Path.IsPathFullyQualified(existingTarget) ||
                    !string.Equals(Path.GetFullPath(existingTarget), exe, StringComparison.OrdinalIgnoreCase)) continue;
                if (name != null)
                {
                    buf.Clear();
                    link.GetArguments(buf, buf.Capacity);
                    if (buf.Length != 0) continue;
                    string stem = string.Concat(name.Select(c => Path.GetInvalidFileNameChars().Contains(c) ? '_' : c)).TrimEnd(' ','.');
                    if (stem.Length == 0) stem = "出海指挥舱";
                    if (Regex.IsMatch(stem, @"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)",RegexOptions.IgnoreCase)) stem = "_" + stem;
                    dest = Available(folder, stem, path, 2);
                    link.SetDescription(name);
                }
                else link.SetIconLocation(icon, 0);
                file.Save(path,true);
                found = true;
            }
            finally { Marshal.FinalReleaseComObject(link); }
            try { if (!string.Equals(path, dest, StringComparison.OrdinalIgnoreCase)) File.Move(path, dest); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException)
            { Log.Write("shortcut rename failed", e.Message); continue; }
            SHChangeNotify(0x2000, 5, dest, IntPtr.Zero);
        }
        if (found || !create || name != null) return;
        string target = Available(folder, Path.GetFileNameWithoutExtension(exe), null, 1);
        var fresh = (IShellLinkW)new ShellLink();
        string temp = Path.Combine(folder, Guid.NewGuid().ToString("N") + ".lnk");
        try
        {
            fresh.SetPath(exe);
            fresh.SetWorkingDirectory(Path.GetDirectoryName(exe));
            fresh.SetIconLocation(icon, 0);
            ((IPersistFile)fresh).Save(temp, true);
            File.Move(temp, target);
            SHChangeNotify(0x2000, 5, target, IntPtr.Zero);
        }
        finally
        {
            Marshal.FinalReleaseComObject(fresh);
            try { if (File.Exists(temp)) File.Delete(temp); } catch { }
        }
    }

    // Shell COM operations stay off the message loop, in a single STA per operation.
    internal static Task ApplyAppearance(string exe, string dir, string name, byte[] bytes = null, bool ico = false)
    {
        var done = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var worker = new Thread(() =>
        {
            try
            {
                if (!File.Exists(exe)) throw new IOException("找不到指挥舱主程序。");
                string icon = bytes == null ? exe : SaveIcon(dir, bytes, ico);
                var desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                var pins = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                    @"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar");
                UpdateLinks(desktop, exe, name, icon, true);
                if (Directory.Exists(pins)) UpdateLinks(pins, exe, name, icon, false);
                if (name != null) DurableFile.WriteText(Path.Combine(dir,"shortcut-name.txt"), name);
                else DurableFile.WriteText(Path.Combine(dir,"window-icon.txt"), bytes == null ? "default" : Path.GetFileName(icon));
                done.SetResult();
            }
            catch (Exception e) { done.SetException(e); }
        }) { IsBackground = true };
        worker.SetApartmentState(ApartmentState.STA);
        worker.Start();
        return done.Task;
    }
}
