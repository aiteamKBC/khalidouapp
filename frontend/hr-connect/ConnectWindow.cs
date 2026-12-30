using Microsoft.Win32;
using System;
using System.Globalization;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Shapes;
using System.Windows.Threading;

namespace Khaliduo.HR
{
    internal sealed class ConnectWindow : IDisposable
    {
        private readonly Window view;
        private readonly LocalProfile profile;
        private readonly TextBox ip;
        private readonly PasswordBox key, ticket;
        private readonly CheckBox monitor, remember;
        private readonly DispatcherTimer timer = new DispatcherTimer();
        private readonly RetrySchedule schedule = new RetrySchedule();
        private readonly ReportClient reports = ReportClient.Create();
        private readonly RosterClient roster = RosterClient.Create();
        private readonly PasswordBox pairCode;
        private bool imported;
        private const string RosterHelp = "Paste the pairing code from Fingerprints. Only IDs and names are sent.";
        private readonly CancellationTokenSource lifetime = new CancellationTokenSource();
        private Guid? currentCheck;
        private bool busy, reported, suppress, choosingPhoto, updatesStarted, savedForMonitor;
        private DateTime nextReport;
        private readonly Func<Terminal, CancellationToken, Task<ProbeResult>> read;
        private readonly Func<Terminal, CancellationToken, Task<ProbeResult>> driver;
        private readonly Func<bool> hasDriver;
        private bool monitorWithDriver;
        private bool savedMonitoring, savedDriver, restoring, alternateUsesDriver;
        private DateTime lastRecoveryUtc;
        internal bool ExitingForUpdate { get; private set; }
        internal bool Monitoring { get { return monitor.IsChecked == true; } }
        internal string Summary { get { return Label("State").Text + (Monitoring ? " · Monitoring" : ""); } }
        internal event Action SummaryChanged;
        private readonly StackPanel settings, after;
        private bool hasSaved, verified;
        private const string ReportHelp = "Optional. Paste the 10-minute code from the download page to send the check ID and app version once.";
        private const string PhotoHelp = "Optional. Choose a photo of “Scan to connect”. The photo stays on this PC.";

        private T Get<T>(string name) where T : FrameworkElement { return (T)view.FindName(name); }
        private TextBlock Label(string name) { return Get<TextBlock>(name); }
        private Button Button(string name) { return Get<Button>(name); }

        internal ConnectWindow(Window window, LocalProfile profile,
                               Func<Terminal, CancellationToken, Task<ProbeResult>> reader = null,
                               Func<Terminal, CancellationToken, Task<ProbeResult>> vendor = null,
                               Func<bool> available = null)
        {
            this.view = window;
            this.profile = profile;
            read = reader ?? TerminalReader.ReadAsync;
            driver = vendor ?? VendorReader.ReadAsync;
            hasDriver = available ?? VendorReader.IsRegistered;
            ip = Get<TextBox>("Ip");
            key = Get<PasswordBox>("Key");
            ticket = Get<PasswordBox>("Ticket");
            pairCode = Get<PasswordBox>("PairCode");
            Label("RosterHint").Text = RosterHelp;
            monitor = Get<CheckBox>("Monitor");
            remember = Get<CheckBox>("Remember");
            settings = Get<StackPanel>("Settings");
            after = Get<StackPanel>("AfterCheck");
            Label("Version").Text = "Khaliduo HR   " + Program.Version + "   ·   Build " +
                typeof(Program).Assembly.GetName().Version.Revision;
            ip.TextChanged += (s, e) =>
            {
                if (suppress) return;
                // A saved Comm Key belongs to one terminal, even while editing.
                suppress = true;
                key.Clear();
                suppress = false;
                Reset("Manual address");
            };
            key.PasswordChanged += (s, e) => { if (!suppress) Reset("Manual settings"); };
            monitor.Checked += (s, e) => MonitorChanged();
            monitor.Unchecked += (s, e) => MonitorChanged();
            remember.Click += (s, e) => RememberVerified();
            Button("Help").Click += (s, e) =>
            {
                var help = Label("HelpText");
                bool open = help.Visibility != Visibility.Visible;
                help.Visibility = open ? Visibility.Visible : Visibility.Collapsed;
                Button("Help").Content = open ? "Hide help" : "How it works";
            };
            Button("Edit").Click += (s, e) => Expand(settings.Visibility != Visibility.Visible);
            Button("Defaults").Click += (s, e) => Populate(Terminal.FactoryDefaults(), "Default address");
            Button("Photo").Click += async (s, e) => await Photo();
            Button("Connect").Click += async (s, e) => await Connect(false, verified ? monitorWithDriver : hasDriver());
            Button("Alternate").Click += async (s, e) => await Connect(false, alternateUsesDriver);
            Button("Forget").Click += (s, e) => Forget();
            Button("Send").Click += async (s, e) => await Confirm();
            Button("OpenDirectory").Click += (s, e) =>
            {
                try
                {
                    using (System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(
                        RosterClient.Page) { UseShellExecute = true })) { }
                }
                catch (Exception) { Label("RosterHint").Text = "Open Fingerprints in the Khaliduo admin dashboard."; }
            };
            Button("ImportNames").Click += async (s, e) => await ImportNames();
            pairCode.GotKeyboardFocus += (s, e) => Button("Connect").IsDefault = false;
            pairCode.LostKeyboardFocus += (s, e) => Button("Connect").IsDefault = true;
            pairCode.KeyDown += async (s, e) =>
            {
                if (e.Key == System.Windows.Input.Key.Enter) { e.Handled = true; await ImportNames(); }
            };
            ticket.GotKeyboardFocus += (s, e) => Button("Connect").IsDefault = false;
            ticket.LostKeyboardFocus += (s, e) => Button("Connect").IsDefault = true;
            ticket.KeyDown += async (s, e) =>
            {
                if (e.Key == System.Windows.Input.Key.Enter) { e.Handled = true; await Confirm(); }
            };
            timer.Tick += async (s, e) =>
            {
                timer.Stop();
                if (!busy && monitor.IsChecked == true) await Connect(true, monitorWithDriver);
            };

