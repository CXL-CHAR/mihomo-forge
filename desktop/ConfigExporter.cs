using System.Text;
using System.Text.Json;

namespace MihomoForge.Desktop;

/// <summary>
/// 桌面版一键原子覆盖导出服务：按产物类别（client-yaml / client-js / nikki-yaml / nikki-sh）
/// 分槽记住目标配置文件路径，并以临时文件 + Flush + 替换方式写入 UTF-8（无 BOM）。
/// </summary>
internal static class ConfigExporter
{
    internal const string SlotClientYaml = "client-yaml";
    internal const string SlotClientJs = "client-js";
    internal const string SlotNikkiYaml = "nikki-yaml";
    internal const string SlotNikkiSh = "nikki-sh";

    private static readonly object StoreLock = new();
    private static readonly Encoding Utf8NoBom = new UTF8Encoding(false);
    private static readonly JsonSerializerOptions JsonOptions = new() { WriteIndented = false };

    private static string SlotsFile => Path.Combine(AppHost.LocalAppDataRoot, "export-paths.json");
    private static string LegacyConfigFile => Path.Combine(AppHost.LocalAppDataRoot, "export-path.txt");

    internal static string ResolveSlot(string? preferredFileName)
    {
        var name = SanitizeFileName(preferredFileName);
        if (string.IsNullOrEmpty(name)) return SlotClientYaml;

        var ext = Path.GetExtension(name).ToLowerInvariant();
        if (ext == ".sh") return SlotNikkiSh;
        if (ext is ".js" or ".mjs" or ".cjs") return SlotClientJs;

        if (name.Equals("forge-config.yaml", StringComparison.OrdinalIgnoreCase) ||
            name.Equals("forge-merge.yaml", StringComparison.OrdinalIgnoreCase))
        {
            return SlotClientYaml;
        }

        if (ext is ".yaml" or ".yml")
        {
            return SlotNikkiYaml;
        }

        return SlotClientYaml;
    }

    internal static bool AreExtensionsCompatible(string targetPath, string? preferredFileName)
    {
        if (string.IsNullOrWhiteSpace(targetPath)) return false;
        var expectedName = SanitizeFileName(preferredFileName);
        if (string.IsNullOrEmpty(expectedName)) return true;

        var expectedGroup = NormalizeExtensionGroup(Path.GetExtension(expectedName));
        if (string.IsNullOrEmpty(expectedGroup)) return true;

        var actualGroup = NormalizeExtensionGroup(Path.GetExtension(targetPath));
        return string.Equals(actualGroup, expectedGroup, StringComparison.OrdinalIgnoreCase);
    }

    internal static string ResolvePath(string? preferredFileName = null)
    {
        lock (StoreLock)
        {
            var slot = ResolveSlot(preferredFileName);
            var slots = LoadSlotsUnsafe();
            if (slots.TryGetValue(slot, out var saved) &&
                !string.IsNullOrWhiteSpace(saved) &&
                AreExtensionsCompatible(saved, preferredFileName))
            {
                return saved.Trim();
            }

            // 兼容读取旧 export-path.txt：仅当扩展名与 preferredFileName 匹配时沿用，
            // 且若目标为 nikki-yaml 仅在旧路径文件名本身含 nikki/mixin 时复用，避免串写客户端配置。
            var legacy = ReadLegacyPathUnsafe();
            if (!string.IsNullOrEmpty(legacy) && AreExtensionsCompatible(legacy, preferredFileName))
            {
                if (slot != SlotNikkiYaml || IsLikelyNikkiYamlPath(legacy))
                {
                    return legacy;
                }
            }

            return string.Empty;
        }
    }

    internal static void SavePath(string path, string? preferredFileName = null)
    {
        if (string.IsNullOrWhiteSpace(path)) return;
        var trimmed = path.Trim();
        lock (StoreLock)
        {
            try
            {
                var slot = ResolveSlot(preferredFileName);
                var slots = LoadSlotsUnsafe();
                slots[slot] = trimmed;
                SaveSlotsUnsafe(slots);
            }
            catch
            {
                // 持久化失败不影响本次写入。
            }
        }
    }

