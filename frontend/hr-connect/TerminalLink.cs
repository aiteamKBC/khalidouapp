using System;
using System.Runtime.InteropServices;
using System.Security.Cryptography;

namespace Khaliduo.HR
{
    internal static class TerminalLink
    {
        // Resolve just the preconfigured IPv4 endpoint on the local link.
        // This is a roaming guard, never a substitute for MB20 serial verification.
        [DllImport("iphlpapi.dll", ExactSpelling = true)]
        private static extern int SendARP(uint destination, uint source, [Out] byte[] address, ref uint size);

        internal static string Hint(Terminal device)
        {
            var address = new byte[8];
            uint size = (uint)address.Length;
            uint ip = BitConverter.ToUInt32(device.Address.GetAddressBytes(), 0);
            if (SendARP(ip, 0, address, ref size) != 0 || size != 6) return null;
            using (var sha = SHA256.Create())
                return Convert.ToBase64String(sha.ComputeHash(address, 0, 6));
        }

        internal static bool Matches(string expected, string found)
        {
            return found != null && String.Equals(expected, found, StringComparison.Ordinal);
        }
    }
}