            try
            {
                bool enabled, vendorMode;
                var saved = profile.Load(out enabled, out vendorMode);
                hasSaved = saved != null;
                Populate(saved ?? Terminal.FactoryDefaults(), hasSaved ? "Saved address" : "Default address");
                savedMonitoring = enabled;
                savedDriver = vendorMode;
            }
            catch (Exception)
            {
                // Do not silently replace an unreadable profile with another destination.
                hasSaved = true;
                Reset("Check saved settings");
                Expand(true);
                Notice("Saved settings could not be opened. Choose the default address or enter the terminal address.");
            }
        }

        private void RememberVerified()
        {
            if (!verified || busy) return;
            bool enabled = remember.IsChecked == true;
            try
            {
                if (enabled)
                    profile.Save(Terminal.Parse(ip.Text.Trim(), Get<TextBox>("Port").Text, key.Password),
                                 Monitoring, monitorWithDriver);
                else profile.Forget();
                hasSaved = savedForMonitor = enabled;
                Label("AddressSource").Text = enabled ? "Saved address" : "Current address";
                Button("Forget").Visibility = enabled ? Visibility.Visible : Visibility.Collapsed;
                Notice("");
            }
            catch (Exception)
            {
                remember.IsChecked = savedForMonitor;
                Notice(Message(Failure.Storage));
            }
            ShowMonitorHint();
        }

        private void MonitorChanged()
        {
            timer.Stop();
            if (savedForMonitor && !restoring)
            {
                try
                {
                    profile.Save(Terminal.Parse(ip.Text.Trim(), Get<TextBox>("Port").Text, key.Password),
                                 Monitoring, monitorWithDriver);
                }
                catch (Exception)
                {
                    savedForMonitor = false;
                    Notice("This change applies now, but Windows could not save the monitoring preference.");
                }
            }
            if (Monitoring && !busy) Schedule(true);
            ShowMonitorHint();
            NotifySummary();
        }

        private void ShowMonitorHint()
        {
            Label("MonitorHint").Text = !Monitoring ? "Local model and clock check only. No attendance upload." :
                savedForMonitor ? "Local checks resume at Windows sign-in." :
                    "Checks run until you exit. Remember this terminal to resume at sign-in.";
        }

        internal async Task RestoreMonitor(string mode)
        {
            bool resume = mode == "--resume-monitor" || mode == "--resume-driver";
            if ((!savedMonitoring && !resume) || !hasSaved || ip.Text.Length == 0 || busy) return;
            monitorWithDriver = resume ? mode == "--resume-driver" : savedDriver;
            savedForMonitor = true;
            restoring = !resume;
            monitor.IsChecked = true;
            restoring = false;
            await Connect(true, monitorWithDriver);
        }

