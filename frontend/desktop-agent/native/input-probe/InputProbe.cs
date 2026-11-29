using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

internal static class KhaliduoInputProbe
{
    private const int WhKeyboardLl = 13;
    private const int WhMouseLl = 14;
    private const int WmKeyDown = 0x0100;
    private const int WmSysKeyDown = 0x0104;
    private const uint LlkHfInjected = 0x10;
    private const uint LlmHfInjected = 0x01;

    private static long _realMouse;
    private static long _realKeyboard;
    private static long _injectedMouse;
    private static long _injectedKeyboard;
    private static readonly HookProc MouseCallback = MouseHook;
    private static readonly HookProc KeyboardCallback = KeyboardHook;
    private static IntPtr _mouseHook = IntPtr.Zero;
    private static IntPtr _keyboardHook = IntPtr.Zero;
    private static System.Threading.Timer _reportTimer;
    private static long _rawMouse;
    private static long _rawKeyboard;
    private static bool _rawAvailable;

    [StructLayout(LayoutKind.Sequential)]
    private struct RawInputDevice
    {
        public ushort UsagePage;
        public ushort Usage;
        public uint Flags;
        public IntPtr Target;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool RegisterRawInputDevices(
        RawInputDevice[] devices, uint count, uint size);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint GetRawInputData(
        IntPtr input, uint command, IntPtr data, ref uint size, uint headerSize);

    // A separate message-only window keeps receiving device input even when
    // Windows silently removes a slow low-level hook. No keys, positions,
    // device identifiers or text are retained; only aggregate event counts.
    private sealed class InputWindow : NativeWindow, IDisposable
    {
        private readonly IntPtr _buffer = Marshal.AllocHGlobal(1024);

        public InputWindow()
        {
            CreateHandle(new CreateParams { Parent = new IntPtr(-3), Caption = "Khaliduo input" });
            RawInputDevice[] devices = {
                new RawInputDevice { UsagePage = 1, Usage = 2, Flags = 0x100, Target = Handle },
                new RawInputDevice { UsagePage = 1, Usage = 6, Flags = 0x100, Target = Handle }
            };
            _rawAvailable = RegisterRawInputDevices(devices, 2, (uint)Marshal.SizeOf(typeof(RawInputDevice)));
        }

        protected override void WndProc(ref System.Windows.Forms.Message message)
        {
            if (message.Msg == 0x00FF)
            {
                uint size = 1024;
                int headerSize = 8 + 2 * IntPtr.Size;
                uint copied = GetRawInputData(message.LParam, 0x10000003, _buffer, ref size, (uint)headerSize);
                if (copied != uint.MaxValue && copied >= headerSize && copied <= 1024)
                    CountRawPacket(_buffer, (int)copied, headerSize);
            }
            // DefWindowProc performs the required raw-input cleanup.
            base.WndProc(ref message);
        }

        public void Dispose()
        {
            DestroyHandle();
            Marshal.FreeHGlobal(_buffer);
        }
    }

    private static void CountRawPacket(IntPtr packet, int size, int headerSize)
    {
        int type = Marshal.ReadInt32(packet);
        if (type == 0 && size >= headerSize + 24)
        {
            // A device attribute update or an empty mouse packet is not input.
            if (Marshal.ReadInt16(packet, headerSize + 4) != 0 ||
                Marshal.ReadInt32(packet, headerSize + 12) != 0 ||
                Marshal.ReadInt32(packet, headerSize + 16) != 0)
                Interlocked.Increment(ref _rawMouse);
        }
        else if (type == 1 && size >= headerSize + 16)
        {
            int message = Marshal.ReadInt32(packet, headerSize + 8);
            if (message == WmKeyDown || message == WmSysKeyDown)
                Interlocked.Increment(ref _rawKeyboard);
        }
    }

    private static int SelfTest()
    {
        foreach (int headerSize in new int[] { 16, 24 })
        {
            IntPtr packet = Marshal.AllocHGlobal(64);
            try
            {
                Marshal.Copy(new byte[64], 0, packet, 64);
                long before = _rawMouse;
                CountRawPacket(packet, headerSize + 24, headerSize);
                if (_rawMouse != before) return 9;
                Marshal.WriteInt32(packet, headerSize + 12, 1);
                CountRawPacket(packet, headerSize + 23, headerSize);
                if (_rawMouse != before) return 10;
                CountRawPacket(packet, headerSize + 24, headerSize);
                if (_rawMouse != before + 1) return 11;
                Marshal.WriteInt32(packet, 1);
                Marshal.WriteInt32(packet, headerSize + 8, WmKeyDown);
                before = _rawKeyboard;
                CountRawPacket(packet, headerSize + 16, headerSize);
                if (_rawKeyboard != before + 1) return 12;
                Marshal.WriteInt32(packet, headerSize + 8, 0x0101);
                CountRawPacket(packet, headerSize + 16, headerSize);
                if (_rawKeyboard != before + 1) return 13;
            }
            finally { Marshal.FreeHGlobal(packet); }
        }
        Console.WriteLine("Raw input packet bounds and keyboard/mouse accounting passed (x86/x64).");
        return 0;
    }

    private delegate IntPtr HookProc(int code, IntPtr message, IntPtr data);

