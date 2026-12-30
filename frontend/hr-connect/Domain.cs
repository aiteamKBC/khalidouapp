using System;
using System.Globalization;
using System.Net;
using System.Text.RegularExpressions;

namespace Khaliduo.HR
{
    internal enum Failure { Settings, Photo, Network, Timeout, Protocol, Model, Key, Sdk, Storage, Rejected, Busy, Report,
                            Refused, Unreachable, DriverConnect, DriverKey, DriverTime, DriverName, Local }
    internal enum ReadStage { Opening, Hello, Clock, Model, Driver }

    internal sealed class CheckFailure : Exception
    {
        internal readonly Failure Reason;
        internal readonly ReadStage Stage;
        internal readonly DateTime? ObservedClock;
        internal CheckFailure(Failure reason, ReadStage stage = ReadStage.Opening, DateTime? observedClock = null)
        {
            Reason = reason;
            Stage = stage;
            ObservedClock = observedClock;
        }
    }

    internal sealed class Terminal
    {
        // Public ZKTeco Ethernet defaults. Do not derive addresses from the PC
        // or try additional destinations when the selected terminal fails.
        // https://www.zkteco.me/download-file/1034#page=12
        internal static Terminal FactoryDefaults()
        {
            return Parse("192.168.1.201", "4370", "");
        }

        internal readonly IPAddress Address;
        internal readonly int Port;
        internal readonly int CommKey;

        private Terminal(IPAddress address, int port, int key)
        {
            Address = address;
            Port = port;
            CommKey = key;
        }

        internal static Terminal Parse(string ip, string port, string password)
        {
            IPAddress address;
            // No DNS, URLs, public addresses, loopback or alternate numeric spellings.
            if (!Regex.IsMatch(ip, @"\A[0-9.]{7,15}\z") ||
                !IPAddress.TryParse(ip, out address) || address.ToString() != ip)
                throw new CheckFailure(Failure.Settings);
            var b = address.GetAddressBytes();
            bool local = b[0] == 10 || (b[0] == 172 && b[1] >= 16 && b[1] <= 31)
                         || (b[0] == 192 && b[1] == 168);
            // The MB20 pilot is scoped to the configured ZK standalone TCP service.
            if (!local || b[3] == 255 || port != "4370" ||
                !Regex.IsMatch(password, @"\A[0-9]{0,6}\z"))
                throw new CheckFailure(Failure.Settings);
            return new Terminal(address, 4370, password == "" ? 0 : int.Parse(password, CultureInfo.InvariantCulture));
        }
    }

    internal sealed class ProbeResult
    {
        internal readonly string Model;
        internal readonly DateTime Clock;
        internal readonly Guid CheckId = Guid.NewGuid();
        internal readonly DateTime ConfirmedUtc = DateTime.UtcNow;

        internal ProbeResult(string model, DateTime clock)
        {
            if (clock.Year < 2000 || clock.Year > 2133)
                throw new CheckFailure(Failure.Protocol);
            Model = Regex.IsMatch(model, @"\A[a-zA-Z0-9 _./-]{1,32}\z") ? model : "ZKTeco";
            Clock = clock;
        }

        internal string Reference { get { return CheckId.ToString("N").Substring(0, 8).ToUpperInvariant(); } }

        internal void RequireMb20()
        {
            if (!string.Equals(Model.Trim(), "MB20", StringComparison.OrdinalIgnoreCase))
                throw new CheckFailure(Failure.Model, ReadStage.Model, Clock);
        }

        internal static DateTime DecodeClock(uint raw)
        {
            // A ZK calendar uses 31 slots per month. Reject impossible dates.
            long days = raw / 86400;
            int year = 2000 + (int)(days / 372);
            int month = 1 + (int)(days / 31 % 12);
            int day = 1 + (int)(days % 31);
            if (day > DateTime.DaysInMonth(year, month))
                throw new CheckFailure(Failure.Protocol);
            return new DateTime(year, month, day).AddSeconds(raw % 86400);
        }
    }

    internal sealed class RetrySchedule
    {
        private int failures;
        internal TimeSpan Next(bool success)
        {
            failures = success ? 0 : Math.Min(failures + 1, 5);
            return TimeSpan.FromMinutes(success ? 1 : Math.Min(15, 1 << (failures - 1)));
        }
    }
}
