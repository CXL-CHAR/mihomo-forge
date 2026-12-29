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
            await File.WriteAllTextAsync(tempFile, yaml, new UTF8Encoding(false), cancellationToken).ConfigureAwait(false);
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
            // 同步注册进程树强杀回调：窗口关闭时立即中止子进程，不依赖 UI 消息循环调度续体。
            using var killReg = linkedCts.Token.Register(() =>
            {
                try
                {
                    if (!proc.HasExited) proc.Kill(entireProcessTree: true);
                }
                catch
                {
                    // 忽略进程已退出时的竞态异常。
                }
            });

            var hostCancelled = false;
            var timedOut = false;
            try
            {
                await proc.WaitForExitAsync(linkedCts.Token).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                hostCancelled = cancellationToken.IsCancellationRequested;
                timedOut = !hostCancelled;
                try
                {
                    if (!proc.HasExited) proc.Kill(entireProcessTree: true);
                }
                catch
                {
                    // 忽略进程已退出时的竞态异常。
                }

                // 等待 OS 完成进程退出与句柄释放，防止删除 tempDir 时因 WorkingDirectory 被占而残留明文配置。
                using var exitWaitCts = new CancellationTokenSource(TimeSpan.FromSeconds(3));
                try
                {
                    await proc.WaitForExitAsync(exitWaitCts.Token).ConfigureAwait(false);
                }
                catch
                {
                    // 超时或取消时仍继续收尾清理。
                }
            }

            // 无论正常退出还是超时强杀，都观察流读取任务，避免 proc 释放后产生未观察任务异常。
            var stdout = await ObserveStreamReadAsync(stdoutTask).ConfigureAwait(false);
            var stderr = await ObserveStreamReadAsync(stderrTask).ConfigureAwait(false);

            if (hostCancelled)
            {
                return (false, -1, "窗口已关闭，mihomo -t 校验已取消。");
            }
            if (timedOut)
            {
                return (false, -1, "mihomo -t 校验超时（超过 20 秒），已终止进程。");
            }

            var combined = (stdout + "\n" + stderr).Trim();
            return (proc.ExitCode == 0, proc.ExitCode, combined);
        }
        finally
        {
            TryDeleteTempDirectory(tempDir);
        }
    }

    private static async Task<string> ObserveStreamReadAsync(Task<string> readTask)
    {
        try
        {
            var completed = await Task.WhenAny(readTask, Task.Delay(1000)).ConfigureAwait(false);
            if (completed == readTask)
            {
                return await readTask.ConfigureAwait(false);
            }

            _ = readTask.ContinueWith(
                static t => _ = t.Exception,
                CancellationToken.None,
                TaskContinuationOptions.OnlyOnFaulted,
                TaskScheduler.Default);
            return string.Empty;
        }
        catch
        {
            return string.Empty;
        }
    }

    private static void TryDeleteTempDirectory(string tempDir)
    {
        int[] delays = [40, 100, 200, 350];
        for (var attempt = 0; attempt <= delays.Length; attempt++)
        {
            try
            {
                if (!Directory.Exists(tempDir)) return;
                Directory.Delete(tempDir, recursive: true);
                return;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException && attempt < delays.Length)
            {
                Thread.Sleep(delays[attempt]);
            }
            catch
            {
                // 临时目录清理失败不影响结果。
                return;
            }
        }
    }
}
