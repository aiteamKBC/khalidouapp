using System;
using System.Globalization;
using System.IO;
using System.Security.Cryptography;
using System.Text;

namespace Khaliduo.HR
{
    internal sealed class LocalProfile
    {
        private readonly string path;
        internal string StationPath { get { return path + ".station"; } }
        internal LocalProfile(string path) { this.path = path; }

        internal static LocalProfile ForUser()
        {
            return new LocalProfile(Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "KhaliduoHR", "terminal.v1"));
        }

        internal void Save(Terminal terminal, bool monitor = false, bool driver = false)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            var data = Encoding.ASCII.GetBytes(terminal.Address.ToString() + "|" +
                terminal.Port.ToString(CultureInfo.InvariantCulture) + "|" +
                terminal.CommKey.ToString(CultureInfo.InvariantCulture) + "|" +
                (monitor ? (driver ? "driver" : "direct") : "off"));
            var encrypted = ProtectedData.Protect(data, null, DataProtectionScope.CurrentUser);
            Array.Clear(data, 0, data.Length);
            var staged = path + "." + Guid.NewGuid().ToString("N");
            try
            {
                using (var file = new FileStream(staged, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    file.Write(encrypted, 0, encrypted.Length);
                    file.Flush(true);
                }
                if (File.Exists(path)) File.Replace(staged, path, null);
                else File.Move(staged, path);
            }
            finally { if (File.Exists(staged)) File.Delete(staged); }
        }

        internal void Forget()
        {
            try { File.Delete(path); }
            catch (DirectoryNotFoundException) { }
        }

        internal Terminal Load()
        {
            bool monitor, driver;
            return Load(out monitor, out driver);
        }

        internal Terminal Load(out bool monitor, out bool driver)
        {
            monitor = driver = false;
            var file = new FileInfo(path);
            if (!file.Exists) return null;
            if (file.Length > 4096) throw new CheckFailure(Failure.Storage);
            var data = ProtectedData.Unprotect(File.ReadAllBytes(path), null, DataProtectionScope.CurrentUser);
            var fields = Encoding.ASCII.GetString(data).Split('|');
            Array.Clear(data, 0, data.Length);
            if (fields.Length == 4)
            {
                if (fields[3] != "off" && fields[3] != "driver" && fields[3] != "direct")
                    throw new CheckFailure(Failure.Storage);
                monitor = fields[3] != "off";
                driver = fields[3] == "driver";
            }
            else if (fields.Length != 3) throw new CheckFailure(Failure.Storage);
            return Terminal.Parse(fields[0], fields[1], fields[2]);
        }
    }
}
