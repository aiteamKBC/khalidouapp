using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace Khaliduo.HR
{
    internal sealed class StationProcess : IDisposable
    {
        private readonly Process child;
        private Timer watchdog;
        private Task<string> line;
        private DateTime deadline;
        private readonly Stopwatch reviewing = new Stopwatch();

        private StationProcess(Terminal device, StationState state, string proof = null, bool review = false)
        {
            child = Process.Start(new ProcessStartInfo(Assembly.GetExecutingAssembly().Location,
                state == null ? "--identify" : "--station") {
                UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true
            });
            try
            {
                child.StandardInput.WriteLine(device.Address);
                child.StandardInput.WriteLine(device.CommKey.ToString(CultureInfo.InvariantCulture));
                if (state == null) { child.StandardInput.Close(); return; }
                child.StandardInput.WriteLine(state.Tag);
                child.StandardInput.WriteLine(state.Through.ToString(CultureInfo.InvariantCulture));
                child.StandardInput.WriteLine(proof ?? "");
                child.StandardInput.WriteLine(review && proof != null ? "review12" : "");
                Next(60);
            }
            catch { Dispose(); throw; }
        }

        internal static StationProcess Open(Terminal device, StationState state, string proof = null, bool review = false)
        {
            if (!state.Approved) throw new InvalidOperationException();
            return new StationProcess(device, state, proof, review);
        }

        // Independent of slow HTTP, disk writes and SDK callbacks. Only the
        // isolated worker for this turn can be stopped by this timer.
        internal void Guard(Func<bool> valid)
        {
            watchdog = new Timer(_ =>
            {
                if (valid()) return;
                try { if (!child.HasExited) child.Kill(); }
                catch (InvalidOperationException) { }
                catch (System.ComponentModel.Win32Exception) { }
            }, null, 0, 1000);
        }

        internal static string Identify(Terminal device)
        {
            if (!VendorReader.IsRegistered()) throw new CheckFailure(Failure.Sdk);
            using (var probe = new StationProcess(device, null))
            {
                if (!probe.child.WaitForExit(15000) || probe.child.ExitCode != 0) throw new IOException();
                var tag = probe.child.StandardOutput.ReadLine();
                if (!StationStore.ValidTag(tag)) throw new InvalidDataException();
                return tag;
            }
        }

        private void Next(int seconds)
        {
            deadline = DateTime.UtcNow.AddSeconds(seconds);
            line = child.StandardOutput.ReadLineAsync();
        }

        internal async Task<Reading> Read(CancellationToken stop)
        {
            if (reviewing.ElapsedMilliseconds > 15000 && !line.IsCompleted) throw new TimeoutException();
            if (await Task.WhenAny(line, Task.Delay(1000, stop)) != line)
            {
                if (DateTime.UtcNow > deadline) throw new TimeoutException();
                return null;
            }
            var data = await line;
            if (data == null)
            {
                bool changed = child.WaitForExit(1000) && child.ExitCode == 9;
                return new Reading { Failed = true, Mode = changed ? "changed" : "offline" };
            }
            if (data.Length > 3000000) throw new InvalidDataException();
            Next(105);
            var reading = new JavaScriptSerializer { RecursionLimit = 8 }.Deserialize<Reading>(
                Encoding.UTF8.GetString(Convert.FromBase64String(data)));
            if (reading.ReviewStarted) reviewing.Start();
            if (reading.Review12 != null) reviewing.Reset();
            return reading;
        }

        public void Dispose()
        {
            if (watchdog != null) watchdog.Dispose();
            try
            {
                child.StandardInput.Close();
                if (!child.WaitForExit(1200)) { child.Kill(); child.WaitForExit(1000); }
            }
            catch (Exception)
            {
                try { if (!child.HasExited) child.Kill(); } catch (Exception) { }
            }
            finally { child.Dispose(); }
        }
    }
}