    internal static string PickTargetPath(IWin32Window owner, string fallbackDirectory, string? preferredFileName = null)
    {
        var current = ResolvePath(preferredFileName);
        var initialDir = fallbackDirectory;
        var sanitizedPreferred = SanitizeFileName(preferredFileName);
        var fileName = string.IsNullOrEmpty(sanitizedPreferred) ? "forge-config.yaml" : sanitizedPreferred;
        if (!string.IsNullOrEmpty(current))
        {
            var dir = Path.GetDirectoryName(current);
            if (!string.IsNullOrEmpty(dir) && Directory.Exists(dir)) initialDir = dir;
            if (string.IsNullOrEmpty(sanitizedPreferred))
            {
                var name = Path.GetFileName(current);
                if (!string.IsNullOrEmpty(name)) fileName = name;
            }
        }

        using var dialog = new SaveFileDialog
        {
            Title = "选择一键覆盖导出的配置文件路径（YAML / JS / Shell 脚本）",
            FileName = fileName,
            Filter = "配置文件 (*.yaml;*.yml;*.js;*.sh)|*.yaml;*.yml;*.js;*.sh|YAML 配置 (*.yaml;*.yml)|*.yaml;*.yml|JS 脚本 (*.js)|*.js|Shell 脚本 (*.sh)|*.sh|所有文件 (*.*)|*.*",
            FilterIndex = ResolveFilterIndex(fileName),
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
        var bytes = await WorkspaceStore.WriteTextAtomicAsync(targetPath, content, cancellationToken).ConfigureAwait(false);
        return (bytes, backupPath);
    }

    private static string SanitizeFileName(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return string.Empty;
        var name = Path.GetFileName(raw.Trim());
        if (string.IsNullOrWhiteSpace(name) || name is "." or "..") return string.Empty;
        var invalid = Path.GetInvalidFileNameChars();
        return name.IndexOfAny(invalid) >= 0 ? string.Empty : name;
    }

    private static string NormalizeExtensionGroup(string? ext)
    {
        return (ext ?? string.Empty).Trim().ToLowerInvariant() switch
        {
            ".yaml" or ".yml" => "yaml",
            ".js" or ".mjs" or ".cjs" => "js",
            ".sh" => "sh",
            var other => other
        };
    }

    private static int ResolveFilterIndex(string fileName)
    {
        return NormalizeExtensionGroup(Path.GetExtension(fileName)) switch
        {
            "yaml" => 2,
            "js" => 3,
            "sh" => 4,
            _ => 1
        };
    }

    private static bool IsLikelyNikkiYamlPath(string path)
    {
        var name = Path.GetFileName(path);
        return name.Contains("nikki", StringComparison.OrdinalIgnoreCase) ||
               name.Contains("mixin", StringComparison.OrdinalIgnoreCase);
    }

    private static Dictionary<string, string> LoadSlotsUnsafe()
    {
        try
        {
            if (File.Exists(SlotsFile))
            {
                var raw = File.ReadAllText(SlotsFile, Utf8NoBom);
                var parsed = JsonSerializer.Deserialize<Dictionary<string, string>>(raw, JsonOptions);
                if (parsed != null)
                {
                    return new Dictionary<string, string>(parsed, StringComparer.OrdinalIgnoreCase);
                }
            }
        }
        catch
        {
            // 读取失败回退为空表。
        }

        return new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
    }

    private static void SaveSlotsUnsafe(Dictionary<string, string> slots)
    {
        Directory.CreateDirectory(AppHost.LocalAppDataRoot);
        var bytes = Utf8NoBom.GetBytes(JsonSerializer.Serialize(slots, JsonOptions));
        var tmpPath = SlotsFile + ".tmp." + Guid.NewGuid().ToString("N");
        try
        {
            using (var fs = new FileStream(tmpPath, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                fs.Write(bytes, 0, bytes.Length);
                fs.Flush(flushToDisk: true);
            }
            File.Move(tmpPath, SlotsFile, overwrite: true);
        }
        finally
        {
            try
            {
                if (File.Exists(tmpPath)) File.Delete(tmpPath);
            }
            catch
            {
                // 忽略临时文件清理异常。
            }
        }
    }

    private static string ReadLegacyPathUnsafe()
    {
        try
        {
            if (File.Exists(LegacyConfigFile))
            {
                var saved = File.ReadAllText(LegacyConfigFile, Encoding.UTF8).Trim();
                if (!string.IsNullOrEmpty(saved)) return saved;
            }
        }
        catch
        {
            // 忽略读取失败。
        }

        return string.Empty;
    }
}
