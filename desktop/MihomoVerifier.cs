using System.Diagnostics;
using System.Text;

namespace MihomoForge.Desktop;

/// <summary>
/// 本机 mihomo 内核路径管理与 <c>mihomo -t</c> 真机配置校验服务（v0.13 / v0.14.1 拆分）。
/// </summary>
internal static class MihomoVerifier
{
    private static readonly TimeSpan VerifyTimeout = TimeSpan.FromSeconds(20);

    private static string ConfigFile => Path.Combine(AppHost.LocalAppDataRoot, "mihomo-path.txt");

    internal static string ResolvePath()
    {
        try
        {
            if (File.Exists(ConfigFile))
            {
                var saved = File.ReadAllText(ConfigFile, Encoding.UTF8).Trim();
                if (!string.IsNullOrEmpty(saved) && File.Exists(saved)) return saved;
            }
        }
        catch
        {
            // 忽略配置文件读取失败，继续自动探测常见安装路径。
        }

        var pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        var candidates = new[]
        {
            Path.Combine(pf, "Clash Verge", "verge-mihomo.exe"),
            Path.Combine(pf, "Clash Verge", "verge-mihomo-alpha.exe"),
            Path.Combine(pf, "Clash Verge Rev", "verge-mihomo.exe"),
            @"D:\Program Files\Clash Verge\verge-mihomo.exe",
            Path.Combine(local, "Programs", "Clash Verge", "verge-mihomo.exe"),
            Path.Combine(local, "Programs", "clash-verge", "verge-mihomo.exe"),
            Path.Combine(pf, "FlClash rs", "FlClashCore.exe"),
            Path.Combine(pf, "FlClash", "FlClashCore.exe"),
            @"D:\Program Files\FlClash rs\FlClashCore.exe",
            Path.Combine(local, "Programs", "FlClash", "FlClashCore.exe"),
        };
        foreach (var path in candidates)
        {
            if (!string.IsNullOrEmpty(path) && File.Exists(path)) return path;
        }

        return string.Empty;
    }

    internal static void SavePath(string path)
    {
        try
        {
            Directory.CreateDirectory(AppHost.LocalAppDataRoot);
            File.WriteAllText(ConfigFile, path, Encoding.UTF8);
        }
        catch
        {
            // 持久化失败不影响本次校验。
        }
    }

    internal static string PickExe(IWin32Window owner)
    {
        using var dialog = new OpenFileDialog
        {
            Title = "选择内核可执行文件（verge-mihomo.exe / mihomo.exe / FlClashCore.exe）",
            Filter = "可执行文件 (*.exe)|*.exe|所有文件 (*.*)|*.*",
            CheckFileExists = true,
            RestoreDirectory = true
        };
        var current = ResolvePath();
        if (!string.IsNullOrEmpty(current) && File.Exists(current))
        {
            dialog.InitialDirectory = Path.GetDirectoryName(current);
            dialog.FileName = Path.GetFileName(current);
        }

        return dialog.ShowDialog(owner) == DialogResult.OK ? dialog.FileName : string.Empty;
    }

    internal static async Task<(bool Ok, int ExitCode, string Output)> RunVerifyAsync(
        string exePath,
        string yaml,
        CancellationToken cancellationToken)
    {
        var tempDir = Path.Combine(Path.GetTempPath(), "MihomoForge-verify-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(tempDir);
        var tempFile = Path.Combine(tempDir, "forge-config.yaml");

        try
        {
            await File.WriteAllTextAsync(tempFile, yaml, new UTF8Encoding(false), cancellationToken);
            var psi = new ProcessStartInfo
            {
                FileName = exePath,
                UseShellExecute = false,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                CreateNoWindow = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8,
                WorkingDirectory = tempDir
            };
            var exeName = Path.GetFileName(exePath);
            var isConcord = exeName.Contains("flclash", StringComparison.OrdinalIgnoreCase) ||
                            exeName.Contains("concord", StringComparison.OrdinalIgnoreCase);
            psi.ArgumentList.Add("-t");
            if (isConcord)
            {
                psi.ArgumentList.Add("-c");
                psi.ArgumentList.Add(tempFile);
            }
            else
            {
                psi.ArgumentList.Add("-d");
                psi.ArgumentList.Add(tempDir);
                psi.ArgumentList.Add("-f");
                psi.ArgumentList.Add(tempFile);
            }

            using var proc = Process.Start(psi) ?? throw new InvalidOperationException("无法启动 mihomo 进程。");
            var stdoutTask = proc.StandardOutput.ReadToEndAsync();
            var stderrTask = proc.StandardError.ReadToEndAsync();

            using var timeoutCts = new CancellationTokenSource(VerifyTimeout);
            using var linkedCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, timeoutCts.Token);
            try
            {
                await proc.WaitForExitAsync(linkedCts.Token);
            }
            catch (OperationCanceledException)
            {
                try { proc.Kill(entireProcessTree: true); } catch { }
                if (cancellationToken.IsCancellationRequested)
                {
                    return (false, -1, "窗口已关闭，mihomo -t 校验已取消。");
                }
                return (false, -1, "mihomo -t 校验超时（超过 20 秒），已终止进程。");
            }

            var combined = (await stdoutTask + "\n" + await stderrTask).Trim();
            return (proc.ExitCode == 0, proc.ExitCode, combined);
        }
        finally
        {
            try
            {
                if (Directory.Exists(tempDir)) Directory.Delete(tempDir, recursive: true);
            }
            catch
            {
                // 临时目录清理失败不影响结果。
            }
        }
    }
}
