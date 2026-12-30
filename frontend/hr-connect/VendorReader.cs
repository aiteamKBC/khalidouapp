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
        internal static async Task<ProbeResult> ReadAsync(Terminal device, CancellationToken stop)
        {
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
                    throw new CheckFailure(Failure.Timeout);
                }
                stop.ThrowIfCancellationRequested();
                if (proc.ExitCode == 2) throw new CheckFailure(Failure.Sdk);
                if (proc.ExitCode != 0) throw new CheckFailure(Failure.Key);
                var name = proc.StandardOutput.ReadLine();
                var ticks = long.Parse(proc.StandardOutput.ReadLine(), CultureInfo.InvariantCulture);
                return new ProbeResult(name, new DateTime(ticks));
            }
        }

        [STAThread]
        internal static int Run()
        {
            var type = Type.GetTypeFromProgID("zkemkeeper.ZKEM.1") ?? Type.GetTypeFromProgID("zkemkeeper.ZKEM");
            if (type == null) return 2;
            dynamic sdk = null;
            try
            {
                var target = Terminal.Parse(Console.ReadLine() ?? "", "4370", Console.ReadLine() ?? "");
                sdk = Activator.CreateInstance(type);
                if (!sdk.SetCommPassword(target.CommKey) ||
                    !sdk.Connect_Net(target.Address.ToString(), target.Port)) return 3;
                int y = 0, m = 0, d = 0, h = 0, min = 0, s = 0;
                if (!sdk.GetDeviceTime(1, ref y, ref m, ref d, ref h, ref min, ref s)) return 3;
                string model = "";
                try { sdk.GetDeviceName(1, out model); } catch (Exception) { model = ""; }
                var check = new ProbeResult(model ?? "", new DateTime(y, m, d, h, min, s));
                Console.WriteLine(check.Model);
                Console.WriteLine(check.Clock.Ticks.ToString(CultureInfo.InvariantCulture));
                return 0;
            }
            catch (Exception) { return 3; }
            finally
            {
                if (sdk != null)
                {
                    try { sdk.Disconnect(); } catch (Exception) { }
                    Marshal.FinalReleaseComObject(sdk);
                }
            }
        }
    }
}
