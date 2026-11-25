using System.Text;

namespace MihomoForge.Desktop;

/// <summary>
/// 桌面版一键原子覆盖导出服务：记住目标配置文件路径并以临时文件 + 替换方式写入 UTF-8（无 BOM）（v0.14 / v0.14.1 拆分）。
/// </summary>
internal static class ConfigExporter
{
    private static string ConfigFile => Path.Combine(AppHost.LocalAppDataRoot, "export-path.txt");

    internal static string ResolvePath()
    {
        try
        {
            if (File.Exists(ConfigFile))
            {
                var saved = File.ReadAllText(ConfigFile, Encoding.UTF8).Trim();
                if (!string.IsNullOrEmpty(saved)) return saved;
            }
        }
        catch
        {
            // 忽略读取失败。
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
            // 持久化失败不影响本次写入。
        }
    }

    internal static string PickTargetPath(IWin32Window owner, string fallbackDirectory, string? preferredFileName = null)
    {
        var current = ResolvePath();
        var initialDir = fallbackDirectory;
        var fileName = string.IsNullOrWhiteSpace(preferredFileName) ? "forge-config.yaml" : preferredFileName.Trim();
        if (!string.IsNullOrEmpty(current))
        {
            var dir = Path.GetDirectoryName(current);
            if (!string.IsNullOrEmpty(dir) && Directory.Exists(dir)) initialDir = dir;
            if (string.IsNullOrWhiteSpace(preferredFileName))
            {
                var name = Path.GetFileName(current);
                if (!string.IsNullOrEmpty(name)) fileName = name;
            }
        }

        using var dialog = new SaveFileDialog
        {
            Title = "选择一键覆盖导出的配置文件路径（YAML 配置或 forge-override.js）",
            FileName = fileName,
            Filter = "配置文件 (*.yaml;*.yml;*.js)|*.yaml;*.yml;*.js|YAML 配置 (*.yaml;*.yml)|*.yaml;*.yml|JS 脚本 (*.js)|*.js|所有文件 (*.*)|*.*",
            InitialDirectory = initialDir,
            AddExtension = true,
            OverwritePrompt = false,
            RestoreDirectory = true
        };

        return dialog.ShowDialog(owner) == DialogResult.OK ? dialog.FileName : string.Empty;
    }

    internal static async Task<(int Bytes, string BackupPath)> WriteAtomicAsync(
        string targetPath,
        string content,
        CancellationToken cancellationToken)
    {
        var backupPath = WorkspaceStore.CreateRollingBackup(targetPath);
        var bytes = await WorkspaceStore.WriteTextAtomicAsync(targetPath, content, cancellationToken);
        return (bytes, backupPath);
    }
}