        // Debounce DHCP changes, Wi-Fi reconnections and resume notifications.
        // Run only for a previously enabled check and never during a manual action.
        internal void RecoverNetwork()
        {
            if (lifetime.IsCancellationRequested || busy || choosingPhoto || !Monitoring ||
                DateTime.UtcNow - lastRecoveryUtc < TimeSpan.FromSeconds(20)) return;
            lastRecoveryUtc = DateTime.UtcNow;
            timer.Stop();
            timer.Interval = TimeSpan.FromSeconds(3);
            timer.Start();
        }

        internal async void StartUpdates(string installed, Version version, string mode)
        {
            if (updatesStarted) return;
            updatesStarted = true;
            var stop = lifetime.Token;
            await RestoreMonitor(mode);
            if (stop.IsCancellationRequested) return;
            using (var feed = UpdateFeed.Create(installed, version))
            {
                int delay = mode == "--update-retry" ? 900 : 3;
                int attempts = 0;
                while (!stop.IsCancellationRequested)
                {
                    try
                    {
                        await Task.Delay(TimeSpan.FromSeconds(delay), stop);
                        if (await Task.Run(() => feed.CheckAsync(stop), stop))
                        {
                            if (stop.IsCancellationRequested) return;
                            Label("Updates").Text = "Update ready · Restarting shortly";
                            do { await Task.Delay(1500, stop); } while (busy || choosingPhoto);
                            stop.ThrowIfCancellationRequested();
                            bool resume = savedForMonitor && monitor.IsChecked == true;
                            feed.Launch(resume, info =>
                            {
                                if (resume && monitorWithDriver) info.Arguments += " /HRDRIVER";
                                if (!view.IsVisible) info.Arguments += " /HRTRAY";
                                using (var started = System.Diagnostics.Process.Start(info))
                                    if (started == null) throw new InvalidOperationException();
                            });
                            timer.Stop();
                            ExitingForUpdate = true;
                            view.Close();
                            return;
                        }
                        stop.ThrowIfCancellationRequested();
                        Label("Updates").Text = "Up to date";
                        attempts = 0;
                        delay = 60;
                    }
                    catch (Exception error)
                    {
                        if (stop.IsCancellationRequested) return;
                        attempts = Math.Min(attempts + 1, 5);
                        delay = Math.Min(900, 60 << (attempts - 1));
                        Label("Updates").Text = error is System.Security.SecurityException
                            ? "Updates paused · Check Windows publisher trust"
                            : error is System.IO.InvalidDataException
                            ? "Update verification failed · Retrying later"
                            : "Update delayed · Retrying automatically";
                    }
                }
            }
        }

        private void NotifySummary()
        {
            var handler = SummaryChanged;
            if (handler != null) handler();
        }

        private void Expand(bool open)
        {
            settings.Visibility = open ? Visibility.Visible : Visibility.Collapsed;
            Button("Edit").Content = open ? "Hide settings" : "Connection settings";
            Label("Fallback").Visibility = open || verified ? Visibility.Collapsed : Visibility.Visible;
            Get<ScrollViewer>("Setup").ScrollToTop();
        }

        private void Notice(string text)
        {
            Label("Notice").Text = text;
            Label("Notice").Visibility = string.IsNullOrEmpty(text) ? Visibility.Collapsed : Visibility.Visible;
        }

        private void SetBusy(bool value)
        {
            busy = value;
            Get<StackPanel>("Form").IsEnabled = !value;
            Button("Connect").IsEnabled = !value;
            Button("Alternate").IsEnabled = !value;
            Button("Forget").Visibility = hasSaved ? Visibility.Visible : Visibility.Collapsed;
            monitor.IsEnabled = !value && (verified || monitor.IsChecked == true);
            Get<Grid>("ReportForm").IsEnabled = !value && verified && currentCheck.HasValue && !reported;
            Get<Grid>("RosterForm").IsEnabled = !value && verified && !imported;
        }

        private void Schedule(bool success)
        {
            timer.Stop();
            var delay = schedule.Next(success);
            if (monitor.IsChecked != true || lifetime.IsCancellationRequested) return;
            timer.Interval = delay;
            timer.Start();
            if (!success)
                Notice("Next check in " + (int)delay.TotalMinutes + (delay.TotalMinutes == 1 ? " minute." : " minutes."));
        }

