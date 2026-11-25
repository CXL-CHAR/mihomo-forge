using System.Runtime.InteropServices;
using System.Text;

namespace MihomoForge.Desktop;

/// <summary>
/// WinExe 从终端启动时默认不持有可用的标准输出。--smoke 需要把版本写到调用方的控制台，
/// 这里显式附加到父进程控制台；若输出被重定向则保留原有句柄。
/// </summary>
internal static class SmokeConsole
{
    private const int AttachParentProcess = -1;
    private const int StdOutputHandle = -11;

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AttachConsole(int dwProcessId);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GetStdHandle(int nStdHandle);

    [DllImport("kernel32.dll")]
    private static extern uint GetFileType(IntPtr hFile);

    public static void Attach()
    {
        try
        {
            // 已经从控制台/管道启动时该调用会失败，忽略即可。
            AttachConsole(AttachParentProcess);

            // 0 = FILE_TYPE_UNKNOWN：没有可用的标准输出，退回控制台设备。
            if (GetFileType(GetStdHandle(StdOutputHandle)) == 0)
            {
                var stream = new FileStream("CONOUT$", FileMode.Open, FileAccess.Write, FileShare.Write);
                var writer = new StreamWriter(stream, new UTF8Encoding(false)) { AutoFlush = true };
                Console.SetOut(writer);
                Console.SetError(writer);
            }
            else
            {
                Console.OutputEncoding = new UTF8Encoding(false);
            }
        }
        catch
        {
            // 输出失败不影响退出码。
        }
    }
}
