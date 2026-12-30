namespace Khaliduo.HR
{
    // A support code contains only the stage and outcome, never the endpoint,
    // credentials, raw network response or an exception message.
    internal sealed class ConnectionIssue
    {
        internal readonly string Code, Title, Help;
        internal readonly bool CanTryDriver;

        private ConnectionIssue(string code, string title, string help, bool canTryDriver = false)
        {
            Code = code;
            Title = title;
            Help = help;
            CanTryDriver = canTryDriver;
        }

        internal static ConnectionIssue Explain(CheckFailure error)
        {
            switch (error.Reason)
            {
                case Failure.Settings:
                    return new ConnectionIssue("S1", "Check the settings", "Enter a private IPv4 address. Leave the Comm Key blank if it is zero.");
                case Failure.Key:
                    return new ConnectionIssue("K1", "Key requested", "The terminal requested authorization. Check PC Connection with your administrator. Do not guess a key.");
                case Failure.Model:
                    return new ConnectionIssue("M1", "Model unverified", "The device returned a time but did not identify itself as an MB20. Compare the address with Comm. → Ethernet.");
                case Failure.Refused:
                    return new ConnectionIssue("N2", "Connection refused", "The connection to TCP 4370 was refused. Compare the IP address and port with Comm. → Ethernet.");
                case Failure.Unreachable:
                    return new ConnectionIssue("N3", "No network route", "Windows cannot reach this address. Check the PC’s office network and the terminal’s Ethernet cable.");
                case Failure.Sdk:
                    return new ConnectionIssue("D1", "Driver unavailable", "The 32-bit ZKTeco Standalone SDK is unavailable. If the terminal key is zero, use Connect with the key blank.");
                case Failure.DriverConnect:
                    return new ConnectionIssue("D2", "Driver could not connect", "Check the address and port with Comm. → Ethernet. The driver did not confirm the reason.");
                case Failure.DriverKey:
                    return new ConnectionIssue("D3", "Driver setup failed", "The local driver could not apply the Comm Key. The terminal was not contacted.");
                case Failure.DriverTime:
                    return new ConnectionIssue("D4", "Clock unavailable", "The ZKTeco driver connected but could not read the terminal time.");
                case Failure.DriverName:
                    return new ConnectionIssue("D5", "Model unavailable", "The ZKTeco driver read the clock but could not read the device name.");
            }
            if (error.Stage == ReadStage.Driver)
                return new ConnectionIssue("D6", "Driver interrupted", "The ZKTeco driver did not finish this check. Try again after the current operation finishes.");
            if (error.Reason == Failure.Local)
                return new ConnectionIssue("L1", "Local check stopped", "Restart Khaliduo HR. If the problem continues, share the support code.");
            if (error.Stage == ReadStage.Opening)
                return error.Reason == Failure.Timeout
                    ? new ConnectionIssue("N1", "Connection timed out", "No TCP connection within 10 seconds. Check terminal power, Ethernet cable and office network access.")
                    : new ConnectionIssue("N4", "Network unavailable", "Check that this PC can reach the address under Comm. → Ethernet on TCP 4370.");
            string suffix = error.Reason == Failure.Timeout ? "1" : error.Reason == Failure.Protocol ? "2" : "3";
            string reason = suffix == "1" ? "No reply in time." : suffix == "2" ? "Unexpected reply." : "Connection interrupted.";
            if (error.Stage == ReadStage.Hello)
                return new ConnectionIssue("H" + suffix, "No terminal handshake", "TCP 4370 opened. " + reason + " Verify the terminal address.", true);
            if (error.Stage == ReadStage.Clock)
                return new ConnectionIssue("T" + suffix, "Clock unavailable", "The terminal responded but the time check failed. " + reason, true);
            return new ConnectionIssue("R" + suffix, "Model unavailable", "The terminal returned a clock reading. The model check failed. " + reason, true);
        }
    }
}
