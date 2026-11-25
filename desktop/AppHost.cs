using System.Reflection;
using System.Security.Cryptography;

namespace MihomoForge.Desktop;

/// <summary>
/// 本地资源与数据目录。所有写入都在 %LOCALAPPDATA%\MihomoForge 下，不碰安装目录。
/// </summary>
internal static class AppHost
{
    /// <summary>虚拟主机名：页面 origin 固定为 https://app.local，跨版本保留 localStorage。</summary>
    internal const string VirtualHost = "app.local";

    internal const string PageUrl = "https://" + VirtualHost + "/index.html";

    private const string HtmlResourceName = "MihomoForge.Desktop.Assets.index.html";

    internal static string LocalAppDataRoot { get; } = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "MihomoForge");

    /// <summary>例如 %LOCALAPPDATA%\MihomoForge\app-0.12.1。</summary>
    internal static string AppDirectory { get; } = Path.Combine(LocalAppDataRoot, "app-" + Program.Version);

    internal static string HtmlPath { get; } = Path.Combine(AppDirectory, "index.html");

    /// <summary>WebView2 用户数据目录（缓存、localStorage、Cookie 都在这）。</summary>
    internal static string WebView2UserDataDirectory { get; } = Path.Combine(LocalAppDataRoot, "WebView2");

    /// <summary>
    /// 把 exe 内嵌的 index.html 放到版本目录，返回实际路径。
    ///
    /// 正常情况写到 %LOCALAPPDATA%\MihomoForge\app-&lt;版本&gt;\index.html；如果该目录被
    /// 安全软件 / 权限 / 文件占用挡住，则回退到 %TEMP%\MihomoForge\app-&lt;版本&gt;。
    /// 两个位置都映射到同一个虚拟主机 https://app.local，localStorage 不会因回退而丢失。
    /// 已有内容与内嵌副本一致时不再重写，减少启动时的文件操作。
    /// </summary>
    internal static string EnsureHtml()
    {
        var html = ReadEmbeddedHtml();
        var candidates = new[]
        {
            AppDirectory,
            Path.Combine(Path.GetTempPath(), "MihomoForge", "app-" + Program.Version)
        };

        Exception? lastError = null;
        foreach (var directory in candidates)
        {
            try
            {
                Directory.CreateDirectory(directory);
                var target = Path.Combine(directory, "index.html");
                if (FileMatches(target, html))
                {
                    return target;
                }

                // 用 GUID 临时名，避免 PID 复用 / 上次崩溃残留导致 Create 失败。
                var tempPath = Path.Combine(directory, $"index.html.{Guid.NewGuid():N}.tmp");
                try
                {
                    using (var output = new FileStream(
                        tempPath,
                        FileMode.CreateNew,
                        FileAccess.Write,
                        FileShare.Read))
                    {
                        output.Write(html, 0, html.Length);
                        output.Flush(true);
                    }

                    File.Move(tempPath, target, overwrite: true);
                    return target;
                }
                finally
                {
                    TryDelete(tempPath);
                }
            }
            catch (Exception ex) when (ex is UnauthorizedAccessException or IOException)
            {
                // 换下一个候选目录；最后把所有失败原因带回错误信息。
                lastError = ex;
            }
        }

        throw new InvalidOperationException(
            "无法写入本地页面文件。请检查 %LOCALAPPDATA%\\MihomoForge 或 %TEMP% 的写入权限，" +
            "或让安全软件放行 MihomoForge.exe。",
            lastError);
    }

    private static byte[] ReadEmbeddedHtml()
    {
        using var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream(HtmlResourceName)
            ?? throw new InvalidOperationException(
                $"未找到嵌入资源 {HtmlResourceName}，请检查 csproj 的 EmbeddedResource 配置。");

        using var buffer = new MemoryStream();
        resource.CopyTo(buffer);
        return buffer.ToArray();
    }

    private static bool FileMatches(string path, byte[] content)
    {
        try
        {
            var info = new FileInfo(path);
            if (!info.Exists || info.Length != content.Length)
            {
                return false;
            }

            return CryptographicOperations.FixedTimeEquals(File.ReadAllBytes(path), content);
        }
        catch (Exception ex) when (ex is UnauthorizedAccessException or IOException)
        {
            return false;
        }
    }

    private static void TryDelete(string path)
    {
        try
        {
            if (File.Exists(path))
            {
                File.Delete(path);
            }
        }
        catch
        {
            // 清理失败不影响启动；下一次用新的 GUID 临时名。
        }
    }
}
