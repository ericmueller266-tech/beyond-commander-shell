using System.Globalization;
using System.IO.Compression;
using System.Text;

namespace BeyondShell;

// Layout and paint on the window thread. The original string remains available
// to accessibility and contact selection even when the system lacks emoji fonts.
internal sealed class NotificationText : IDisposable
{
    static readonly Lazy<ZipArchive> icons = new(() => {
        var stream = typeof(NotificationText).Assembly.GetManifestResourceStream("Beyond.Pictographs");
        return stream == null ? null : new ZipArchive(stream, ZipArchiveMode.Read);
    });
    readonly List<(int index, ZipArchiveEntry entry)> cells = new();
    readonly Dictionary<ZipArchiveEntry, Bitmap> images = new();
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
            var entry = icons.Value?.GetEntry(Convert.ToHexString(Encoding.UTF8.GetBytes(key)) + ".png");
            if (entry == null) continue;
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

    Bitmap Icon(ZipArchiveEntry entry)
    {
        // Countdown ticks repaint the same card. Decode only visible glyphs once
        // and keep them no longer than the preview that uses them.
        if (images.TryGetValue(entry,out var image)) return image;
        using var stream = entry.Open();
        using var source = Image.FromStream(stream);
        return images[entry] = new Bitmap(source);
    }

    internal void Draw(Graphics g, Font font, Brush ink, Rectangle box, StringFormat format)
    {
        if (cells.Count == 0) { g.DrawString(Layout,font,ink,box,format); return; }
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
                        // The source includes transparent padding around the ink.
                        float size = Math.Min(r.Width,r.Height)*1.65f;
                        g.DrawImage(Icon(cells[i+j].entry),r.X+(r.Width-size)/2,r.Y+(r.Height-size)/2,size,size);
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
