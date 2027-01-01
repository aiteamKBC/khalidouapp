using System;
using System.IO;
using System.Net;
using System.Reflection;
using System.Threading;
using System.Windows;
using System.Windows.Markup;
using System.Windows.Media.Imaging;

[assembly: AssemblyTitle("Khaliduo HR")]
[assembly: AssemblyCompany("Kent Consultancy")]
[assembly: AssemblyProduct("Khaliduo HR")]
[assembly: AssemblyVersion("1.0.1.14")]
[assembly: AssemblyFileVersion("1.0.1.14")]
[assembly: AssemblyInformationalVersion("1.0.1")]
[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8")]

namespace Khaliduo.HR
{
    internal static class Program
    {
        internal const string Version = "1.0.1";

        internal static void Bootstrap()
        {
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            AppDomain.CurrentDomain.AssemblyResolve += (sender, args) =>
            {
                if (new AssemblyName(args.Name).Name != "zxing") return null;
                using (var stream = Resource("zxing.dll"))
                using (var bytes = new MemoryStream())
                {
                    stream.CopyTo(bytes);
                    return Assembly.Load(bytes.ToArray());
                }
            };
        }

        private static Stream Resource(string name)
        {
            return typeof(Program).Assembly.GetManifestResourceStream(name);
        }

        internal static Window Window()
        {
            using (var stream = Resource("Window.xaml"))
            using (var logo = Resource("logo.png"))
            {
                var view = (Window)XamlReader.Load(stream);
                var bitmap = BitmapFrame.Create(logo, BitmapCreateOptions.None, BitmapCacheOption.OnLoad);
                ((System.Windows.Controls.Image)view.FindName("Brand")).Source = bitmap;
                view.Icon = bitmap;
                view.MaxHeight = Math.Max(480, SystemParameters.WorkArea.Height);
                return view;
            }
        }

        [STAThread]
        private static int Main(string[] args)
        {
            Bootstrap();
            if (args.Length == 1 && args[0] == "--vendor") return VendorReader.Run();
            if (args.Length == 1 && (args[0] == "--identify" || args[0] == "--station"))
                return Console.IsInputRedirected && Console.IsOutputRedirected ? VendorReader.Run(args[0]) : 7;
            bool owns;
            using (var single = new Mutex(true, @"Local\Khaliduo.HR.Terminal.1", out owns))
            {
                if (!owns)
                {
                    if (Array.IndexOf(args, "--tray") < 0 && !TrayHost.ActivatePrevious())
                        MessageBox.Show("Khaliduo HR is already open. Check the icon next to the clock.", "Khaliduo HR");
                    return 0;
                }
                try
                {
                    var app = new Application();
                    var window = Window();
                    using (var controller = new ConnectWindow(window, LocalProfile.ForUser()))
                    {
                        var assembly = Assembly.GetExecutingAssembly();
                        var installed = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                            "Programs", "Khaliduo HR", "KhaliduoHR.exe");
                        if (string.Equals(assembly.Location, installed, StringComparison.OrdinalIgnoreCase))
                        {
                            string mode = args.Length > 0 ? args[0] : "";
                            app.MainWindow = window;
                            app.ShutdownMode = ShutdownMode.OnMainWindowClose;
                            using (var tray = new TrayHost(window, controller, installed))
                            {
                                app.Dispatcher.BeginInvoke(new Action(() =>
                                {
                                    if (Array.IndexOf(args, "--tray") < 0) tray.Show();
                                    controller.StartUpdates(installed, assembly.GetName().Version, mode);
                                }));
                                return app.Run();
                            }
                        }
                        return app.Run(window);
                    }
                }
                catch (Exception)
                {
                    MessageBox.Show("Unable to start. Check that .NET Framework 4.8 is installed.", "Khaliduo HR");
                    return 1;
                }
                finally { single.ReleaseMutex(); }
            }
        }
    }
}
