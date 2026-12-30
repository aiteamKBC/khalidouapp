using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using Forms = System.Windows.Forms;

namespace Khaliduo.HR
{
    internal sealed class Reading
    {
        public string Mode { get; set; }
        public long Clock { get; set; }
        public long Through { get; set; }
        public Punch[] Events { get; set; }
        public Registration[] People { get; set; }
        public bool Failed { get; set; }
    }

    // Isolated x86 STA. Only this process owns the COM connection while paired.
    internal sealed class StationDriver
    {
        private static readonly Guid Events = new Guid("cf83b580-5d32-4c65-b44e-bedc750cdfa8");
        private const int AttendanceEvent = 17;
        private const int AttendanceMask = 1;
        private delegate void OnAttendance(string user, int invalid, int kind, int method,
            int year, int month, int day, int hour, int minute, int second, int workCode);
        private readonly object driver;
        private readonly string tag;
        private readonly Forms.Timer timer = new Forms.Timer { Interval = 60000 };
        private readonly List<Punch> pending = new List<Punch>();
        private OnAttendance handler;
        private bool live, unsupported, checking;
        private long through;
        private int count;
        private DateTime nextDirectory;
        private string mode = "directory";

        private StationDriver(object driver, string tag)
        {
            this.driver = driver; this.tag = tag;
        }

