using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography.X509Certificates;

namespace Khaliduo.HR
{
    internal static class ReleaseTrust
    {
        [StructLayout(LayoutKind.Sequential)]
        private struct TrustFile
        {
            public uint Size;
            public IntPtr Path, Handle, KnownSubject;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct TrustData
        {
            public uint Size;
            public IntPtr Policy, Client;
            public uint UI, Revocation, Choice;
            public IntPtr File;
            public uint Action;
            public IntPtr State, URL;
            public uint Flags, Context;
            public IntPtr Settings;
        }

        [DllImport("wintrust.dll", ExactSpelling = true)]
        [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
        private static extern int WinVerifyTrust(IntPtr window, ref Guid policy, ref TrustData data);

        private static bool Trusted(string path)
        {
            // WINTRUST_ACTION_GENERIC_VERIFY_V2, no UI or online certificate downloads.
            Guid policy = new Guid("00AAC56B-CD44-11D0-8CC2-00C04FC295EE");
            var file = new TrustFile { Size = (uint)Marshal.SizeOf(typeof(TrustFile)) };
            var data = new TrustData { Size = (uint)Marshal.SizeOf(typeof(TrustData)), UI = 2, Choice = 1, Flags = 0x1000 };
            try
            {
                file.Path = Marshal.StringToCoTaskMemUni(path);
                data.File = Marshal.AllocHGlobal((int)file.Size);
                Marshal.StructureToPtr(file, data.File, false);
                return WinVerifyTrust(new IntPtr(-1), ref policy, ref data) == 0;
            }
            finally
            {
                Marshal.FreeHGlobal(data.File);
                Marshal.FreeCoTaskMem(file.Path);
            }
        }

        // The caller holds the installer read-only through validation and launch.
        internal static Version InstallerVersion(string installer, string application)
        {
            if (!Trusted(application)) throw new System.Security.SecurityException("Check installed publisher trust");
            if (!Trusted(installer)) throw new InvalidDataException("trust");
            using (var installed = X509Certificate.CreateFromSignedFile(application))
            using (var candidate = X509Certificate.CreateFromSignedFile(installer))
                if (!installed.GetRawCertData().SequenceEqual(candidate.GetRawCertData()))
                    throw new InvalidDataException("publisher");
            var info = FileVersionInfo.GetVersionInfo(installer);
            var version = new Version(info.FileMajorPart, info.FileMinorPart, info.FileBuildPart, info.FilePrivatePart);
            if (info.ProductName != "Khaliduo HR" || info.FileDescription != "Khaliduo HR installer" ||
                info.CompanyName != "Kent Consultancy" || version.ToString() != info.FileVersion)
                throw new InvalidDataException("product");
            return version;
        }
    }
}
