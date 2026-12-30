using Microsoft.Win32;
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Net.NetworkInformation;
using System.Threading;
using System.Windows;
using Forms = System.Windows.Forms;

namespace Khaliduo.HR
{
    // Own the Windows UI lifetime independently from terminal polling and updates.
    internal sealed class TrayHost : IDisposable
    {
        private const string ShowEvent = @"Local\Khaliduo.HR.ShowWindow.1";
        private readonly Window window;
        private readonly Application application = Application.Current;
        private readonly ConnectWindow controller;
        private readonly EventWaitHandle activate;
        private readonly RegisteredWaitHandle wait;
        private readonly Icon logo;
        private readonly Forms.NotifyIcon tray;
        private readonly Forms.ContextMenuStrip menu;
        private readonly Forms.ToolStripItem status;
        private bool quitting, disposed;

        internal TrayHost(Window window, ConnectWindow controller, string executable)
        {
            this.window = window;
            this.controller = controller;
            logo = Icon.ExtractAssociatedIcon(executable) ?? SystemIcons.Application;
            menu = new Forms.ContextMenuStrip();
            status = menu.Items.Add("Khaliduo HR");
            status.Enabled = false;
            menu.Items.Add("Open Khaliduo HR", null, (s, e) => Show());
            menu.Items.Add("Windows startup settings…", null, (s, e) => OpenStartupSettings());
            menu.Items.Add(new Forms.ToolStripSeparator());
            menu.Items.Add("Exit Khaliduo HR", null, (s, e) => Exit());
            tray = new Forms.NotifyIcon { Icon = logo, ContextMenuStrip = menu };
            tray.MouseClick += (s,e) => { if (e.Button == Forms.MouseButtons.Left) Show(); };
            controller.SummaryChanged += Refresh;
            Refresh();
            tray.Visible = true;
            window.Closing += Closing;
            window.StateChanged += OnStateChanged;
            application.SessionEnding += Ending;
            NetworkChange.NetworkAvailabilityChanged += NetworkAvailable;
            NetworkChange.NetworkAddressChanged += NetworkChanged;
            SystemEvents.PowerModeChanged += PowerChanged;
            activate = new EventWaitHandle(false, EventResetMode.AutoReset, ShowEvent);
            wait = ThreadPool.RegisterWaitForSingleObject(activate, (s, t) => Dispatch(Show), null, Timeout.Infinite, false);
        }

        internal static bool ActivatePrevious()
        {
            try { using (var signal = EventWaitHandle.OpenExisting(ShowEvent)) return signal.Set(); }
            catch (WaitHandleCannotBeOpenedException) { return false; }
            catch (UnauthorizedAccessException) { return false; }
        }

        private void Refresh()
        {
            if (disposed) return;
            status.Text = controller.Summary;
            string text = "Khaliduo HR · " + status.Text;
            tray.Text = text.Substring(0, Math.Min(text.Length, 63));
        }

        private void OpenStartupSettings()
        {
            try { Process.Start(new ProcessStartInfo("ms-settings:startupapps") { UseShellExecute = true }); }
            catch (Exception) { MessageBox.Show("Open Windows Settings → Apps → Startup.", "Khaliduo HR"); }
        }

        internal void Show()
        {
            if (quitting || disposed || controller.ExitingForUpdate) return;
            window.Show();
            if (window.WindowState == WindowState.Minimized) window.WindowState = WindowState.Normal;
            window.Activate();
        }

        private void Ending(object sender, SessionEndingCancelEventArgs e) { quitting = true; }

        private void Closing(object sender, CancelEventArgs e)
        {
            if (quitting || controller.ExitingForUpdate) return;
            e.Cancel = true;
            window.Hide();
        }

        private void OnStateChanged(object sender, EventArgs e)
        {
            if (window.WindowState == WindowState.Minimized) window.Hide();
        }

        internal void Exit()
        {
            quitting = true;
            window.Close();
        }

        private void Dispatch(Action action)
        {
            if (window.Dispatcher.HasShutdownStarted) return;
            window.Dispatcher.BeginInvoke(new Action(() => { if (!disposed && !quitting) action(); }));
        }

        private void NetworkAvailable(object sender, NetworkAvailabilityEventArgs e)
        {
            if (e.IsAvailable) Dispatch(controller.RecoverNetwork);
        }
        private void NetworkChanged(object sender, EventArgs e) { Dispatch(controller.RecoverNetwork); }
        private void PowerChanged(object sender, PowerModeChangedEventArgs e)
        {
            if (e.Mode == PowerModes.Resume) Dispatch(controller.RecoverNetwork);
        }

        public void Dispose()
        {
            if (disposed) return;
            disposed = true;
            wait.Unregister(null);
            activate.Dispose();
            NetworkChange.NetworkAvailabilityChanged -= NetworkAvailable;
            NetworkChange.NetworkAddressChanged -= NetworkChanged;
            SystemEvents.PowerModeChanged -= PowerChanged;
            application.SessionEnding -= Ending;
            window.Closing -= Closing;
            window.StateChanged -= OnStateChanged;
            controller.SummaryChanged -= Refresh;
            tray.Visible = false;
            tray.Dispose();
            menu.Dispose();
            logo.Dispose();
        }
    }
}
