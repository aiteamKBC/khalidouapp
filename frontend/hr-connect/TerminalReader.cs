using System;
using System.IO;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace Khaliduo.HR
{
    // Only the four operations used to identify the terminal are available.
    // One short-lived TCP session per check. No disable, set, enroll, or log commands.
    internal sealed class TerminalReader
    {
        private enum Op : ushort { Hello = 1000, Model = 11, Clock = 201, Goodbye = 1001 }
        private const ushort Ok = 2000, NeedKey = 2005;
        private const uint Magic = 0x72825050;
        private readonly Stream stream;
        private readonly CancellationToken token;
        private ushort session, sequence;
        private ReadStage stage = ReadStage.Opening;
        private static readonly byte[] ModelQuery = Encoding.ASCII.GetBytes("~DeviceName\0");

        internal TerminalReader(Stream stream, CancellationToken token)
        {
            this.stream = stream;
            this.token = token;
        }

        internal static async Task<ProbeResult> ReadAsync(Terminal device, CancellationToken stop)
        {
            if (device.CommKey != 0)
                return await VendorReader.ReadAsync(device, stop).ConfigureAwait(false);

            return await ReadTcpAsync(device.Address, device.Port, TimeSpan.FromSeconds(10), stop)
                .ConfigureAwait(false);
        }

        internal static async Task<ProbeResult> ReadTcpAsync(System.Net.IPAddress address, int port,
                                                             TimeSpan limit, CancellationToken stop)
        {
            stop.ThrowIfCancellationRequested();
            using (var timeout = CancellationTokenSource.CreateLinkedTokenSource(stop))
            using (var client = new TcpClient(AddressFamily.InterNetwork))
            using (timeout.Token.Register(client.Close))
            {
                TerminalReader reader = null;
                timeout.CancelAfter(limit);
                try
                {
                    await client.ConnectAsync(address, port).ConfigureAwait(false);
                    using (var net = client.GetStream())
                    {
                        reader = new TerminalReader(net, timeout.Token);
                        return await reader.IdentifyAsync().ConfigureAwait(false);
                    }
                }
                catch (Exception e)
                {
                    stop.ThrowIfCancellationRequested();
                    var at = reader == null ? ReadStage.Opening : reader.stage;
                    if (timeout.IsCancellationRequested) throw new CheckFailure(Failure.Timeout, at);
                    var socket = e as SocketException;
                    if (socket != null && reader == null)
                    {
                        if (socket.SocketErrorCode == SocketError.ConnectionRefused)
                            throw new CheckFailure(Failure.Refused);
                        if (socket.SocketErrorCode == SocketError.TimedOut)
                            throw new CheckFailure(Failure.Timeout);
                        if (socket.SocketErrorCode == SocketError.NetworkUnreachable ||
                            socket.SocketErrorCode == SocketError.HostUnreachable ||
                            socket.SocketErrorCode == SocketError.NetworkDown)
                            throw new CheckFailure(Failure.Unreachable);
                    }
                    if (e is SocketException || e is IOException || e is ObjectDisposedException)
                        throw new CheckFailure(Failure.Network, at);
                    throw;
                }
            }
        }

        internal async Task<ProbeResult> IdentifyAsync()
        {
            try { return await ReadIdentityAsync().ConfigureAwait(false); }
            catch (CheckFailure ex) { throw new CheckFailure(ex.Reason, stage); }
        }

        private async Task<ProbeResult> ReadIdentityAsync()
        {
            stage = ReadStage.Hello;
            await Exchange(Op.Hello).ConfigureAwait(false);
            stage = ReadStage.Clock;
            var time = await Exchange(Op.Clock).ConfigureAwait(false);
            if (time.Length < 4) throw new CheckFailure(Failure.Protocol);
            var clock = ProbeResult.DecodeClock(BitConverter.ToUInt32(time, 0));
            stage = ReadStage.Model;
            var label = await Exchange(Op.Model).ConfigureAwait(false);
            string name = Encoding.ASCII.GetString(label).Split('\0')[0].Trim();
            const string prefix = "~DeviceName=";
            if (name.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                name = name.Substring(prefix.Length).Trim();
            var result = new ProbeResult(name, clock);
            // Best effort on success. Failed sessions end with socket disposal.
            try { await Send(Op.Goodbye).ConfigureAwait(false); }
            catch (IOException) { }
            catch (ObjectDisposedException) { }
            return result;
        }

        private async Task<byte[]> Exchange(Op op)
        {
            await Send(op).ConfigureAwait(false);
            var head = await Exactly(8).ConfigureAwait(false);
            int length = BitConverter.ToInt32(head, 4);
            if (BitConverter.ToUInt32(head, 0) != Magic || length < 8 || length > 1024)
                throw new CheckFailure(Failure.Protocol);

            var packet = await Exactly(length).ConfigureAwait(false);
            ushort status = BitConverter.ToUInt16(packet, 0);
            ushort sid = BitConverter.ToUInt16(packet, 4);
            if (status == NeedKey) throw new CheckFailure(Failure.Key);
            if (op != Op.Hello && session != sid) throw new CheckFailure(Failure.Protocol);
            session = sid;
            sequence = (ushort)((BitConverter.ToUInt16(packet, 6) + 1) % 65535);
            // Some firmware returns an explicit "unsupported" for the optional
            // name. A valid device clock was already read in this same session.
            if (op == Op.Model && status == 2001) return new byte[0];
            if (status != Ok) throw new CheckFailure(Failure.Protocol);
            var payload = new byte[length - 8];
            Buffer.BlockCopy(packet, 8, payload, 0, payload.Length);
            return payload;
        }

        private Task Send(Op op)
        {
            var data = op == Op.Model ? ModelQuery : new byte[0];
            var buf = new byte[16 + data.Length];
            using (var writer = new BinaryWriter(new MemoryStream(buf)))
            {
                writer.Write(Magic);
                writer.Write(8 + data.Length);
                writer.Write((ushort)op);
                writer.Write((ushort)0);
                writer.Write(session);
                writer.Write(sequence);
                writer.Write(data);
                int sum = 0;
                for (int i = 8; i < buf.Length; i += 2)
                    sum += buf[i] + ((i + 1 < buf.Length ? buf[i + 1] : 0) << 8);
                writer.BaseStream.Position = 10;
                writer.Write((ushort)((65535 - sum % 65535) % 65535));
            }
            return stream.WriteAsync(buf, 0, buf.Length, token);
        }

        private async Task<byte[]> Exactly(int n)
        {
            var data = new byte[n];
            int pos = 0;
            while (pos < n)
            {
                int read = await stream.ReadAsync(data, pos, n - pos, token).ConfigureAwait(false);
                if (read == 0) throw new CheckFailure(Failure.Protocol);
                pos += read;
            }
            return data;
        }
    }
}
