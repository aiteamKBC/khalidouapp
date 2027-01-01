using System;
using System.Diagnostics;
using System.Globalization;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;

namespace Khaliduo.HR
{
    // Devices with a nonzero Comm Key require the installed vendor SDK. A COM
    // call can block indefinitely, so keep it outside the UI process. No key
    // on disk, command line, environment or network service.
    internal static class VendorReader
    {
        private static Type DriverType()
        {
            return Type.GetTypeFromProgID("zkemkeeper.ZKEM.1") ?? Type.GetTypeFromProgID("zkemkeeper.ZKEM");
        }

        internal static bool IsRegistered()
        {
            try { return DriverType() != null || PrivateSdk.Present(); }
            catch (Exception) { return false; }
        }

        // ZKEM 6.2.4.11 exposes GetSysOption and GetProductCode with BSTR
        // output parameters. There is no GetDeviceName method in this SDK.
        // Keep these reads inside the session which returned the clock.
        internal static string ReadModel(object driver)
        {
            dynamic sdk = driver;
            string name = "";
            try
            {
                if (sdk.GetSysOption(1, "~DeviceName", out name))
                {
                    name = OptionValue(name, "~DeviceName");
                    if (name.Length != 0) return name;
                }
            }
            catch (COMException) { }
            catch (Microsoft.CSharp.RuntimeBinder.RuntimeBinderException) { }
            try
            {
                string model;
                if (sdk.GetProductCode(1, out model)) return OptionValue(model, "~ProductCode");
            }
            catch (COMException) { }
            catch (Microsoft.CSharp.RuntimeBinder.RuntimeBinderException) { }
            return "";
        }

        internal static string OptionValue(string value, string option)
        {
            string text = (value ?? "").TrimEnd('\0').Trim();
            if (text.StartsWith(option + "=", StringComparison.OrdinalIgnoreCase))
                text = text.Substring(option.Length + 1).Trim();
            return text;
        }

        internal static Failure DriverFailure(int code)
        {
            switch (code)
            {
                case 2: return Failure.Sdk;
                case 3: return Failure.DriverConnect;
                case 4: return Failure.DriverKey;
                case 5: return Failure.DriverTime;
                case 6: return Failure.DriverName;
                default: return Failure.Local;
            }
        }

        internal static async Task<ProbeResult> ReadAsync(Terminal device, CancellationToken stop)
        {
            stop.ThrowIfCancellationRequested();
            if (!IsRegistered()) throw new CheckFailure(Failure.Sdk, ReadStage.Driver);
            var info = new ProcessStartInfo(Assembly.GetExecutingAssembly().Location, "--vendor")
            {
                UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true
            };
            using (var proc = Process.Start(info))
            {
                proc.StandardInput.WriteLine(device.Address);
                proc.StandardInput.WriteLine(device.CommKey.ToString(CultureInfo.InvariantCulture));
                proc.StandardInput.Close();
                if (!await Task.Run(() => proc.WaitForExit(10000)).ConfigureAwait(false))
                {
                    if (!proc.HasExited) proc.Kill();
                    proc.WaitForExit(2000);
                    throw new CheckFailure(Failure.Timeout, ReadStage.Driver);
                }
                stop.ThrowIfCancellationRequested();
                if (proc.ExitCode != 0) throw new CheckFailure(DriverFailure(proc.ExitCode), ReadStage.Driver);
                var name = proc.StandardOutput.ReadLine();
                var ticks = long.Parse(proc.StandardOutput.ReadLine(), CultureInfo.InvariantCulture);
                if (name == "UNAVAILABLE")
                    throw new CheckFailure(Failure.DriverName, ReadStage.Driver, new DateTime(ticks));
                return new ProbeResult(name, new DateTime(ticks));
            }
        }

        [STAThread]
        internal static int Run(string operation = null)
        {
            int step = 2;
            dynamic sdk = null;
            PrivateSdk local = null;
            try
            {
                var type = DriverType();
                if (type == null)
                {
                    local = PrivateSdk.Open();
                    type = Type.GetTypeFromCLSID(new Guid("00853a19-BD51-419B-9269-2DABE57EB61F"), true);
                }
                var target = Terminal.Parse(Console.ReadLine() ?? "", "4370", Console.ReadLine() ?? "");
                sdk = Activator.CreateInstance(type);
                step = 4;
                if (target.CommKey != 0 && !sdk.SetCommPassword(target.CommKey)) return step;
                step = 3;
                if (!sdk.Connect_Net(target.Address.ToString(), target.Port)) return step;
                step = 5;
                int y = 0, m = 0, d = 0, h = 0, min = 0, s = 0;
                if (!sdk.GetDeviceTime(1, ref y, ref m, ref d, ref h, ref min, ref s)) return step;
                var clock = new DateTime(y, m, d, h, min, s);
                step = 6;
                string model = ReadModel((object)sdk);
                var check = new ProbeResult(model, clock);
                if (operation != null)
                {
                    check.RequireMb20();
                    step = 7;
                    return StationDriver.Run((object)sdk, operation, clock);
                }
                // Never forward an arbitrary device label from the driver.
                Console.WriteLine(model.Length == 0 ? "UNAVAILABLE" :
                    string.Equals(check.Model, "MB20", StringComparison.OrdinalIgnoreCase) ? "MB20" : "OTHER");
                Console.WriteLine(check.Clock.Ticks.ToString(CultureInfo.InvariantCulture));
                return 0;
            }
            catch (Exception) { return step; }
            finally
            {
                try
                {
                    if (sdk != null)
                    {
                        try { sdk.Disconnect(); } catch (Exception) { }
                        Marshal.FinalReleaseComObject(sdk);
                    }
                }
                finally { if (local != null) local.Dispose(); }
            }
        }
    }
}