    [StructLayout(LayoutKind.Sequential)]
    private struct Point
    {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MouseHookData
    {
        public Point Position;
        public uint MouseData;
        public uint Flags;
        public uint Time;
        public UIntPtr ExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KeyboardHookData
    {
        public uint VirtualKey;
        public uint ScanCode;
        public uint Flags;
        public uint Time;
        public UIntPtr ExtraInfo;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(
        int hookType,
        HookProc callback,
        IntPtr module,
        uint threadId
    );

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool UnhookWindowsHookEx(IntPtr hook);

    [DllImport("user32.dll")]
    private static extern IntPtr CallNextHookEx(
        IntPtr hook,
        int code,
        IntPtr message,
        IntPtr data
    );

    [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr GetModuleHandle(string moduleName);

    private static IntPtr MouseHook(int code, IntPtr message, IntPtr data)
    {
        if (code >= 0)
        {
            MouseHookData input = (MouseHookData)Marshal.PtrToStructure(
                data,
                typeof(MouseHookData)
            );
            if ((input.Flags & LlmHfInjected) != 0)
            {
                Interlocked.Increment(ref _injectedMouse);
            }
            else
            {
                Interlocked.Increment(ref _realMouse);
            }
        }
        return CallNextHookEx(_mouseHook, code, message, data);
    }

    private static IntPtr KeyboardHook(int code, IntPtr message, IntPtr data)
    {
        int messageValue = message.ToInt32();
        if (code >= 0 && (messageValue == WmKeyDown || messageValue == WmSysKeyDown))
        {
            KeyboardHookData input = (KeyboardHookData)Marshal.PtrToStructure(
                data,
                typeof(KeyboardHookData)
            );
            if ((input.Flags & LlkHfInjected) != 0)
            {
                Interlocked.Increment(ref _injectedKeyboard);
            }
            else
            {
                Interlocked.Increment(ref _realKeyboard);
            }
        }
        return CallNextHookEx(_keyboardHook, code, message, data);
    }

    private static void Report(object state)
    {
        long realMouse = Interlocked.Exchange(ref _realMouse, 0);
        long realKeyboard = Interlocked.Exchange(ref _realKeyboard, 0);
        // The two independent sources see the same device events. Select the
        // larger count per observation rather than counting that input twice.
        realMouse = Math.Max(realMouse, Interlocked.Exchange(ref _rawMouse, 0));
        realKeyboard = Math.Max(realKeyboard, Interlocked.Exchange(ref _rawKeyboard, 0));
        long injectedMouse = Interlocked.Exchange(ref _injectedMouse, 0);
        long injectedKeyboard = Interlocked.Exchange(ref _injectedKeyboard, 0);
        Console.WriteLine(
            "{\"real_mouse\":" + realMouse
            + ",\"real_keyboard\":" + realKeyboard
            + ",\"injected_mouse\":" + injectedMouse
            + ",\"injected_keyboard\":" + injectedKeyboard
            + ",\"raw_input_available\":" + (_rawAvailable ? "true" : "false")
            + "}"
        );
        Console.Out.Flush();
    }

    public static int Main(string[] args)
    {
        if (args.Length == 1 && args[0] == "--self-test") return SelfTest();
        int diagnosticSeconds = 0;
        if (args.Length == 1 && args[0].StartsWith("--raw-only-seconds="))
        {
            if (!int.TryParse(args[0].Substring(19), out diagnosticSeconds) ||
                diagnosticSeconds < 1 || diagnosticSeconds > 60) return 20;
        }
        if (diagnosticSeconds == 0)
        {
            using (Process process = Process.GetCurrentProcess())
            using (ProcessModule module = process.MainModule)
            {
                IntPtr moduleHandle = GetModuleHandle(module.ModuleName);
                _mouseHook = SetWindowsHookEx(WhMouseLl, MouseCallback, moduleHandle, 0);
                _keyboardHook = SetWindowsHookEx(WhKeyboardLl, KeyboardCallback, moduleHandle, 0);
            }
        }

        using (InputWindow window = new InputWindow())
        {
            if (!_rawAvailable && (_mouseHook == IntPtr.Zero || _keyboardHook == IntPtr.Zero))
            {
                if (_mouseHook != IntPtr.Zero) UnhookWindowsHookEx(_mouseHook);
                if (_keyboardHook != IntPtr.Zero) UnhookWindowsHookEx(_keyboardHook);
                return 2;
            }
            _reportTimer = new System.Threading.Timer(Report, null, 1000, 1000);
            using (System.Windows.Forms.Timer stopTimer = new System.Windows.Forms.Timer())
            {
                if (diagnosticSeconds > 0)
                {
                    stopTimer.Interval = diagnosticSeconds * 1000;
                    stopTimer.Tick += delegate { Application.ExitThread(); };
                    stopTimer.Start();
                }
                try { Application.Run(); }
                finally
                {
                    _reportTimer.Dispose();
                    if (_mouseHook != IntPtr.Zero) UnhookWindowsHookEx(_mouseHook);
                    if (_keyboardHook != IntPtr.Zero) UnhookWindowsHookEx(_keyboardHook);
                }
            }
        }
        return 0;
    }
}
