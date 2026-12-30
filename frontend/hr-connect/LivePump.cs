using System;
using System.Runtime.InteropServices;

namespace Khaliduo.HR
{
    // Optional SDK capability. Runs on the same STA as the COM callbacks.
    internal sealed class LivePump
    {
        private bool unsupported;
        private bool draining;
        private bool busy;

        internal void Poll(object driver)
        {
            if (unsupported || busy) return;
            busy = true;
            try
            {
                dynamic sdk = driver;
                if (!draining && !sdk.ReadRTLog(1)) return;
                draining = true;
                // Do not let a busy reader starve the heartbeat or message loop.
                for (int remaining = 64; remaining > 0; remaining--)
                    if (!sdk.GetRTLog(1)) { draining = false; break; }
            }
            catch (Microsoft.CSharp.RuntimeBinder.RuntimeBinderException) { unsupported = true; }
            catch (COMException ex)
            {
                draining = false;
                if (ex.ErrorCode == unchecked((int)0x80020003) ||
                    ex.ErrorCode == unchecked((int)0x80020006)) unsupported = true;
            }
            finally { busy = false; }
        }
    }
}
