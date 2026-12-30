using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using ZXing;

namespace Khaliduo.HR
{
    internal static class PhotoReader
    {
        // The MB20 "Scan to connect" is a tiny flat JSON object. Never interpret
        // the service URL, and reject additional/duplicate fields and escapes.
        private static readonly Regex Field = new Regex(
            @"\G\s*""(ip|port|password)""\s*:\s*""([0-9.]{0,15})""\s*", RegexOptions.CultureInvariant);

        internal static Terminal Parse(string payload)
        {
            if (payload == null || payload.Length > 256) return null;
            var text = payload.Trim();
            if (text.Length < 2 || text[0] != '{' || text[text.Length - 1] != '}') return null;
            var fields = new Dictionary<string, string>();
            int start = 1;
            for (int i = 0; i < 3; ++i)
            {
                if (i > 0 && (start >= text.Length || text[start++] != ',')) return null;
                var field = Field.Match(text, start);
                if (!field.Success || fields.ContainsKey(field.Groups[1].Value)) return null;
                fields.Add(field.Groups[1].Value, field.Groups[2].Value);
                start += field.Length;
            }
            if (start != text.Length - 1) return null;
            try { return Terminal.Parse(fields["ip"], fields["port"], fields["password"]); }
            catch (CheckFailure) { return null; }
        }

        internal static Terminal FromFile(string path)
        {
            if (new Uri(Path.GetFullPath(path)).IsUnc) throw new CheckFailure(Failure.Photo);
            using (var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                if (file.Length < 20 || file.Length > 16 * 1024 * 1024)
                    throw new CheckFailure(Failure.Photo);
                using (var original = Image.FromStream(file, false, false))
                {
                    if ((!original.RawFormat.Equals(ImageFormat.Jpeg) && !original.RawFormat.Equals(ImageFormat.Png))
                        || original.Width > 8192 || original.Height > 8192 ||
                        original.Width * (long)original.Height > 25000000)
                        throw new CheckFailure(Failure.Photo);
                    double ratio = Math.Min(1, 2400.0 / Math.Max(original.Width, original.Height));
                    using (var image = new Bitmap(original, Math.Max(1, (int)(original.Width * ratio)),
                                                  Math.Max(1, (int)(original.Height * ratio))))
                    {
                        var reader = new BarcodeReader { AutoRotate = true };
                        reader.Options.TryHarder = true;
                        reader.Options.PossibleFormats = new List<BarcodeFormat> { BarcodeFormat.QR_CODE };
                        var valid = (reader.DecodeMultiple(image) ?? new Result[0])
                            .Select(result => Parse(result.Text)).Where(x => x != null).ToList();
                        if (valid.Count != 1) throw new CheckFailure(Failure.Photo);
                        return valid[0];
                    }
                }
            }
        }
    }
}
