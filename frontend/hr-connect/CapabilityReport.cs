using System;
using System.Diagnostics;
using System.Globalization;

namespace Khaliduo.HR
{
    // No raw option value crosses the SDK process boundary. These are hints,
    // not proof of a license, active ADMS delivery or TLS validation.
    internal sealed class CapabilityReport
    {
        public string build { get; set; }
        public string result { get; set; }
        public string model_read { get; set; }
        public string push_version { get; set; }
        public string push_flag { get; set; }
        public string server_type { get; set; }
        public string server_port { get; set; }
        public string https_flag { get; set; }

        public CapabilityReport()
        {
            build = "1.0.1.12";
            result = "interrupted";
            model_read = push_version = push_flag = server_type = server_port = https_flag = "unknown";
        }

        private static bool Flag(string value)
        {
            return value == "on" || value == "off" || value == "unknown";
        }

        internal bool Valid()
        {
            return build == "1.0.1.12" &&
                (result == "complete" || result == "partial" || result == "interrupted") &&
                (model_read == "verified" || model_read == "unknown") &&
                (push_version == "reported" || push_version == "unknown") &&
                (server_type == "zero" || server_type == "other" || server_type == "unknown") &&
                (server_port == "configured" || server_port == "zero" || server_port == "unknown") &&
                Flag(push_flag) && Flag(https_flag);
        }

        private static string Option(object driver, Stopwatch elapsed, string name)
        {
            if (elapsed.ElapsedMilliseconds >= 5000) return "";
            try
            {
                dynamic sdk = driver;
                string value;
                if (sdk.GetSysOption(1, name, out value) && value != null && value.Length <= 96)
                    return VendorReader.OptionValue(value, name);
            }
            catch (Exception) { /* Unsupported option or SDK. Do not log the response. */ }
            return "";
        }

        private static string SwitchHint(object driver, Stopwatch elapsed, params string[] names)
        {
            foreach (var name in names)
            {
                var value = Option(driver, elapsed, name);
                if (value == "1") return "on";
                if (value == "0") return "off";
            }
            return "unknown";
        }

        internal static CapabilityReport Read(object driver)
        {
            var elapsed = Stopwatch.StartNew();
            var report = new CapabilityReport();
            if (String.Equals(Option(driver, elapsed, "~DeviceName"), "MB20", StringComparison.OrdinalIgnoreCase))
                report.model_read = "verified";
            foreach (var option in new[] { "PushVersion", "~PushVersion", "PushProtVer" })
            {
                Version parsed;
                if (Version.TryParse(Option(driver, elapsed, option), out parsed) && parsed.Major > 0)
                {
                    report.push_version = "reported";
                    break;
                }
            }
            byte type;
            if (Byte.TryParse(Option(driver, elapsed, "ServerType"), NumberStyles.None, CultureInfo.InvariantCulture, out type))
                report.server_type = type == 0 ? "zero" : "other";
            ushort port;
            if (UInt16.TryParse(Option(driver, elapsed, "WebServerPort"), NumberStyles.None, CultureInfo.InvariantCulture, out port))
                report.server_port = port == 0 ? "zero" : "configured";
            report.push_flag = SwitchHint(driver, elapsed, "~PushFunOn", "PushFunOn");
            report.https_flag = SwitchHint(driver, elapsed, "HTTPS", "EnableHTTPS");
            report.result = report.model_read == "verified" && report.push_version != "unknown" &&
                report.server_type != "unknown" && report.server_port != "unknown" &&
                report.push_flag != "unknown" && report.https_flag != "unknown" ? "complete" : "partial";
            return report;
        }
    }
}