        private void Status(string title, string detail, string color, string time)
        {
            Label("State").Text = title;
            Label("Detail").Text = detail;
            Label("DeviceTime").Text = time;
            Label("DeviceTime").Visibility = time == "" ? Visibility.Collapsed : Visibility.Visible;
            Get<Path>("Ridgelines").Stroke = (Brush)new BrushConverter().ConvertFromString(color);
            NotifySummary();
        }

        private void Reset(string source)
        {
            savedForMonitor = false;
            savedMonitoring = false;
            monitor.IsChecked = false;
            monitorWithDriver = false;
            Button("Alternate").Visibility = Visibility.Collapsed;
            schedule.Next(true);
            currentCheck = null;
            reported = verified = false;
            imported = false;
            Get<Grid>("RosterForm").Visibility = Visibility.Visible;
            pairCode.Clear();
            Label("RosterHint").Text = RosterHelp;
            ticket.Clear();
            Label("CheckId").Text = "";
            Notice("");
            Label("ReceiptState").Text = "Server confirmation · Not sent";
            Label("ReportHint").Text = ReportHelp;
            Label("PhotoHint").Text = PhotoHelp;
            Label("Heading").Text = "Connect your MB20";
            Label("Intro").Text = "Use a PC that can reach the attendance terminal on your office network.";
            Label("AddressSource").Text = source;
            Label("Destination").Text = ip.Text.Trim() == "" ? "Enter an IP address" :
                ip.Text.Trim() + "   ·   TCP " + Get<TextBox>("Port").Text;
            Button("Connect").Content = "Connect";
            after.Visibility = Visibility.Collapsed;
            Label("Fallback").Visibility = settings.Visibility == Visibility.Visible ? Visibility.Collapsed : Visibility.Visible;
            Status("Ready to connect", "Select Connect to check the terminal’s model and time.", "#BCAEDD", "");
            SetBusy(false);
        }

        private void Populate(Terminal device, string source)
        {
            suppress = true;
            ip.Text = device.Address.ToString();
            key.Password = device.CommKey == 0 ? "" : device.CommKey.ToString(CultureInfo.InvariantCulture);
            suppress = false;
            Reset(source);
        }

        private void Forget()
        {
            if (busy) return;
            try
            {
                profile.Forget();
                hasSaved = false;
                Populate(Terminal.FactoryDefaults(), "Default address");
                Notice("Saved settings removed. The default address is ready.");
            }
            catch (Exception) { Notice("Windows could not remove the saved settings."); }
        }

        private async Task Photo()
        {
            if (busy) return;
            var picker = new OpenFileDialog {
                Title = "Choose a local photo of the connection QR", Filter = "QR photo|*.jpg;*.jpeg;*.png",
                Multiselect = false, CheckFileExists = true, DereferenceLinks = false
            };
            timer.Stop();
            choosingPhoto = true;
            try { if (picker.ShowDialog(view) != true) { Schedule(true); return; } }
            finally { choosingPhoto = false; }
            string path = picker.FileName;
            SetBusy(true);
            try
            {
                Label("PhotoHint").Text = "Reading the QR on this PC…";
                var device = await Task.Run(() => PhotoReader.FromFile(path));
                Populate(device, "Address from QR");
                Label("PhotoHint").Text = "Photo read. Check the address, then select Connect.";
            }
            catch (Exception) { Label("PhotoHint").Text = Message(Failure.Photo); }
            finally { SetBusy(false); if (monitor.IsChecked == true) Schedule(true); }
        }

