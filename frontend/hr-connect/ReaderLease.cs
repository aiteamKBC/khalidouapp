using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Net.Http;

namespace Khaliduo.HR
{
    internal sealed class LostReader : Exception { }
    internal sealed class WrongPilot : Exception { }

    // Session-only. Conservatively measure from before the request, including
    // a suspended PC or a backwards clock step. The server fences every write.
    internal sealed class ReaderLease
    {
        private readonly Stopwatch elapsed = Stopwatch.StartNew();
        private readonly DateTime start = DateTime.UtcNow;
        internal string Id { get; private set; }
        internal string Proof { get; private set; }
        internal bool Backup { get; private set; }
        internal bool NeedsDirectory { get; private set; }
        internal static bool Safe(double seconds, double wall)
        {
            return seconds >= 0 && seconds < 85 && wall >= 0 && wall < 85;
        }
        private double Wall { get { return (DateTime.UtcNow - start).TotalSeconds; } }
        internal bool Valid { get { return Id != null && Safe(elapsed.Elapsed.TotalSeconds, Wall); } }
        internal bool Renew { get { return elapsed.Elapsed.TotalSeconds >= 50 || Wall >= 50; } }

        internal bool Parse(Dictionary<string,object> data, ReaderLease prior, StationState state, StationReceipts receipts, string pilotPermit)
        {
            if (object.Equals(data["granted"], false)) return false;
            Guid id;
            if (!object.Equals(data["granted"], true) || !object.Equals(data["seconds"], 105) ||
                !(data["backup"] is bool) || !(data["needs_directory"] is bool) ||
                !Guid.TryParseExact(data["lease_id"] as string, "D", out id) || id == Guid.Empty)
                throw new HttpRequestException();
            Id = id.ToString();
            Backup = (bool)data["backup"];
            NeedsDirectory = (bool)data["needs_directory"];
            if (prior != null)
            {
                if (!prior.Valid || prior.Id != Id || prior.Backup != Backup) throw new LostReader();
                Proof = prior.Proof;
            }
            else
            {
                var proof = Backup ? data["backup_proof"] as string : AttendanceRecovery.Proof(state);
                if (new AttendanceRecovery(proof, state.Tag, pilotPermit).Enabled) Proof = proof;
                else if (Backup) throw new WrongPilot();
                receipts.Restore(data["receipts"]);
            }
            if (!Valid) throw new LostReader();
            return true;
        }
    }
}
