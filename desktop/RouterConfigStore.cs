using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace MihomoForge.Desktop;

/// <summary>
/// 路由器 SSH 连接配置与 TOFU 主机指纹的本机加密存储（DPAPI CurrentUser）。
/// 所有敏感凭据仅保存在 %LOCALAPPDATA%\MihomoForge\router-conn.dat，
/// 绝不以明文形式回传到 WebView2 或写入工程 JSON。
/// </summary>
internal static class RouterConfigStore
{
    private const string DefaultHost = "192.168.10.1";
    private const int DefaultPort = 22;
    private const string DefaultUsername = "root";
    private const string DefaultAuthMode = "password";

    private const int IoRetryCount = 3;
    private static readonly int[] IoRetryDelaysMs = [50, 120, 250];
    private static readonly object StoreLock = new();
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("MihomoForge.RouterConfigStore.v1");
    private static readonly Encoding Utf8NoBom = new UTF8Encoding(false);
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        WriteIndented = false
    };

    internal static string StoreFile => Path.Combine(AppHost.LocalAppDataRoot, "router-conn.dat");

    internal sealed class RouterPublicConfig
    {
        [JsonPropertyName("host")]
        public string Host { get; set; } = DefaultHost;

        [JsonPropertyName("port")]
        public int Port { get; set; } = DefaultPort;

        [JsonPropertyName("username")]
        public string Username { get; set; } = DefaultUsername;

        [JsonPropertyName("authMode")]
        public string AuthMode { get; set; } = DefaultAuthMode;

        [JsonPropertyName("keyPath")]
        public string KeyPath { get; set; } = string.Empty;

        [JsonPropertyName("rememberSecret")]
        public bool RememberSecret { get; set; }

        [JsonPropertyName("hasSavedSecret")]
        public bool HasSavedSecret { get; set; }

        [JsonPropertyName("trustedFingerprint")]
        public string TrustedFingerprint { get; set; } = string.Empty;
    }

    internal sealed class RouterConfigInput
    {
        public string Host { get; init; } = string.Empty;
        public int Port { get; init; } = DefaultPort;
        public string Username { get; init; } = string.Empty;
        public string AuthMode { get; init; } = DefaultAuthMode;
        public string Password { get; init; } = string.Empty;
        public string KeyPath { get; init; } = string.Empty;
        public string KeyPassphrase { get; init; } = string.Empty;
        public bool? RememberSecret { get; init; }
    }

    internal sealed class ResolvedRouterCredentials
    {
        public required string Host { get; init; }
        public required int Port { get; init; }
        public required string Username { get; init; }
        public required string AuthMode { get; init; }
        public required string Password { get; init; }
        public required string KeyPath { get; init; }
        public required string KeyPassphrase { get; init; }
    }

    private sealed class PersistedState
    {
        public string Host { get; set; } = DefaultHost;
        public int Port { get; set; } = DefaultPort;
        public string Username { get; set; } = DefaultUsername;
        public string AuthMode { get; set; } = DefaultAuthMode;
        public string KeyPath { get; set; } = string.Empty;
        public bool RememberSecret { get; set; }
        public string SavedPassword { get; set; } = string.Empty;
        public string SavedKeyPassphrase { get; set; } = string.Empty;
        public Dictionary<string, string> TrustedFingerprints { get; set; } = new(StringComparer.OrdinalIgnoreCase);
    }

    internal static string NormalizeAuthMode(string? mode)
    {
        return (mode ?? string.Empty).Trim().ToLowerInvariant() switch
        {
            "key" => "key",
            "none" => "none",
            _ => "password"
        };
    }

    internal static int NormalizePort(int port)
        => port is >= 1 and <= 65535 ? port : DefaultPort;

    internal static string MakeHostPortKey(string host, int port)
        => $"{host.Trim().ToLowerInvariant()}:{NormalizePort(port)}";

    /// <summary>读取脱敏后的公开连接配置（永不包含明文密码或私钥口令）。</summary>
    internal static RouterPublicConfig LoadPublicConfig()
    {
        lock (StoreLock)
        {
            return ToPublicConfig(LoadStateUnsafe());
        }
    }

    /// <summary>保存路由器连接配置，并用 DPAPI 加密持久化可选凭据。</summary>
    internal static RouterPublicConfig SaveConfig(RouterConfigInput input, bool clearSavedSecret)
    {
        lock (StoreLock)
        {
            var state = LoadStateUnsafe();
            var previousHost = state.Host;
            var previousPort = NormalizePort(state.Port);
            var previousUsername = state.Username;
            var previousKeyPath = state.KeyPath;

            var host = string.IsNullOrWhiteSpace(input.Host) ? DefaultHost : input.Host.Trim();
            var port = NormalizePort(input.Port);
            var username = string.IsNullOrWhiteSpace(input.Username) ? DefaultUsername : input.Username.Trim();
            var authMode = NormalizeAuthMode(input.AuthMode);
            var keyPath = (input.KeyPath ?? string.Empty).Trim();
            var rememberSecret = input.RememberSecret ?? state.RememberSecret;

            var endpointChanged =
                !string.Equals(previousHost, host, StringComparison.OrdinalIgnoreCase) ||
                previousPort != port ||
                !string.Equals(previousUsername, username, StringComparison.Ordinal);

            var keyChanged =
                endpointChanged ||
                !string.Equals(previousKeyPath, keyPath, StringComparison.OrdinalIgnoreCase);

            state.Host = host;
            state.Port = port;
            state.Username = username;
            state.AuthMode = authMode;
            state.KeyPath = keyPath;
            state.RememberSecret = rememberSecret;

            if (clearSavedSecret || !rememberSecret || authMode == "none")
            {
                state.SavedPassword = string.Empty;
                state.SavedKeyPassphrase = string.Empty;
            }
            else if (authMode == "password")
            {
                state.SavedKeyPassphrase = string.Empty;
                if (endpointChanged && string.IsNullOrEmpty(input.Password))
                {
                    state.SavedPassword = string.Empty;
                }
                else if (!string.IsNullOrEmpty(input.Password))
                {
                    state.SavedPassword = input.Password;
                }
            }
            else if (authMode == "key")
            {
                state.SavedPassword = string.Empty;
                if (keyChanged && string.IsNullOrEmpty(input.KeyPassphrase))
                {
                    state.SavedKeyPassphrase = string.Empty;
                }
                else if (!string.IsNullOrEmpty(input.KeyPassphrase))
                {
                    state.SavedKeyPassphrase = input.KeyPassphrase;
                }
            }

            SaveStateUnsafe(state);
            return ToPublicConfig(state);
        }
    }

    /// <summary>
    /// 在 C# 侧解析实际连接凭据：仅当 (Host, Port, Username)（及私钥模式的 KeyPath）
    /// 与已保存记录完全匹配时才复用本机 DPAPI 凭据，避免跨端口/跨账号/跨私钥串用。
    /// </summary>
    internal static ResolvedRouterCredentials ResolveCredentials(RouterConfigInput? input)
    {
        lock (StoreLock)
        {
            var state = LoadStateUnsafe();
            var host = string.IsNullOrWhiteSpace(input?.Host) ? state.Host : input.Host.Trim();
            var port = input is { Port: > 0 } ? NormalizePort(input.Port) : NormalizePort(state.Port);
            var username = string.IsNullOrWhiteSpace(input?.Username) ? state.Username : input.Username.Trim();
            var authMode = string.IsNullOrWhiteSpace(input?.AuthMode)
                ? NormalizeAuthMode(state.AuthMode)
                : NormalizeAuthMode(input.AuthMode);
            var keyPath = string.IsNullOrWhiteSpace(input?.KeyPath) ? state.KeyPath : input.KeyPath.Trim();

            var sameEndpoint =
                !string.IsNullOrEmpty(state.Host) &&
                string.Equals(host, state.Host, StringComparison.OrdinalIgnoreCase) &&
                port == NormalizePort(state.Port) &&
                string.Equals(username, state.Username, StringComparison.Ordinal);

            var sameKey =
                sameEndpoint &&
                !string.IsNullOrEmpty(state.KeyPath) &&
                string.Equals(keyPath, state.KeyPath, StringComparison.OrdinalIgnoreCase);

            var password = !string.IsNullOrEmpty(input?.Password)
                ? input.Password
                : (sameEndpoint ? state.SavedPassword : string.Empty);

            var keyPassphrase = !string.IsNullOrEmpty(input?.KeyPassphrase)
                ? input.KeyPassphrase
                : (sameKey ? state.SavedKeyPassphrase : string.Empty);

            return new ResolvedRouterCredentials
            {
                Host = host,
                Port = port,
                Username = username,
                AuthMode = authMode,
                Password = password ?? string.Empty,
                KeyPath = keyPath ?? string.Empty,
                KeyPassphrase = keyPassphrase ?? string.Empty
            };
        }
    }

    /// <summary>查询某 host:port 已信任的 SHA256 主机指纹，未记录时返回空串。</summary>
    internal static string GetTrustedFingerprint(string host, int port)
    {
        lock (StoreLock)
        {
            var state = LoadStateUnsafe();
            var key = MakeHostPortKey(host, port);
            return state.TrustedFingerprints.TryGetValue(key, out var fp) && !string.IsNullOrWhiteSpace(fp)
                ? fp.Trim()
                : string.Empty;
        }
    }

    /// <summary>持久化用户确认信任的主机指纹，并返回更新后的公开配置。</summary>
    internal static RouterPublicConfig SaveTrustedFingerprint(string host, int port, string fingerprint)
    {
        lock (StoreLock)
        {
            var state = LoadStateUnsafe();
            var key = MakeHostPortKey(host, port);
            state.TrustedFingerprints[key] = fingerprint.Trim();
            SaveStateUnsafe(state);
            return ToPublicConfig(state);
        }
    }

    /// <summary>打开 WinForms 文件对话框选择 SSH 私钥文件（默认定位到 %USERPROFILE%\.ssh）。</summary>
    internal static string PickKeyFile(IWin32Window owner, string? currentPath = null)
    {
        var sshDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
            ".ssh");
        var initialDir = Directory.Exists(sshDir)
            ? sshDir
            : Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);

        if (!string.IsNullOrWhiteSpace(currentPath))
        {
            try
            {
                var dir = Path.GetDirectoryName(currentPath);
                if (!string.IsNullOrEmpty(dir) && Directory.Exists(dir))
                {
                    initialDir = dir;
                }
            }
            catch
            {
                // 忽略无效路径，回退到默认目录。
            }
        }

        using var dialog = new OpenFileDialog
        {
            Title = "选择 SSH 私钥文件",
            Filter = "所有文件 (*.*)|*.*|私钥文件 (*.pem;*.key;id_*)|*.pem;*.key;id_*",
            InitialDirectory = initialDir,
            CheckFileExists = true,
            RestoreDirectory = true
        };

        return dialog.ShowDialog(owner) == DialogResult.OK ? dialog.FileName : string.Empty;
    }

    private static RouterPublicConfig ToPublicConfig(PersistedState state)
    {
        var host = string.IsNullOrWhiteSpace(state.Host) ? DefaultHost : state.Host.Trim();
        var port = NormalizePort(state.Port);
        var authMode = NormalizeAuthMode(state.AuthMode);
        var key = MakeHostPortKey(host, port);
        state.TrustedFingerprints.TryGetValue(key, out var fp);

        var hasSavedSecret = authMode switch
        {
            "key" => !string.IsNullOrEmpty(state.SavedKeyPassphrase),
            "none" => false,
            _ => !string.IsNullOrEmpty(state.SavedPassword)
        };

        return new RouterPublicConfig
        {
            Host = host,
            Port = port,
            Username = string.IsNullOrWhiteSpace(state.Username) ? DefaultUsername : state.Username.Trim(),
            AuthMode = authMode,
            KeyPath = state.KeyPath ?? string.Empty,
            RememberSecret = state.RememberSecret,
            HasSavedSecret = hasSavedSecret,
            TrustedFingerprint = fp ?? string.Empty
        };
    }

    private static PersistedState LoadStateUnsafe()
    {
        if (!File.Exists(StoreFile))
        {
            return new PersistedState();
        }

        byte[] protectedBytes;
        for (var attempt = 0; ; attempt++)
        {
            try
            {
                using var fs = new FileStream(
                    StoreFile,
                    FileMode.Open,
                    FileAccess.Read,
                    FileShare.ReadWrite | FileShare.Delete);
                using var ms = new MemoryStream();
                fs.CopyTo(ms);
                protectedBytes = ms.ToArray();
                break;
            }
            catch (FileNotFoundException)
            {
                return new PersistedState();
            }
            catch (DirectoryNotFoundException)
            {
                return new PersistedState();
            }
            catch (IOException) when (attempt < IoRetryCount)
            {
                Thread.Sleep(IoRetryDelaysMs[attempt]);
            }
            // 超出重试次数的 IOException / UnauthorizedAccessException 向上抛出：
            // 绝不静默回退为空状态（防止 TOFU 指纹变更告警被降级为首次连接，或在写回时清空全部已存指纹与凭据）。
        }

        if (protectedBytes.Length == 0)
        {
            return new PersistedState();
        }

        try
        {
            var plainBytes = ProtectedData.Unprotect(protectedBytes, Entropy, DataProtectionScope.CurrentUser);
            var json = Utf8NoBom.GetString(plainBytes);
            var parsed = JsonSerializer.Deserialize<PersistedState>(json, JsonOptions);
            if (parsed == null)
            {
                BackupCorruptStoreUnsafe();
                return new PersistedState();
            }

            parsed.TrustedFingerprints = parsed.TrustedFingerprints == null
                ? new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
                : new Dictionary<string, string>(parsed.TrustedFingerprints, StringComparer.OrdinalIgnoreCase);
            return parsed;
        }
        catch (Exception ex) when (ex is CryptographicException or JsonException)
        {
            // 文件损坏或切换 Windows 用户后 DPAPI 解密失败：先备份坏文件，再安全回退为默认空配置。
            BackupCorruptStoreUnsafe();
            return new PersistedState();
        }
    }

    private static void BackupCorruptStoreUnsafe()
    {
        try
        {
            if (!File.Exists(StoreFile)) return;
            var stamp = DateTime.Now.ToString("yyyyMMdd-HHmmss-fff");
            var backupPath = StoreFile + $".corrupt.{stamp}.bak";
            File.Copy(StoreFile, backupPath, overwrite: true);
        }
        catch
        {
            // 坏文件备份失败不阻断回退。
        }
    }

    private static void SaveStateUnsafe(PersistedState state)
    {
        Directory.CreateDirectory(AppHost.LocalAppDataRoot);
        var json = JsonSerializer.Serialize(state, JsonOptions);
        var plainBytes = Utf8NoBom.GetBytes(json);
        var protectedBytes = ProtectedData.Protect(plainBytes, Entropy, DataProtectionScope.CurrentUser);

        var tmpPath = StoreFile + ".tmp." + Guid.NewGuid().ToString("N");
        try
        {
            using (var fs = new FileStream(tmpPath, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                fs.Write(protectedBytes, 0, protectedBytes.Length);
                fs.Flush(flushToDisk: true);
            }

            for (var attempt = 0; ; attempt++)
            {
                try
                {
                    File.Move(tmpPath, StoreFile, overwrite: true);
                    break;
                }
                catch (IOException) when (attempt < IoRetryCount)
                {
                    Thread.Sleep(IoRetryDelaysMs[attempt]);
                }
            }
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
}