        internal static string Tag(object driver)
        {
            dynamic sdk = driver;
            string serial;
            if (!sdk.GetSerialNumber(1, out serial) || string.IsNullOrWhiteSpace(serial))
                throw new InvalidDataException();
            serial = serial.TrimEnd('\0').Trim().ToUpperInvariant();
            if (serial.Length < 4 || serial.Length > 64) throw new InvalidDataException();
            using (var sha = SHA256.Create())
                return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes("MB20|" + serial)))
                    .Replace("-", "").ToLowerInvariant();
        }

        private static DateTime CairoNow()
        {
            return TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTime.UtcNow, "Egypt Standard Time");
        }

        internal static int Run(object driver, string operation, DateTime clock)
        {
            var tag = Tag(driver);
            if (operation == "--identify") { Console.WriteLine(tag); return 0; }
            if (operation != "--station" || !String.Equals(Console.ReadLine(), tag, StringComparison.Ordinal)) return 9;
            var service = new StationDriver(driver, tag);
            service.through = long.Parse(Console.ReadLine(), CultureInfo.InvariantCulture);
            service.count = int.Parse(Console.ReadLine(), CultureInfo.InvariantCulture);
            long validUntil = long.Parse(Console.ReadLine(), CultureInfo.InvariantCulture);
            service.nextDirectory = new DateTime(validUntil, DateTimeKind.Utc);
            // Do not leave an orphaned SDK session after a crash or Windows logoff.
            int parentGone = 0;
            var parent = new Thread(new ThreadStart(() => {
                try { Console.ReadLine(); } catch (IOException) { }
                Interlocked.Exchange(ref parentGone, 1);
            })) { IsBackground = true };
            parent.Start();
            using (var shutdown = new Forms.Timer { Interval = 250 })
            {
                shutdown.Tick += (s, e) => { if (Volatile.Read(ref parentGone) != 0) Forms.Application.ExitThread(); };
                service.Listen();
                try
                {
                    service.Tick(clock);
                    service.timer.Tick += (s, e) => service.Heartbeat();
                    service.timer.Start();
                    shutdown.Start();
                    Forms.Application.Run();
                    return 8;
                }
                finally
                {
                    service.timer.Dispose();
                    if (service.handler != null)
                        try { ComEventsHelper.Remove(driver, Events, AttendanceEvent, service.handler); } catch (Exception) { }
                }
            }
        }

        private void Listen()
        {
            try
            {
                dynamic sdk = driver;
                handler = Received;
                ComEventsHelper.Combine(driver, Events, AttendanceEvent, handler);
                live = sdk.RegEvent(1, AttendanceMask);
            }
            catch (Exception) { live = false; }
        }

        private void Received(string user, int invalid, int kind, int method,
            int year, int month, int day, int hour, int minute, int second, int workCode)
        {
            if (invalid != 0) return;
            try
            {
                var time = new DateTime(year, month, day, hour, minute, second);
                if (time > CairoNow().AddMinutes(5) || mode == "clock") return;
                var item = Punch.Create((user ?? "").Trim(), time, kind);
                if (item == null) return;
                // COM may re-enter while a range read is running.
                lock (pending)
                {
                    if (checking) pending.Add(item);
                    else Send(new Reading { Events = new[] { item } });
                }
            }
            catch (ArgumentOutOfRangeException) { }
            catch (IOException) { Environment.Exit(8); }
        }

        private void Heartbeat()
        {
            timer.Stop();
            try
            {
                dynamic sdk = driver;
                int y=0,m=0,d=0,h=0,min=0,s=0;
                if (!sdk.GetDeviceTime(1, ref y, ref m, ref d, ref h, ref min, ref s) ||
                    Tag(driver) != tag) throw new IOException();
                Tick(new DateTime(y,m,d,h,min,s));
                timer.Start();
            }
            catch (Exception) { Forms.Application.ExitThread(); }
        }

        private static void Send(Reading reading)
        {
            string json = new JavaScriptSerializer().Serialize(reading);
            Console.WriteLine(Convert.ToBase64String(Encoding.UTF8.GetBytes(json)));
            Console.Out.Flush();
        }

        private void Tick(DateTime clock)
        {
            lock (pending) checking = true;
            dynamic sdk = driver;
            int registered = 0;
            if (count == 0 || DateTime.UtcNow >= nextDirectory ||
                (sdk.GetDeviceStatus(1, 2, ref registered) && registered != count))
            {
                var list = RosterReader.Read(driver);
                if (Tag(driver) != tag) throw new IOException();
                count = list.Length;
                nextDirectory = DateTime.UtcNow.AddHours(6);
                Send(new Reading { Clock = clock.Ticks, People = list, Mode = "directory" });
            }
            var now = CairoNow();
            var batch = new List<Punch>();
            if (Math.Abs((clock - now).TotalMinutes) > 5) mode = "clock";
            else
            {
                DateTime since = through < Punch.First.Ticks ? Punch.First :
                    new DateTime(Math.Max(Punch.First.Ticks, through - TimeSpan.FromMinutes(2).Ticks));
                DateTime end = clock > since.AddDays(1) ? since.AddDays(1) : clock;
                bool read = false;
                if (!unsupported && end > since)
                {
                    try { read = ReadRange(driver, since, end, batch); }
                    catch (Microsoft.CSharp.RuntimeBinder.RuntimeBinderException) { unsupported = true; }
                    catch (COMException e)
                    {
                        if (e.ErrorCode == unchecked((int)0x80020003) || e.ErrorCode == unchecked((int)0x80020006))
                            unsupported = true;
                    }
                }
                if (read) through = Math.Max(through, end.Ticks);
                if (!read && !live) throw new IOException();
                mode = read && end == clock ? "range" : live ? "gap" : "directory";
            }
            lock (pending)
            {
                batch.AddRange(pending);
                pending.Clear();
                Send(new Reading { Clock = clock.Ticks, Events = batch.ToArray(), Through = through, Mode = mode });
                checking = false;
            }
        }

        // Never fall back to all-logs or "mark as read" calls. Older SDKs support
        // live callbacks but may not expose date-range recovery.
        internal static bool ReadRange(object driver, DateTime from, DateTime to, List<Punch> result)
        {
            if (from < Punch.First || to <= from || to > from.AddDays(1)) throw new InvalidDataException();
            dynamic sdk = driver;
            const string format = "yyyy-MM-dd HH:mm:ss";
            if (!sdk.ReadTimeGLogData(1, from.ToString(format,CultureInfo.InvariantCulture),
                to.ToString(format,CultureInfo.InvariantCulture))) return false;
            var records = new List<Punch>();
            int method, kind, y, m, d, h, min, sec, work = 0;
            string number;
            while (sdk.SSR_GetGeneralLogData(1, out number, out method, out kind, out y, out m,
                out d, out h, out min, out sec, ref work))
            {
                var time = new DateTime(y,m,d,h,min,sec);
                if (time < from || time > to || records.Count >= 4000) return false;
                var item = Punch.Create((number ?? "").Trim(), time, kind);
                if (item == null) return false;
                records.Add(item);
            }
            result.AddRange(records);
            return true;
        }
    }
}
