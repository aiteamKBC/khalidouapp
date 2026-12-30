using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;

namespace Khaliduo.HR
{
    // A generic build has no permit. A scoped build embeds a non-credential
    // fingerprint bound to one enrollment, device tag, purpose and local day.
    internal static class AttendanceRecovery
    {
        private static string Hash(string value)
        {
            using (var sha = SHA256.Create())
                return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(value)))
                    .Replace("-", "").ToLowerInvariant();
        }

        internal static string Permit()
        {
            using (var file = Assembly.GetExecutingAssembly().GetManifestResourceStream("attendance.once"))
            {
                if (file == null) return null;
                using (var reader = new StreamReader(file)) return reader.ReadToEnd();
            }
        }

        internal static string Proof(StationState state)
        {
            return Hash("history-once-20261230:" + Hash("terminal-station:" + state.Token));
        }

        internal static bool Allowed(string proof, string tag, DateTime now, string permit)
        {
            return now.Date == Punch.First && StationStore.ValidTag(permit) &&
                StationStore.ValidTag(proof) && StationStore.ValidTag(tag) &&
                Hash(proof + ":" + tag) == permit;
        }

        internal static bool Claim(string path)
        {
            try
            {
                using (File.Open(path,FileMode.CreateNew,FileAccess.Write,FileShare.None)) { }
                return true;
            }
            catch (IOException) { return false; }
            catch (UnauthorizedAccessException) { return false; }
        }

        // Read-only SDK buffer. Older rows never enter a collection, IPC,
        // diagnostic, checkpoint or upload. No deletion or shared new-log marker.
        internal static bool ReadToday(object driver, DateTime clock, List<Punch> output)
        {
            if (clock.Date != Punch.First) return false;
            dynamic sdk = driver;
            int count = 0;
            if (!sdk.GetDeviceStatus(1, 6, ref count) || count < 1 || count > 200000) return false;
            if (!sdk.ReadGeneralLogData(1)) return false;
            var valid = new List<Punch>();
            int seen=0, method, kind, y, m, d, h, min, sec, work=0;
            string number;
            while (sdk.SSR_GetGeneralLogData(1, out number, out method, out kind, out y, out m,
                out d, out h, out min, out sec, ref work))
            {
                if (++seen > 200000) return false;
                if (y!=clock.Year || m!=clock.Month || d!=clock.Day) continue;
                if (h < 0 || h > 23 || min < 0 || min > 59 || sec < 0 || sec > 59) continue;
                var time = new DateTime(y,m,d,h,min,sec);
                if (time > clock.AddMinutes(2)) continue;
                var item = Punch.Create((number ?? "").TrimEnd('\0').Trim(), time, kind);
                if (item == null) continue;
                if (valid.Count >= 4000) return false;
                valid.Add(item);
            }
            if (seen < count) return false;
            output.AddRange(valid);
            return true;
        }
    }
}
