using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;

namespace Khaliduo.HR
{
    // Optional, machine-local driver for the isolated x86 reader only. The
    // installer does not download, install or register any native libraries.
    internal sealed class PrivateSdk : IDisposable
    {
        private static readonly string DirectoryPath = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "KhaliduoHR", "SDK-6.2.4.11");

        // ZKTeco/Standalone-SDK 5d490fea35a9f8548feb7c739a10e86bc8ce8944,
        // 32-bit sdk directory plus our registration-free COM manifest.
        private static readonly Dictionary<string, string> Pins = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            { "commpro.dll", "4D574B6268A7F8478B189DE83D66A2467FB65CDDA60113D75AA8F236A34B10FD" },
            { "comms.dll", "CBB6B257D89D787662B0BB1D94FB63B19D26681095D771229BE68A426C53C2FF" },
            { "local.manifest", "7D91CA6504FAA64756E01A178F1A0F06C91129EC5AC7AA72350A4CC520150105" },
            { "plcommpro.dll", "042855E5409AD48F399FDB0B0FD50F737FAD04F31A21205E2A61087AE8117DF2" },
            { "plcomms.dll", "2FEA08225EDB6169138DEA938E7D8AEBD88D54BA7A4767D4076ABF70C879EFC4" },
            { "plrscagent.dll", "BA0DD7B6A7684F698CA120AA7F1DADF5C063C21929B05ACC7A052766DAC2755C" },
            { "plrscomm.dll", "3A984350C94A68385FE4864A0F872D89B5D8A07AA1EF4DD5F378E6643D4835F6" },
            { "pltcpcomm.dll", "D7AF6D2B1C64E0B2D9DC366D5ECD4F92F85D06DE51102903F3886087C4F5D2C7" },
            { "rscagent.dll", "F4C4DAE04630CDB0117192BFEF300A9553AB00964EA804BABFDC9BEA1C6764DE" },
            { "rscomm.dll", "12D4393AD481DD70C7B0B12E4021952C8AD51624059C9D5F421707D865595429" },
            { "tcpcomm.dll", "1A082E01885E3CA67C858BCFBABF5191CC5B85B77E374EDC5596478AF2D53167" },
            { "usbcomm.dll", "0F523F2333D2E01CBBBA31544BF2A2D3A57E1D9AD5642D2F47F1B1D5D53A6D89" },
            { "zkemkeeper.dll", "134D58586597746C788C37997D0FF64056BFAC97E6CC73CA29A5A004ECCD47B5" },
            { "zkemsdk.dll", "0C94035AA1A50F83069E77D8D9EE393A1E40F4E81824BCBB20AE775D8E587A40" },
        };

        private readonly List<FileStream> held = new List<FileStream>();
        private IntPtr context, directory;
        private UIntPtr cookie;

        private PrivateSdk() { }

        internal static bool Present()
        {
            return File.Exists(Path.Combine(DirectoryPath, "local.manifest"));
        }

        // Open and pin every input before native loading. Keep handles open
        // without write/delete sharing for the lifetime of the worker.
        private void Verify(string path)
        {
            var root = new DirectoryInfo(path);
            if ((root.Attributes & FileAttributes.ReparsePoint) != 0 ||
                (root.Parent.Attributes & FileAttributes.ReparsePoint) != 0)
                throw new InvalidDataException();
            var files = root.GetFileSystemInfos();
            if (files.Length != Pins.Count) throw new InvalidDataException();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            using (var sha = SHA256.Create())
            {
                foreach (var file in files)
                {
                    string pin;
                    if ((file.Attributes & (FileAttributes.Directory | FileAttributes.ReparsePoint)) != 0 ||
                        !Pins.TryGetValue(file.Name, out pin) || !seen.Add(file.Name))
                        throw new InvalidDataException();
                    var stream = File.Open(file.FullName, FileMode.Open, FileAccess.Read, FileShare.Read);
                    held.Add(stream);
                    if (stream.Length > 1024 * 1024 ||
                        BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "") != pin)
                        throw new InvalidDataException();
                }
            }
        }

        internal static bool ValidPackage(string path)
        {
            try
            {
                using (var sdk = new PrivateSdk()) sdk.Verify(path);
                return true;
            }
            catch (InvalidDataException) { return false; }
            catch (IOException) { return false; }
            catch (UnauthorizedAccessException) { return false; }
        }

        // Only called inside the short-lived driver process on its STA thread.
        internal static PrivateSdk Open()
        {
            var sdk = new PrivateSdk();
            try
            {
                sdk.Verify(DirectoryPath);
                const uint System32AndUserDirectories = 0x800 | 0x400;
                if (!SetDefaultDllDirectories(System32AndUserDirectories)) throw new InvalidDataException();
                sdk.directory = AddDllDirectory(DirectoryPath);
                if (sdk.directory == IntPtr.Zero) throw new InvalidDataException();
                var info = new ActivationContext {
                    Size = (uint)Marshal.SizeOf(typeof(ActivationContext)), Flags = 4,
                    Source = Path.Combine(DirectoryPath, "local.manifest"),
                    AssemblyDirectory = DirectoryPath
                };
                sdk.context = CreateActCtxW(ref info);
                if (sdk.context == new IntPtr(-1) || !ActivateActCtx(sdk.context, out sdk.cookie))
                    throw new InvalidDataException();
                return sdk;
            }
            catch { sdk.Dispose(); throw; }
        }

        public void Dispose()
        {
            if (cookie != UIntPtr.Zero) DeactivateActCtx(0, cookie);
            if (context != IntPtr.Zero && context != new IntPtr(-1)) ReleaseActCtx(context);
            if (directory != IntPtr.Zero) RemoveDllDirectory(directory);
            cookie = UIntPtr.Zero;
            context = directory = IntPtr.Zero;
            foreach (var handle in held) handle.Dispose();
            held.Clear();
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct ActivationContext
        {
            internal uint Size, Flags;
            internal string Source;
            internal ushort Architecture, Language;
            internal string AssemblyDirectory;
            internal IntPtr Resource;
            internal string Application;
            internal IntPtr Module;
        }

        [DllImport("kernel32.dll", ExactSpelling = true)]
        private static extern bool SetDefaultDllDirectories(uint flags);
        [DllImport("kernel32.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
        private static extern IntPtr AddDllDirectory(string path);
        [DllImport("kernel32.dll", ExactSpelling = true)]
        private static extern bool RemoveDllDirectory(IntPtr entry);
        [DllImport("kernel32.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
        private static extern IntPtr CreateActCtxW(ref ActivationContext info);
        [DllImport("kernel32.dll", ExactSpelling = true)]
        private static extern bool ActivateActCtx(IntPtr handle, out UIntPtr cookie);
        [DllImport("kernel32.dll", ExactSpelling = true)]
        private static extern bool DeactivateActCtx(uint flags, UIntPtr cookie);
        [DllImport("kernel32.dll", ExactSpelling = true)]
        private static extern void ReleaseActCtx(IntPtr handle);
    }
}
