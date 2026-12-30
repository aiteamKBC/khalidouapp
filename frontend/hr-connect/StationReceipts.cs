using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace Khaliduo.HR
{
    // Session-local, token-bound acknowledgements. Never log or persist the MACs.
    internal sealed class StationReceipts
    {
        private readonly HashSet<string> known = new HashSet<string>(StringComparer.Ordinal);
        private readonly Queue<string> order = new Queue<string>();
        private const int Max = 4000;

        internal void Restore(object value)
        {
            var hashes = value as System.Collections.ArrayList;
            if (hashes == null || hashes.Count > Max) throw new HttpRequestException();
            for (int i = hashes.Count - 1; i >= 0; --i)
            {
                var hash = hashes[i] as string;
                if (hash == null || !Regex.IsMatch(hash, @"\A[0-9a-f]{32}\z")) throw new HttpRequestException();
                Remember(hash);
            }
        }

        internal static string Digest(string token, Punch p)
        {
            using (var mac = new HMACSHA256(Encoding.UTF8.GetBytes(token)))
                return BitConverter.ToString(mac.ComputeHash(Encoding.UTF8.GetBytes(p.Key())), 0, 16)
                    .Replace("-", "").ToLowerInvariant();
        }

        internal void Remember(string digest)
        {
            if (!known.Add(digest)) return;
            order.Enqueue(digest);
            if (order.Count > Max) known.Remove(order.Dequeue());
        }

        internal bool Has(string token, Punch p)
        {
            return known.Count != 0 && known.Contains(Digest(token, p));
        }
    }
}
