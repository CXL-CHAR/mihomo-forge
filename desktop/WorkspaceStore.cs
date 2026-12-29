using System.Diagnostics;
using System.Text;

namespace MihomoForge.Desktop;

/// <summary>
/// 原生桌面工作区本地持久化：将多方案工程草稿、订阅节点缓存与覆盖前自动快照保存在
/// %LOCALAPPDATA%\MihomoForge 目录，脱离浏览器 localStorage 容量与隔离限制（v0.17.0）。
/// </summary>
internal static class WorkspaceStore
{
    private const int IoRetryCount = 3;
    private static readonly int[] IoRetryDelaysMs = [50, 120, 250];
    private static readonly Encoding Utf8NoBom = new UTF8Encoding(false);

    internal static string WorkspaceFile => Path.Combine(AppHost.LocalAppDataRoot, "workspace.json");

    internal static string NikkiWorkspaceFile => Path.Combine(AppHost.LocalAppDataRoot, "nikki-workspace.json");

    internal static string NodeCacheFile => Path.Combine(AppHost.LocalAppDataRoot, "node-cache.json");

    internal static string BackupsDirectory => Path.Combine(AppHost.LocalAppDataRoot, "backups");

    internal static Task<string> LoadWorkspaceJsonAsync(CancellationToken cancellationToken)
        => ReadFileOrEmptyAsync(WorkspaceFile, cancellationToken);

    internal static Task SaveWorkspaceJsonAsync(string json, CancellationToken cancellationToken)
        => WriteTextAtomicAsync(WorkspaceFile, json, cancellationToken);

    internal static Task<string> LoadNikkiWorkspaceJsonAsync(CancellationToken cancellationToken)
        => ReadFileOrEmptyAsync(NikkiWorkspaceFile, cancellationToken);

    internal static Task SaveNikkiWorkspaceJsonAsync(string json, CancellationToken cancellationToken)
        => WriteTextAtomicAsync(NikkiWorkspaceFile, json, cancellationToken);

    internal static Task<string> LoadNodeCacheJsonAsync(CancellationToken cancellationToken)
        => ReadFileOrEmptyAsync(NodeCacheFile, cancellationToken);

    internal static Task SaveNodeCacheJsonAsync(string json, CancellationToken cancellationToken)
        => WriteTextAtomicAsync(NodeCacheFile, json, cancellationToken);

    /// <summary>
    /// 严格区分文件不存在（返回空串）与读取异常：对瞬时 IOException（防病毒/并发替换锁）以
    /// FileShare.ReadWrite | FileShare.Delete 短重试 3 次，仍失败时抛出异常，防止上游误将其当空文件覆写清空。
    /// </summary>
    private static async Task<string> ReadFileOrEmptyAsync(string path, CancellationToken cancellationToken)
    {
        if (!File.Exists(path))
        {
            return string.Empty;
        }

        for (var attempt = 0; ; attempt++)
        {
            try
            {
                await using var stream = new FileStream(
                    path,
                    FileMode.Open,
                    FileAccess.Read,
                    FileShare.ReadWrite | FileShare.Delete,
                    bufferSize: 4096,
                    useAsync: true);
                using var reader = new StreamReader(stream, Utf8NoBom, detectEncodingFromByteOrderMarks: true);
                return await reader.ReadToEndAsync(cancellationToken).ConfigureAwait(false);
            }
            catch (FileNotFoundException)
            {
                return string.Empty;
            }
            catch (DirectoryNotFoundException)
            {
                return string.Empty;
            }
            catch (IOException) when (attempt < IoRetryCount)
            {
                await Task.Delay(IoRetryDelaysMs[attempt], cancellationToken).ConfigureAwait(false);
            }
        }
    }

    internal static async Task<int> WriteTextAtomicAsync(
        string targetPath,
        string content,
        CancellationToken cancellationToken)
    {
        var dir = Path.GetDirectoryName(targetPath);
        if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);

        var bytes = Utf8NoBom.GetBytes(content ?? string.Empty);
        var tmpPath = targetPath + ".tmp." + Guid.NewGuid().ToString("N");
        try
        {
            await using (var fs = new FileStream(
                tmpPath,
                FileMode.CreateNew,
                FileAccess.Write,
                FileShare.None,
                bufferSize: 8192,
                useAsync: true))
            {
                await fs.WriteAsync(bytes, cancellationToken).ConfigureAwait(false);
                await fs.FlushAsync(cancellationToken).ConfigureAwait(false);
                fs.Flush(flushToDisk: true);
            }

            for (var attempt = 0; ; attempt++)
            {
                try
                {
                    File.Move(tmpPath, targetPath, overwrite: true);
                    break;
                }
                catch (IOException) when (attempt < IoRetryCount)
                {
                    await Task.Delay(IoRetryDelaysMs[attempt], cancellationToken).ConfigureAwait(false);
                }
            }

            return bytes.Length;
        }
        catch
        {
            try
            {
                if (File.Exists(tmpPath)) File.Delete(tmpPath);
            }
            catch
            {
                // 忽略临时文件清理异常。
            }
            throw;
        }
    }

    /// <summary>
    /// 覆盖写入前为已存在的目标文件保留最多 maxKeep 份时间戳备份，失败时不阻断正常写入。
    /// </summary>
    internal static string CreateRollingBackup(string targetPath, int maxKeep = 5)
    {
        try
        {
            if (string.IsNullOrWhiteSpace(targetPath) || !File.Exists(targetPath))
            {
                return string.Empty;
            }

            Directory.CreateDirectory(BackupsDirectory);
            var safeName = Path.GetFileName(targetPath);
            if (string.IsNullOrWhiteSpace(safeName)) safeName = "backup.dat";
            var stamp = DateTime.Now.ToString("yyyyMMdd-HHmmss-fff");
            var backupPath = Path.Combine(BackupsDirectory, $"{safeName}.{stamp}.bak");
            File.Copy(targetPath, backupPath, overwrite: true);

            if (maxKeep > 0)
            {
                var pattern = safeName + ".*.bak";
                var files = new DirectoryInfo(BackupsDirectory)
                    .GetFiles(pattern)
                    .OrderByDescending(f => f.CreationTimeUtc)
                    .ThenByDescending(f => f.Name, StringComparer.Ordinal)
                    .Skip(maxKeep);
                foreach (var old in files)
                {
                    try { old.Delete(); } catch { }
                }
            }

            return backupPath;
        }
        catch
        {
            return string.Empty;
        }
    }

    internal static void OpenDataDirectory()
    {
        Directory.CreateDirectory(AppHost.LocalAppDataRoot);
        Process.Start(new ProcessStartInfo("explorer.exe", AppHost.LocalAppDataRoot)
        {
            UseShellExecute = true
        });
    }
}
