using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

namespace Khaliduo.HR
{
    // Separate purpose from the retired, single-use pilot. No generic installer can
    // perform this fallback. Only the parent process has a station credential.
    internal sealed class AttendanceRecovery
    {
        private int verified = -1;
        private int failures;
        private DateTime retryAfter;
        private readonly bool authorized;

        private static string Hash(string value)
        {
            using (var sha = SHA256.Create())
                return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(value)))
                    .Replace("-", "").ToLowerInvariant();
        }

        internal static string Permit()
        {
            using (var file = Assembly.GetExecutingAssembly().GetManifestResourceStream("attendance.resume"))
            {
                if (file == null) return null;
                using (var reader = new StreamReader(file)) return reader.ReadToEnd();
            }
        }

        internal static string Proof(StationState state)
        {
            return Hash("resume-from-20261230:" + Hash("terminal-station:" + state.Token));
        }

        internal AttendanceRecovery(string proof, string tag, string permit)
        {
            authorized = StationStore.ValidTag(permit) && StationStore.ValidTag(proof) &&
                StationStore.ValidTag(tag) && Hash(proof + ":" + tag) == permit;
        }

        internal bool Enabled { get { return authorized; } }

        // One cheap counter per heartbeat. A reconnect creates a new counter.
        // The scan frontier only leaves the process atomically with its records.
        internal bool Check(object driver, DateTime clock, ref long through, List<Punch> batch)
        {
            if (!authorized || clock < Punch.First || clock < retryAfter) return false;
            try
            {
                int count = Count(driver);
                if (count >= 0 && count == verified) return true;
                if (count >= 0 && ReadChanges(driver, count, clock, through, batch))
                {
                    failures = 0;
                    verified = count;
                    if (count > 0) through = Math.Max(through, clock.Ticks);
                    return true;
                }
            }
            catch (COMException) { }
            catch (Microsoft.CSharp.RuntimeBinder.RuntimeBinderException) { }
            catch (ArgumentOutOfRangeException) { }
            // Never mark an incomplete read as healthy or advance over it.
            verified = -1;
            retryAfter = clock.AddMinutes(Math.Min(5, 1 << Math.Min(3, failures)));
            failures = Math.Min(failures + 1, 3);
            return false;
        }

        private static int Count(object driver)
        {
            dynamic sdk = driver;
            int count = 0;
            if (!sdk.GetDeviceStatus(1, 6, ref count) || count < 0 || count > 200000) return -1;
            return count;
        }

        private static bool ReadChanges(object driver, int expected, DateTime clock, long through, List<Punch> batch)
        {
            if (expected == 0) return true;
            dynamic sdk = driver;
            if (!sdk.ReadGeneralLogData(1)) return false;
            int seen = 0, method, kind, y, m, d, h, min, s, work = 0;
            string number;
            // Keep a six-hour overlap for delayed writes or small clock corrections.
            var start = new DateTime(Math.Max(Punch.First.Ticks, through - TimeSpan.FromHours(6).Ticks));
            var valid = new List<Punch>();
            while (sdk.SSR_GetGeneralLogData(1, out number, out method, out kind, out y, out m,
                out d, out h, out min, out s, ref work))
            {
                if (++seen > 200000) return false;
                if (y < start.Year || y == start.Year &&
                    (m < start.Month || m == start.Month && d < start.Day)) continue;
                var time = new DateTime(y,m,d,h,min,s);
                if (time < start || time > clock.AddMinutes(2)) continue;
                var item = Punch.Create((number ?? "").TrimEnd('\0').Trim(), time, kind);
                if (item == null || valid.Count >= 20000) return false;
                valid.Add(item);
            }
            // An arrival during enumeration increments the next counter. Do not
            // advance past a torn snapshot or silently drop a partial delivery.
            if (seen < expected) return false;
            batch.AddRange(valid);
            return true;
        }
    }
}
