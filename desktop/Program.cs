using System.Reflection;
using Microsoft.Web.WebView2.Core;

namespace MihomoForge.Desktop;

internal static class Program
{
    internal const string ProductName = "Mihomo Forge";

    /// <summary>产品版本，来自 csproj 的 &lt;Version&gt;（0.12.1）。</summary>
    internal static string Version { get; } = ResolveVersion();

    /// <summary>窗口标题，例如 "Mihomo Forge v0.12.1"。</summary>
    internal static string Title => $"{ProductName} v{Version}";

    [STAThread]
    private static int Main(string[] args)
    {
        var smoke = args.Any(arg => string.Equals(arg, "--smoke", StringComparison.OrdinalIgnoreCase));
        if (smoke)
        {
            SmokeConsole.Attach();
            Console.WriteLine($"[smoke] {Title}");
        }

        ApplicationConfiguration.Initialize();

        var runtimeVersion = TryGetRuntimeVersion();
        if (string.IsNullOrWhiteSpace(runtimeVersion))
        {
            ReportMissingRuntime(smoke);
            return 1;
        }

        if (smoke)
        {
            Console.WriteLine($"[smoke] webview2-runtime: {runtimeVersion}");
        }

        try
        {
            // 每次启动都把内嵌 HTML 重写到版本目录，保证 exe 内副本与界面一致。
            var htmlPath = AppHost.EnsureHtml();
            if (smoke)
            {
                Console.WriteLine($"[smoke] html: {htmlPath}");
            }

            using var form = new MainForm(smoke, htmlPath);
            Application.Run(form);

            if (smoke)
            {
                Console.WriteLine($"[smoke] exit: {form.ExitCode}");
            }

            return form.ExitCode;
        }
        catch (Exception ex)
        {
            if (smoke)
            {
                Console.WriteLine($"[smoke] fatal: {ex}");
                Console.WriteLine("[smoke] result: FAILED");
            }
            else
            {
                MessageBox.Show(
                    $"启动失败：{ex.Message}\n\n{ex}",
                    Title,
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
            }

            return 1;
        }
    }

    private static string ResolveVersion()
    {
        var assembly = Assembly.GetExecutingAssembly();

        // InformationalVersion 可能带 +<commit> 后缀，取主版本部分。
        var informational = assembly
            .GetCustomAttribute<AssemblyInformationalVersionAttribute>()?
            .InformationalVersion;
        if (!string.IsNullOrWhiteSpace(informational))
        {
            var trimmed = informational.Split('+', 2)[0].Trim();
            if (trimmed.Length > 0)
            {
                return trimmed;
            }
        }

        return assembly.GetName().Version?.ToString(3) ?? "0.0.0";
    }

    /// <summary>返回 Evergreen WebView2 运行时版本；未安装时返回 null。</summary>
    private static string? TryGetRuntimeVersion()
    {
        try
        {
            return CoreWebView2Environment.GetAvailableBrowserVersionString();
        }
        catch (WebView2RuntimeNotFoundException)
        {
            return null;
        }
        catch
        {
            // 其他异常（例如注册表被锁）同样按“不可用”处理，避免启动崩溃。
            return null;
        }
    }

    private static void ReportMissingRuntime(bool smoke)
    {
        const string message =
            "未检测到 Microsoft Edge WebView2 运行时，Mihomo Forge 无法显示界面。\n\n" +
            "请安装 WebView2 Runtime（Evergreen 版，x64）后重新启动：\n" +
            "https://go.microsoft.com/fwlink/p/?LinkId=2124703\n\n" +
            "Windows 11 与大部分更新过的 Windows 10 已自带该运行时。";

        if (smoke)
        {
            Console.WriteLine("[smoke] ERROR: " + message.Replace("\n\n", " ").Replace("\n", " "));
            Console.WriteLine("[smoke] result: FAILED");
            return;
        }

        MessageBox.Show(message, Title, MessageBoxButtons.OK, MessageBoxIcon.Warning);
    }
}