        internal async Task Connect(bool automatic, bool useDriver = false)
        {
            if (busy || lifetime.IsCancellationRequested) return;
            timer.Stop();
            bool success = false;
            Button("Alternate").Visibility = Visibility.Collapsed;
            SetBusy(true);
            Notice("");
            if (!automatic)
            {
                currentCheck = null;
                verified = reported = false;
                after.Visibility = Visibility.Collapsed;
                ticket.Clear();
                Label("CheckId").Text = "";
                Label("ReceiptState").Text = "Server confirmation · Not sent";
                Label("ReportHint").Text = ReportHelp;
                Button("Connect").Content = "Connecting…";
                Status("Connecting", "Checking the selected terminal…", "#F4BEDB", "");
            }
            try
            {
                var device = Terminal.Parse(ip.Text.Trim(), Get<TextBox>("Port").Text, key.Password);
                var result = await (useDriver ? driver : read)(device, lifetime.Token);
                lifetime.Token.ThrowIfCancellationRequested();
                result.RequireMb20();
                monitorWithDriver = useDriver;
                success = verified = true;
                if (!automatic)
                {
                    Expand(false);
                    savedForMonitor = false;
                    try
                    {
                        if (remember.IsChecked == true) profile.Save(device, Monitoring, useDriver);
                        else profile.Forget();
                        hasSaved = remember.IsChecked == true;
                        savedForMonitor = hasSaved;
                        Label("AddressSource").Text = hasSaved ? "Saved address" : "Current address";
                    }
                    catch (Exception) { Notice(Message(Failure.Storage)); }
                }
                Present(result);
            }
            catch (Exception ex)
            {
                var failure = ex as CheckFailure ?? new CheckFailure(Failure.Local);
                var reason = failure.Reason;
                var issue = ConnectionIssue.Explain(failure);
                verified = false;
                bool retryDriver = reason == Failure.DriverConnect && (key.Password.Length == 0 || key.Password == "0");
                if (!retryDriver && reason != Failure.Network && reason != Failure.Timeout &&
                    reason != Failure.Refused && reason != Failure.Unreachable)
                {
                    monitor.IsChecked = false;
                    currentCheck = null;
                    ticket.Clear();
                    reported = false;
                }
                Label("Heading").Text = issue.Title;
                Label("Intro").Text = issue.Help;
                Label("CheckId").Text = "";
                Label("Fallback").Visibility = Visibility.Collapsed;
                after.Visibility = monitor.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
                Get<Border>("ReportPanel").Visibility = Visibility.Collapsed;
                string detail = failure.ObservedClock.HasValue
                    ? "Clock read at " + failure.ObservedClock.Value.ToString("HH:mm:ss", CultureInfo.InvariantCulture) +
                      "\nModel not confirmed."
                    : "Share this code only. Keep your connection settings private.";
                Status("Support code " + issue.Code, detail, "#FFB896", "");
                if (!automatic || !currentCheck.HasValue)
                {
                    alternateUsesDriver = !useDriver && issue.CanTryDriver && hasDriver();
                    bool showAlternative = string.IsNullOrEmpty(key.Password) &&
                        (alternateUsesDriver || (useDriver && reason == Failure.Sdk));
                    Button("Alternate").Content = alternateUsesDriver ? "Try installed ZKTeco driver" : "Try direct connection";
                    Button("Alternate").Visibility = showAlternative ? Visibility.Visible : Visibility.Collapsed;
                    Expand(!showAlternative && (failure.Stage == ReadStage.Opening || reason == Failure.Key ||
                           reason == Failure.Sdk || reason == Failure.DriverConnect || reason == Failure.DriverKey));
                    Label("Fallback").Visibility = Visibility.Collapsed;
                }
            }
            finally
            {
                Button("Connect").Content = success ? "Check again" : "Connect";
                SetBusy(false);
                Schedule(success);
            }
        }

        private string Reference() { return currentCheck.Value.ToString("N").Substring(0, 8).ToUpperInvariant(); }

        private void Present(ProbeResult result)
        {
            if (!currentCheck.HasValue) currentCheck = result.CheckId;
            string delta = Math.Abs((result.Clock - DateTime.Now).TotalMinutes) >= 5
                ? "\nCheck the time difference with your PC." : "";
            Status("MB20 connected", "Terminal time  ·  " +
                result.Clock.ToString("dd MMM yyyy", CultureInfo.InvariantCulture) + delta,
                "#78F0BD", result.Clock.ToString("HH:mm:ss", CultureInfo.InvariantCulture));
            Label("CheckId").Text = "Check ID  " + Reference();
            Label("Heading").Text = "Connection verified";
            Label("Intro").Text = "The MB20 responded. Last checked on this PC at " +
                result.ConfirmedUtc.ToLocalTime().ToString("HH:mm:ss", CultureInfo.InvariantCulture) + ".";
            Label("Fallback").Visibility = Visibility.Collapsed;
            after.Visibility = Visibility.Visible;
            Get<Border>("ReportPanel").Visibility = Visibility.Visible;
            ShowMonitorHint();
            if (!reported) Label("ReportHint").Text = ReportHelp;
        }

