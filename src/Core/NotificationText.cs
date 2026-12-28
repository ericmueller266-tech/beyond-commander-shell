using System.Globalization;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;

namespace BeyondShell;

// Layout and paint on the window thread. The original string remains available
// to accessibility and contact selection even when the system lacks emoji fonts.
internal sealed class NotificationText : IDisposable
{
    internal readonly record struct Glyph(int Offset, int Length);
    // The offsets address PNGs inside one exact version of the bridge font.
    // Never decode an unverified replacement or keep the archive open across upgrades.
    internal static class Icons
    {
        internal static readonly Dictionary<string,Glyph> Index = new(StringComparer.Ordinal);
        static readonly byte[] digest;
        static readonly int size;
        internal static readonly Task<byte[]> Font;
        static Icons()
        {
            using var stream = typeof(NotificationText).Assembly.GetManifestResourceStream("Beyond.Pictographs");
            using var index = new BinaryReader(stream);
            digest = index.ReadBytes(32);
            size = index.ReadInt32();
            int count = index.ReadUInt16();
            for (int i=0; i<count; i++)
                Index.Add(index.ReadString(), new(index.ReadInt32(), index.ReadUInt16()));
            Font = Task.Run(() => ReadFont(Path.Combine(AppContext.BaseDirectory,"Signal-web","signalwebapp-main.zip")));
        }
        internal static byte[] ReadFont(string path)
        {
            try {
                using var file = new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read | FileShare.Delete);
                using var zip = new ZipArchive(file, ZipArchiveMode.Read);
                var entry = zip.GetEntry("signalwebapp-main/public/fonts/NotoColorEmoji.ttf");
                if (entry?.Length != size) return null;
                using var source = entry.Open();
                var bytes = new byte[size];
                source.ReadExactly(bytes);
                return SHA256.HashData(bytes).AsSpan().SequenceEqual(digest) ? bytes : null;
            } catch (Exception e) when (e is IOException or InvalidDataException or UnauthorizedAccessException) {
                return null;
            }
        }
    }
    readonly List<(int index, Glyph entry)> cells = new();
    readonly Dictionary<Glyph, Bitmap> images = new();
    internal readonly string Original, Layout;

    internal NotificationText(string text)
    {
        Original = Layout = text;
        if (string.IsNullOrEmpty(text)) return;
        var elements = StringInfo.GetTextElementEnumerator(text);
        StringBuilder result = null;
        int start = 0;
        while (elements.MoveNext())
        {
            int i = elements.ElementIndex;
            if (!Rune.TryGetRuneAt(text,i,out var rune)) continue;
            bool variant = i+1 < text.Length && (text[i+1] is '\uFE0F' or '\u20E3');
            if (!variant && rune.Value is not (>= 0x1F000 and <= 0x1FAFF or >= 0x2300 and <= 0x2BFF)) continue;
            // Only the resource key ignores VS16. Source indices always count it.
            string glyph = elements.GetTextElement();
            string key = glyph.Replace("\uFE0F","");
            if (!Icons.Index.TryGetValue(key,out var entry)) continue;
            result ??= new StringBuilder(text.Length);
            result.Append(text,start,i-start);
            cells.Add((result.Length,entry));
            // Spaces collapse at the end of a line. Reserve a full-width letter
            // for wrapping, then exclude its rectangle when painting the text.
            result.Append('\u3007');
            start = i+glyph.Length;
        }
        if (result != null) Layout = result.Append(text,start,text.Length-start).ToString();
    }

    Bitmap Icon(Glyph entry, byte[] bytes)
    {
        // Countdown ticks repaint the same card. Decode only visible glyphs once
        // and keep them no longer than the preview that uses them.
        if (images.TryGetValue(entry,out var image)) return image;
        using var stream = new MemoryStream(bytes,entry.Offset,entry.Length,false);
        using var source = Image.FromStream(stream);
        return images[entry] = new Bitmap(source);
    }

    internal bool Loading => cells.Count != 0 && !Icons.Font.IsCompleted;
    internal void Draw(Graphics g, Font font, Brush ink, Rectangle box, StringFormat format)
    {
        if (cells.Count == 0 || !Icons.Font.IsCompletedSuccessfully || Icons.Font.Result is not byte[] bytes) {
            g.DrawString(Original,font,ink,box,format);
            return;
        }
        using var layout = new StringFormat(format);
        var state = g.Save();
        try {
            g.SetClip(box,System.Drawing.Drawing2D.CombineMode.Intersect);
            // GDI+ accepts no more than 32 measurable ranges per call.
            for (int i=0; i<cells.Count; i+=32)
            {
                var ranges = new CharacterRange[Math.Min(32,cells.Count-i)];
                for (int j=0; j<ranges.Length; j++) ranges[j]=new CharacterRange(cells[i+j].index,1);
                layout.SetMeasurableCharacterRanges(ranges);
                var regions = g.MeasureCharacterRanges(Layout,font,box,layout);
                try {
                    for (int j=0; j<regions.Length; j++)
                    {
                        var r = regions[j].GetBounds(g);
                        if (r.Width<=0 || r.Height<=0) continue;
                        // The bitmap strike includes side bearings. Preserve its aspect ratio.
                        var icon = Icon(cells[i+j].entry,bytes);
                        float w = Math.Min(r.Width*1.1f,r.Height*icon.Width/icon.Height);
                        float h = w*icon.Height/icon.Width;
                        g.DrawImage(icon,r.X+(r.Width-w)/2,r.Y+(r.Height-h)/2,w,h);
                        g.ExcludeClip(regions[j]);
                    }
                } finally { foreach (var region in regions) region.Dispose(); }
            }
            g.DrawString(Layout,font,ink,box,layout);
        } finally { g.Restore(state); }
    }

    public void Dispose()
    {
        foreach (var image in images.Values) image.Dispose();
        images.Clear();
    }
}
