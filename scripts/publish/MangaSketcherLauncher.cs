using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;

internal static class Program
{
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int MessageBoxW(IntPtr hWnd, string text, string caption, uint type);

    private static int Main()
    {
        string root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        string app = Path.Combine(root, "app");
        string vbs = Path.Combine(app, "MangaSketcher.vbs");
        if (!File.Exists(vbs))
        {
            MessageBoxW(IntPtr.Zero, "app\\MangaSketcher.vbs が見つかりません。ZIP をフォルダごと展開してください。", "MangaSketcher", 0x10);
            return 1;
        }
        Process.Start(new ProcessStartInfo
        {
            FileName = Path.Combine(Environment.SystemDirectory, "wscript.exe"),
            Arguments = "//nologo \"" + vbs + "\"",
            WorkingDirectory = app,
            UseShellExecute = false,
        });
        return 0;
    }
}
