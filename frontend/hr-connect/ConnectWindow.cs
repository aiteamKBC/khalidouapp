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
        private readonly CancellationTokenSource lifetime = new CancellationTokenSource();
        private Guid? currentCheck;
        private bool busy, reported, suppress;
        private DateTime nextReport;
        private const string Initial = "اختار صورة الكود أو اكتب عنوان الماكينة، وبعدها اضغط Connect.";
        private const string ReportHelp = "بعد نجاح الاتصال، حط الكود المؤقت من صفحة التحميل بحساب الأدمن.";

        private T Get<T>(string name) where T : FrameworkElement { return (T)view.FindName(name); }
        private TextBlock Label(string name) { return Get<TextBlock>(name); }
        private Button Button(string name) { return Get<Button>(name); }

        internal ConnectWindow(Window window, LocalProfile profile)
        {
            this.view = window;
            this.profile = profile;
            ip = Get<TextBox>("Ip");
            key = Get<PasswordBox>("Key");
            ticket = Get<PasswordBox>("Ticket");
            monitor = Get<CheckBox>("Monitor");
            remember = Get<CheckBox>("Remember");
            ip.TextChanged += (s, e) => Reset();
            key.PasswordChanged += (s, e) => Reset();
            monitor.Checked += (s, e) => Schedule(true);
            monitor.Unchecked += (s, e) => timer.Stop();
            Button("Photo").Click += async (s, e) => await Photo();
            Button("Connect").Click += async (s, e) => await Connect(false);
            Button("Forget").Click += (s, e) => Forget();
            Button("Send").Click += async (s, e) => await Confirm();
            ticket.GotKeyboardFocus += (s, e) => Button("Connect").IsDefault = false;
            ticket.LostKeyboardFocus += (s, e) => Button("Connect").IsDefault = true;
            ticket.KeyDown += async (s, e) =>
            {
                if (e.Key == System.Windows.Input.Key.Enter) { e.Handled = true; await Confirm(); }
            };
            timer.Tick += async (s, e) =>
            {
                timer.Stop();
                if (!busy && monitor.IsChecked == true) await Connect(true);
            };
            Reset();
            try
            {
                var saved = profile.Load();
                if (saved != null) Populate(saved, "الإعدادات محفوظة. اضغط Connect لإعادة الاختبار.");
            }
            catch (Exception) { Label("Notice").Text = Message(Failure.Storage); }
        }

        private void SetBusy(bool value)
        {
            busy = value;
            Get<StackPanel>("Form").IsEnabled = !value;
            Button("Connect").IsEnabled = Button("Forget").IsEnabled = !value;
            monitor.IsEnabled = !value && (currentCheck.HasValue || monitor.IsChecked == true);
            Get<Grid>("ReportForm").IsEnabled = !value && currentCheck.HasValue && !reported;
        }

        private void Schedule(bool success)
        {
            timer.Stop();
            var delay = schedule.Next(success);
            if (monitor.IsChecked != true || lifetime.IsCancellationRequested) return;
            timer.Interval = delay;
            timer.Start();
            if (!success) Label("Notice").Text = "إعادة الفحص بعد " + (int)delay.TotalMinutes + " دقيقة.";
        }

        private void Status(string title, string detail, string color, string time)
        {
            Label("State").Text = title;
            Label("Detail").Text = detail;
            Label("DeviceTime").Text = time;
            Label("DeviceTime").Visibility = time == "" ? Visibility.Collapsed : Visibility.Visible;
            Get<Path>("Ridgelines").Stroke = (Brush)new BrushConverter().ConvertFromString(color);
        }

        private void Reset()
        {
            if (suppress) return;
            monitor.IsChecked = false;
            schedule.Next(true);
            currentCheck = null;
            reported = false;
            ticket.Clear();
            Label("CheckId").Text = Label("Notice").Text = "";
            Label("ReportHint").Text = ReportHelp;
            Label("PhotoHint").Text = "الصورة بتتقرأ على الكمبيوتر فقط.";
            Status("في انتظار الاتصال", Initial, "#BCAEDD", "");
            SetBusy(false);
        }

        private void Populate(Terminal device, string hint)
        {
            suppress = true;
            ip.Text = device.Address.ToString();
            key.Password = device.CommKey == 0 ? "" : device.CommKey.ToString(CultureInfo.InvariantCulture);
            suppress = false;
            Reset();
            Label("PhotoHint").Text = hint;
        }

        private void Forget()
        {
            if (busy) return;
            ip.Clear();
            key.Clear();
            Reset();
            try
            {
                profile.Forget();
                Label("PhotoHint").Text = "تم مسح إعدادات الاتصال من حساب ويندوز ده.";
            }
            catch (Exception) { Label("Notice").Text = "تعذّر مسح الإعدادات المحفوظة. راجع صلاحيات ويندوز."; }
        }

        private async Task Photo()
        {
            if (busy) return;
            var picker = new OpenFileDialog {
                Title = "Scan to connect", Filter = "QR photo|*.jpg;*.jpeg;*.png",
                Multiselect = false, CheckFileExists = true, DereferenceLinks = false
            };
            timer.Stop();
            if (picker.ShowDialog(view) != true) { Schedule(true); return; }
            Reset();
            ip.Clear();
            key.Clear();
            string path = picker.FileName;
            SetBusy(true);
            try
            {
                Label("PhotoHint").Text = "جاري قراءة الكود على الكمبيوتر…";
                var device = await Task.Run(() => PhotoReader.FromFile(path));
                Populate(device, "الكود اتقرأ. راجع العنوان والمفتاح قبل الاتصال.");
            }
            catch (Exception) { Label("PhotoHint").Text = Message(Failure.Photo); }
            finally { SetBusy(false); }
        }

        private async Task Connect(bool automatic)
        {
            if (busy || lifetime.IsCancellationRequested) return;
            timer.Stop();
            bool success = false;
            SetBusy(true);
            Label("Notice").Text = "";
            if (!automatic)
            {
                currentCheck = null;
                reported = false;
                ticket.Clear();
                Label("CheckId").Text = "";
                Label("ReportHint").Text = ReportHelp;
                Button("Connect").Content = "جاري الاتصال…";
                Status("جاري الاتصال", "بنتحقق من رد ماكينة الحضور.", "#F4BEDB", "");
            }
            try
            {
                var device = Terminal.Parse(ip.Text.Trim(), Get<TextBox>("Port").Text, key.Password);
                var result = await TerminalReader.ReadAsync(device, lifetime.Token);
                Present(result);
                success = true;
                if (!automatic)
                {
                    try
                    {
                        if (remember.IsChecked == true) profile.Save(device);
                        else profile.Forget();
                    }
                    catch (Exception) { Label("Notice").Text = Message(Failure.Storage); }
                }
            }
            catch (Exception ex)
            {
                var failure = ex as CheckFailure;
                var reason = failure == null ? Failure.Network : failure.Reason;
                if (reason == Failure.Key || reason == Failure.Sdk || reason == Failure.Settings)
                    monitor.IsChecked = false;
                Status("تعذّر الاتصال", Message(reason), "#FFB896", "");
                if (currentCheck.HasValue) Label("CheckId").Text = "Last check  " + Reference();
            }
            finally
            {
                Button("Connect").Content = "Connect";
                SetBusy(false);
                Schedule(success);
            }
        }

        private string Reference() { return currentCheck.Value.ToString("N").Substring(0, 8).ToUpperInvariant(); }

        internal void Present(ProbeResult result)
        {
            if (!currentCheck.HasValue) currentCheck = result.CheckId;
            string delta = Math.Abs((result.Clock - DateTime.Now).TotalMinutes) >= 5
                ? "\nراجع فرق الوقت بين الماكينة والكمبيوتر." : "";
            Status("نجح الاتصال", "وقت الماكينة  ·  " + result.Model + "\n" +
                result.Clock.ToString("dd / MM / yyyy", CultureInfo.InvariantCulture) + delta,
                "#78F0BD", result.Clock.ToString("HH:mm:ss", CultureInfo.InvariantCulture));
            Label("CheckId").Text = "Check  " + Reference();
            if (!reported) Label("ReportHint").Text = "ابعت رقم الاختبار وإصدار البرنامج فقط بكود صفحة التحميل.";
            SetBusy(false);
        }

        private async Task Confirm()
        {
            if (busy || !currentCheck.HasValue || reported) return;
            if (DateTime.UtcNow < nextReport)
            {
                Label("ReportHint").Text = "استنى شوية قبل إعادة الإرسال.";
                return;
            }
            timer.Stop();
            string code = ticket.Password.Trim().ToLowerInvariant();
            SetBusy(true);
            Label("ReportHint").Text = "جاري إرسال تأكيد الاتصال…";
            try
            {
                await reports.ConfirmAsync(currentCheck.Value, code, lifetime.Token);
                reported = true;
                Label("ReportHint").Text = "خالديو استلم تأكيد الاختبار رقم " + Reference();
                ticket.Clear();
            }
            catch (Exception ex)
            {
                var failure = ex as CheckFailure;
                var reason = failure == null ? Failure.Report : failure.Reason;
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
                case Failure.Settings: return "راجع عنوان الشبكة الداخلية ومفتاح الاتصال المكوّن من ٦ أرقام بالكتير.";
                case Failure.Photo: return "اختار صورة واضحة للكود العلوي فقط، أو اكتب الإعدادات يدويًا.";
                case Failure.Protocol: return "في رد على الشبكة لكن بيانات الماكينة غير مؤكدة. راجع العنوان والموديل.";
                case Failure.Timeout: return "الماكينة اتأخرت في الرد. راجع الكابل وجرب تاني.";
                case Failure.Sdk: return "المفتاح غير صفري. يلزم تثبيت ZKTeco Standalone SDK لإصدار ويندوز ٣٢ بت.";
                case Failure.Key: return "راجع مفتاح الاتصال في قائمة PC Connection وإعدادات الشبكة.";
                case Failure.Storage: return "تعذّر تحديث الإعدادات المحفوظة. راجع صلاحيات ويندوز.";
                case Failure.Rejected: return "راجع كود خالديو أو اطلب كود جديد من الأدمن.";
                case Failure.Busy: return "السيرفر مشغول. حاول إرسال التأكيد بعد دقيقة.";
                case Failure.Report: return "تعذّر تأكيد الاستلام. راجع الإنترنت وأعد إرسال التأكيد بنفس الكود.";
                default: return "راجع الكابل وعنوان الماكينة، واتأكد إن الكمبيوتر يقدر يوصل لها على الشبكة.";
            }
        }

        public void Dispose()
        {
            timer.Stop();
            lifetime.Cancel();
            reports.Dispose();
            lifetime.Dispose();
        }
    }
}