        private async Task ImportNames()
        {
            if (busy || !verified || imported || lifetime.IsCancellationRequested) return;
            timer.Stop();
            SetBusy(true);
            var hint = Label("RosterHint");
            var stop = lifetime.Token;
            var code = pairCode.Password.Trim();
            pairCode.Clear();
            bool sending = false;
            try
            {
                hint.Text = "Verifying your company…";
                var company = await roster.PreviewAsync(code, stop);
                stop.ThrowIfCancellationRequested();
                var target = Terminal.Parse(ip.Text.Trim(), Get<TextBox>("Port").Text, key.Password);
                hint.Text = "Reading the MB20 directory…";
                var people = await Task.Run(() => RosterReader.ReadAsync(target, stop), stop);
                stop.ThrowIfCancellationRequested();
                if (!view.IsVisible || MessageBox.Show(view,
                    "Send " + people.Length + " terminal IDs and names to\n" + company +
                    "?\n\nOnly send to your company. No profiles will be linked and attendance stays on the terminal.",
                    "Confirm company", MessageBoxButton.YesNo, MessageBoxImage.Question,
                    MessageBoxResult.No) != MessageBoxResult.Yes)
                {
                    hint.Text = "Cancelled. No names sent. Paste the code to try again.";
                    return;
                }
                stop.ThrowIfCancellationRequested();
                sending = true;
                hint.Text = "Sending one directory to Khaliduo…";
                await roster.UploadAsync(code, people, stop);
                imported = true;
                hint.Text = people.Length + " received. Refresh Fingerprints to review. No automatic links.";
                Get<Grid>("RosterForm").Visibility = Visibility.Collapsed;
            }
            catch (ImportIssue ex) { hint.Text = ex.Message; }
            catch (CheckFailure ex)
            {
                hint.Text = ex.Reason == Failure.Sdk ? "Install the ZKTeco driver on the HR computer." :
                    "Terminal read timed out. No names sent. Check the terminal and retry.";
            }
            catch (Exception)
            {
                hint.Text = sending ? "Receipt unavailable. Refresh Fingerprints before retrying." :
                    "Could not verify a complete directory. No names sent. Recheck the MB20.";
            }
            finally
            {
                if (!stop.IsCancellationRequested) { SetBusy(false); Schedule(true); }
            }
        }

        private async Task Confirm()
        {
            if (busy || !verified || !currentCheck.HasValue || reported) return;
            if (DateTime.UtcNow < nextReport)
            {
                Label("ReportHint").Text = "Please wait a moment before sending again.";
                return;
            }
            timer.Stop();
            string code = ticket.Password.Trim().ToLowerInvariant();
            SetBusy(true);
            Label("ReceiptState").Text = "Server confirmation · Sending";
            Label("ReportHint").Text = "Sending confirmation…";
            try
            {
                await reports.ConfirmAsync(currentCheck.Value, code, lifetime.Token);
                reported = true;
                Label("ReceiptState").Text = "Server confirmation · Received";
                Label("ReportHint").Text = "Khaliduo received check " + Reference() + ".";
                ticket.Clear();
            }
            catch (Exception ex)
            {
                var failure = ex as CheckFailure;
                var reason = failure == null ? Failure.Report : failure.Reason;
                Label("ReceiptState").Text = "Server confirmation · Not confirmed";
                if (reason == Failure.Rejected) ticket.Clear();
                if (reason == Failure.Busy) nextReport = DateTime.UtcNow.AddMinutes(1);
                Label("ReportHint").Text = Message(reason);
            }
            finally { SetBusy(false); Schedule(true); }
        }

        private static string Message(Failure reason)
        {
            switch (reason)
            {
                case Failure.Photo: return "Choose a clear photo of the upper QR or enter the address manually. The previous settings are unchanged.";
                case Failure.Storage: return "Connected, but Windows could not update the saved settings.";
                case Failure.Rejected: return "The code is invalid or expired. Request a new one on the download page.";
                case Failure.Busy: return "Khaliduo is busy. Try sending the confirmation in a minute.";
                case Failure.Report: return "No receipt yet. Check your internet connection and retry with the same code.";
                default: return "Check that this PC can reach the terminal and that the address matches its Ethernet settings.";
            }
        }

        public void Dispose()
        {
            timer.Stop();
            lifetime.Cancel();
            reports.Dispose();
            roster.Dispose();
            lifetime.Dispose();
        }
    }
}
