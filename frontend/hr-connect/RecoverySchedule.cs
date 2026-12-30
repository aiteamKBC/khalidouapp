using System;

namespace Khaliduo.HR
{
    // One bounded range per completed tick. A rejected range might mean an empty
    // day or an unsupported call. Neither proves that history is complete.
    internal sealed class RecoverySchedule
    {
        private DateTime candidate, floor;
        private DateTime attemptedFrom;
        private DateTime attemptedUntil;
        private static readonly TimeSpan Overlap = TimeSpan.FromMinutes(2);

        internal void Blocked(DateTime start, DateTime end, DateTime clock)
        {
            if (end >= clock || start == attemptedFrom && clock < attemptedUntil) return;
            // Look past the gap once, newest first. Do not keep retransmitting
            // whole days when a driver keeps rejecting the same old request.
            attemptedFrom = start;
            attemptedUntil = clock.AddHours(6);
            candidate = clock.Date;
            floor = end.Date;
            if (floor < clock.Date.AddDays(-30)) floor = clock.Date.AddDays(-30);
        }

        internal bool Next(long through, DateTime clock, out DateTime from, out DateTime to)
        {
            if (candidate >= floor && candidate >= Punch.First && candidate <= clock)
            {
                from = candidate;
                to = from.AddDays(1) < clock ? from.AddDays(1) : clock;
                candidate = candidate.AddDays(-1);
                if (from < to) return false;
            }
            // Only the contiguous path advances the encrypted checkpoint.
            from = new DateTime(Math.Max(Punch.First.Ticks, through - Overlap.Ticks));
            to = from.AddDays(1) < clock ? from.AddDays(1) : clock;
            return true;
        }
    }
}
