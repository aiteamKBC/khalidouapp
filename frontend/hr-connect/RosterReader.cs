using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace Khaliduo.HR
{
    // This is the complete allow-list for both the child pipe and the upload.
    internal sealed class Registration
    {
        public string number { get; set; }
        public string name { get; set; }
    }

    internal static class RosterReader
    {
        private const int Maximum = 2000;

        private static int Count(object driver)
        {
            dynamic sdk = driver;
            int count = 0;
            if (!sdk.GetDeviceStatus(1, 2, ref count) || count < 1 || count > Maximum)
                throw new InvalidDataException();
            return count;
        }

        // Use the vendor's read-only directory iterator. The extra COM out parameters
        // are mandatory. Discard them here, before any data crosses the helper pipe.
        internal static Registration[] Read(object driver)
        {
            dynamic sdk = driver;
            int count = Count(driver);
            if (!sdk.ReadAllUserID(1)) throw new InvalidDataException();
            var people = new List<Registration>(count);
            string number, name, unused;
            int ignored;
            bool enabled;
            while (sdk.SSR_GetAllUserInfo(1, out number, out name, out unused, out ignored, out enabled))
            {
                unused = null;
                if (people.Count >= count) throw new InvalidDataException();
                people.Add(new Registration {
                    number = (number ?? "").TrimEnd('\0').Trim(),
                    name = (name ?? "").TrimEnd('\0').Trim()
                });
            }
            if (count != people.Count || count != Count(driver)) throw new InvalidDataException();
            return Validate(people.ToArray());
        }

        internal static Registration[] Validate(Registration[] items)
        {
            if (items == null || items.Length < 1 || items.Length > Maximum) throw new InvalidDataException();
            var numbers = new HashSet<string>(StringComparer.Ordinal);
            foreach (var item in items)
            {
                if (item == null || !Regex.IsMatch(item.number ?? "", @"\A[A-Za-z0-9_-]{1,32}\z") ||
                    !numbers.Add(item.number) || item.name == null || item.name.Length > 100 ||
                    Regex.IsMatch(item.name, @"\p{C}"))
                    throw new InvalidDataException();
            }
            return items;
        }

        internal static string Encode(Registration[] items)
        {
            string json = new JavaScriptSerializer().Serialize(Validate(items));
            return Convert.ToBase64String(Encoding.UTF8.GetBytes(json));
        }

        internal static Registration[] Decode(string payload)
        {
            if (string.IsNullOrEmpty(payload) || payload.Length > 2000000) throw new InvalidDataException();
            var json = new UTF8Encoding(false, true).GetString(Convert.FromBase64String(payload));
            return Validate(new JavaScriptSerializer { RecursionLimit = 5 }.Deserialize<Registration[]>(json));
        }

        internal static async Task<Registration[]> ReadAsync(Terminal device, CancellationToken stop)
        {
            stop.ThrowIfCancellationRequested();
            if (!VendorReader.IsRegistered()) throw new CheckFailure(Failure.Sdk);
            var info = new ProcessStartInfo(Assembly.GetExecutingAssembly().Location, "--roster")
            {
                UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true
            };
            using (var proc = Process.Start(info))
            using (stop.Register(() => Terminate(proc)))
            {
                try
                {
                    // Drain concurrently. A large roster can fill the pipe before the SDK returns.
                    var output = proc.StandardOutput.ReadToEndAsync();
                    proc.StandardInput.WriteLine(device.Address);
                    proc.StandardInput.WriteLine(device.CommKey.ToString(CultureInfo.InvariantCulture));
                    proc.StandardInput.Close();
                    if (!await Task.Run(() => proc.WaitForExit(45000)).ConfigureAwait(false))
                        throw new CheckFailure(Failure.Timeout);
                    stop.ThrowIfCancellationRequested();
                    if (proc.ExitCode != 0) throw new InvalidDataException();
                    return Decode(await output.ConfigureAwait(false));
                }
                finally { Terminate(proc); }
            }
        }

        private static void Terminate(Process proc)
        {
            try { if (!proc.HasExited) { proc.Kill(); proc.WaitForExit(2000); } }
            catch (InvalidOperationException) { }
            catch (System.ComponentModel.Win32Exception) { }
        }
    }
}
