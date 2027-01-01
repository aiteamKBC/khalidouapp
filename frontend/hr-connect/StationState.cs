using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace Khaliduo.HR
{
    internal sealed class Punch
    {
        internal static readonly DateTime First = new DateTime(2026, 12, 30);
        internal const string Format = "yyyy-MM-dd'T'HH:mm:ss";
        public string number { get; set; }
        public string occurred_at { get; set; }
        public int kind { get; set; }

        internal static Punch Create(string number, DateTime when, int kind)
        {
            if (when < First || kind < 0 || kind > 255 ||
                !Regex.IsMatch(number ?? "", @"\A[a-zA-Z0-9_-]{1,32}\z")) return null;
            return new Punch { number = number, occurred_at = when.ToString(Format, CultureInfo.InvariantCulture), kind = kind };
        }
        internal string Key() { return number + "|" + occurred_at + "|" + kind; }
    }

    internal sealed class StationState
    {
        public string Token { get; set; }
        public string Tag { get; set; }
        // Local-only. Prevent a roaming laptop contacting an unrelated host at the same IP.
        public string LinkHint { get; set; }
        public string Number { get; set; }
        public long Expires { get; set; }
        public long Through { get; set; }
        public bool RecoveryIssued { get; set; }
        public CapabilityReport Review12 { get; set; }
        public int Count { get; set; }
        // Last server-confirmed directory only. Build 7 has no digest and refreshes at startup.
        public string DirectoryDigest { get; set; }
        public List<Punch> Pending { get; set; }
        public Registration[] DirectoryBatch { get; set; }
        public string BatchId { get; set; }

        public StationState() { Pending = new List<Punch>(); }
        internal bool Approved { get { return String.IsNullOrEmpty(Number); } }

        internal bool Add(Punch[] items, long through)
        {
            var keys = new HashSet<string>(Pending.Select(p => p.Key()));
            var fresh = items.Where(p => keys.Add(p.Key())).ToList();
            if (Pending.Count + fresh.Count > 20000) throw new IOException("Local queue full");
            Pending.AddRange(fresh);
            if (through <= Through) return fresh.Count > 0;
            Through = through;
            return true;
        }
    }

    // One encrypted checkpoint holds approval and the outbound queue. A cursor can
    // never get ahead of a durable batch. No grant, names or punch logs in diagnostics.
    internal sealed class StationStore
    {
        private readonly string path;
        internal StationStore(string path) { this.path = path; }
        private static JavaScriptSerializer Json()
        {
            return new JavaScriptSerializer { MaxJsonLength = 8388608, RecursionLimit = 8 };
        }
        internal StationState Load()
        {
            if (!File.Exists(path)) return null;
            var bytes = ProtectedData.Unprotect(File.ReadAllBytes(path), null, DataProtectionScope.CurrentUser);
            try
            {
                var state = Json().Deserialize<StationState>(Encoding.UTF8.GetString(bytes));
                if (state == null || !ValidTag(state.Token) || !ValidTag(state.Tag) || state.Pending == null ||
                    (!state.Approved && !Regex.IsMatch(state.Number, @"\A[0-9]{10}\z"))) throw new InvalidDataException();
                return state;
            }
            finally { Array.Clear(bytes, 0, bytes.Length); }
        }

        internal static bool ValidTag(string value)
        {
            return Regex.IsMatch(value ?? "", @"\A[a-f0-9]{64}\z");
        }

        internal void Save(StationState state)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            var plain = Encoding.UTF8.GetBytes(Json().Serialize(state));
            byte[] encrypted;
            try { encrypted = ProtectedData.Protect(plain, null, DataProtectionScope.CurrentUser); }
            finally { Array.Clear(plain, 0, plain.Length); }
            var stage = path + "." + Guid.NewGuid().ToString("N");
            try
            {
                using (var stream = new FileStream(stage, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    stream.Write(encrypted, 0, encrypted.Length);
                    stream.Flush(true);
                }
                if (File.Exists(path)) File.Replace(stage, path, null);
                else File.Move(stage, path);
            }
            finally { if (File.Exists(stage)) File.Delete(stage); }
        }

        internal void Clear() { if (File.Exists(path)) File.Delete(path); }
    }
}
