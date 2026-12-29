using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Renci.SshNet;
using Renci.SshNet.Common;

namespace MihomoForge.Desktop;

/// <summary>
/// 基于纯托管 SSH.NET 的 OpenWrt / Nikki 路由器双向通信服务（v1.3.0）。
/// 100% 兼容 OpenWrt Dropbear（不依赖 sftp-server）：大文件优先经由 ScpClient 通道直传并校验远端 SHA256，
/// 若路由器未内置 scp 则自动回退至小分片 Base64（每片 ~1.85 KB，严守 Dropbear MAX_CMD_LEN 上限）+ SHA256 校验；
/// 支持密码 / 空密码 / 私钥认证、TOFU SHA256 主机指纹校验、实时设备发现、配置拉取、5 阶段预检推送与一键回滚。
/// </summary>
internal static partial class RouterSshService
{
    private static readonly TimeSpan ConnectTimeout = TimeSpan.FromSeconds(10);
    private static readonly TimeSpan StandardCommandTimeout = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan PrecheckCommandTimeout = TimeSpan.FromSeconds(120);
    private static readonly TimeSpan DeployCommandTimeout = TimeSpan.FromSeconds(120);

    private static readonly Encoding Utf8NoBom = new UTF8Encoding(false);

    // Base64 回退路径每批仅写入约 1.85 KB（24 行 * 77 字节），严格低于 OpenWrt Dropbear 编译期 MAX_CMD_LEN 上限。
    private const int Base64LinesPerChunk = 24;
    private const int MaxRemoteBackupsToKeep = 5;

    [GeneratedRegex(@"^[a-zA-Z0-9._-]+\.ya?ml$", RegexOptions.CultureInvariant)]
    private static partial Regex ProfileFileNameRegex();

    [GeneratedRegex(@"^[a-zA-Z0-9._-]+$", RegexOptions.CultureInvariant)]
    private static partial Regex SafeTokenRegex();

    [GeneratedRegex(@"^[0-9]{8}-[0-9]{6}-[a-zA-Z0-9]+$", RegexOptions.CultureInvariant)]
    private static partial Regex BackupIdRegex();

    [GeneratedRegex(@"^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$", RegexOptions.CultureInvariant)]
    private static partial Regex MacRegex();

    internal sealed class RouterFingerprintUntrustedException : Exception
    {
        public string Host { get; }
        public int Port { get; }
        public string Fingerprint { get; }
        public string PreviousFingerprint { get; }
        public string KeyType { get; }
        public string Action { get; }

        public RouterFingerprintUntrustedException(
            string host,
            int port,
            string fingerprint,
            string previousFingerprint,
            string keyType,
            string action)
            : base($"主机 {host}:{port} 的 SSH 指纹尚未信任：{fingerprint}")
        {
            Host = host;
            Port = port;
            Fingerprint = fingerprint;
            PreviousFingerprint = previousFingerprint;
            KeyType = keyType;
            Action = action;
        }
    }

    internal sealed class RouterHealthInfo
    {
        [JsonPropertyName("host")]
        public string Host { get; init; } = string.Empty;

        [JsonPropertyName("firmware")]
        public string Firmware { get; init; } = string.Empty;

        [JsonPropertyName("kernel")]
        public string Kernel { get; init; } = string.Empty;

        [JsonPropertyName("mihomoVersion")]
        public string MihomoVersion { get; init; } = string.Empty;

        [JsonPropertyName("nikkiStatus")]
        public string NikkiStatus { get; init; } = string.Empty;

        [JsonPropertyName("activeProfile")]
        public string ActiveProfile { get; init; } = string.Empty;

        [JsonPropertyName("overlayAvail")]
        public string OverlayAvail { get; init; } = string.Empty;

        [JsonPropertyName("overlayUsePct")]
        public string OverlayUsePct { get; init; } = string.Empty;

        [JsonPropertyName("memAvailMb")]
        public int MemAvailMb { get; init; }

        [JsonPropertyName("flowOffloading")]
        public bool FlowOffloading { get; init; }

        [JsonPropertyName("flowOffloadingHw")]
        public bool FlowOffloadingHw { get; init; }

        [JsonPropertyName("fingerprint")]
        public string Fingerprint { get; init; } = string.Empty;
    }

    internal sealed class RouterDeviceEntry
    {
        [JsonPropertyName("name")]
        public string Name { get; init; } = string.Empty;

        [JsonPropertyName("ip")]
        public string Ip { get; init; } = string.Empty;

        [JsonPropertyName("mac")]
        public string Mac { get; init; } = string.Empty;

        [JsonPropertyName("online")]
        public bool Online { get; init; }

        [JsonPropertyName("neighState")]
        public string NeighState { get; init; } = string.Empty;

        [JsonPropertyName("isStaticDhcp")]
        public bool IsStaticDhcp { get; init; }

        [JsonPropertyName("inNikkiWhitelist")]
        public bool InNikkiWhitelist { get; init; }
    }

    internal sealed class RouterDhcpHost
    {
        [JsonPropertyName("name")]
        public string Name { get; init; } = string.Empty;

        [JsonPropertyName("ip")]
        public string Ip { get; init; } = string.Empty;

        [JsonPropertyName("mac")]
        public string Mac { get; init; } = string.Empty;
    }

    internal sealed class RouterUciState
    {
        [JsonPropertyName("enabled")]
        public bool Enabled { get; init; }

        [JsonPropertyName("profile")]
        public string Profile { get; init; } = string.Empty;

        [JsonPropertyName("tcpMode")]
        public string TcpMode { get; init; } = string.Empty;

        [JsonPropertyName("udpMode")]
        public string UdpMode { get; init; } = string.Empty;

        [JsonPropertyName("ipv4Proxy")]
        public bool Ipv4Proxy { get; init; }

        [JsonPropertyName("ipv6Proxy")]
        public bool Ipv6Proxy { get; init; }

        [JsonPropertyName("ipv4DnsHijack")]
        public bool Ipv4DnsHijack { get; init; }

        [JsonPropertyName("ipv6DnsHijack")]
        public bool Ipv6DnsHijack { get; init; }

        [JsonPropertyName("routerProxy")]
        public bool RouterProxy { get; init; }

        [JsonPropertyName("dnsListen")]
        public string DnsListen { get; init; } = string.Empty;

        [JsonPropertyName("mixinFileContent")]
        public bool MixinFileContent { get; init; }

        [JsonPropertyName("geodataLoader")]
        public string GeodataLoader { get; init; } = string.Empty;

        [JsonPropertyName("flowOffloading")]
        public bool FlowOffloading { get; init; }

        [JsonPropertyName("flowOffloadingHw")]
        public bool FlowOffloadingHw { get; init; }

        [JsonPropertyName("lanWhitelistIps")]
        public List<string> LanWhitelistIps { get; init; } = new();

        [JsonPropertyName("lanWhitelistMacs")]
        public List<string> LanWhitelistMacs { get; init; } = new();
    }

    internal sealed class RouterPullData
    {
        [JsonPropertyName("profileFileName")]
        public string ProfileFileName { get; init; } = string.Empty;

        [JsonPropertyName("profileSource")]
        public string ProfileSource { get; init; } = "none";

        [JsonPropertyName("profileYaml")]
        public string ProfileYaml { get; init; } = string.Empty;

        [JsonPropertyName("mixinYaml")]
        public string MixinYaml { get; init; } = string.Empty;

        [JsonPropertyName("uciState")]
        public required RouterUciState UciState { get; init; }

        [JsonPropertyName("dhcpHosts")]
        public List<RouterDhcpHost> DhcpHosts { get; init; } = new();
    }

    internal sealed class RouterPushPayload
    {
        public string ProfileMode { get; init; } = "standalone";
        public string ProfileFileName { get; init; } = string.Empty;
        public string YamlContent { get; init; } = string.Empty;
        public string DeployScript { get; init; } = string.Empty;
        public bool ApplyUci { get; init; } = true;
        public bool ApplyStaticDhcp { get; init; } = true;
        public bool DisableFlowOffload { get; init; } = true;
        public bool RestartNikki { get; init; } = true;
    }

    internal sealed class RouterPushVerification
    {
        [JsonPropertyName("nikkiStatus")]
        public string NikkiStatus { get; init; } = string.Empty;

        [JsonPropertyName("nftSummary")]
        public string NftSummary { get; init; } = string.Empty;

        [JsonPropertyName("overlayAvail")]
        public string OverlayAvail { get; init; } = string.Empty;

        [JsonPropertyName("memAvailMb")]
        public int MemAvailMb { get; init; }

        [JsonPropertyName("appLogTail")]
        public string AppLogTail { get; init; } = string.Empty;
    }

    internal sealed class RouterPushResult
    {
        public bool Ok { get; init; }
        public bool AbortedAtPrecheck { get; init; }
        public string BackupId { get; init; } = string.Empty;
        public string? Error { get; init; }
        public string Log { get; init; } = string.Empty;
        public RouterPushVerification? Verification { get; init; }
        public bool FingerprintUpdated { get; init; }
    }

    internal sealed class RouterRollbackResult
    {
        public bool Ok { get; init; }
        public string? Error { get; init; }
        public string Log { get; init; } = string.Empty;
        public string NikkiStatus { get; init; } = string.Empty;
        public bool FingerprintUpdated { get; init; }
    }

    private sealed class SshSession : IDisposable
    {
        public required SshClient Client { get; init; }
        public required RouterConfigStore.ResolvedRouterCredentials Credentials { get; init; }
        public required string Host { get; init; }
        public required string Fingerprint { get; init; }
        public required bool NewlyTrusted { get; init; }
        public required List<IDisposable> Disposables { get; init; }

        public void Dispose()
        {
            try
            {
                if (Client.IsConnected) Client.Disconnect();
            }
            catch
            {
                // 忽略断开异常。
            }

            try { Client.Dispose(); } catch { }

            foreach (var item in Disposables)
            {
                try { item.Dispose(); } catch { }
            }
        }
    }

    private readonly record struct CommandResult(int ExitCode, string Stdout, string Stderr);

    private sealed class UciSection
    {
        public string Id { get; init; } = string.Empty;
        public string Type { get; set; } = string.Empty;
        public Dictionary<string, List<string>> Options { get; } = new(StringComparer.Ordinal);

        public string GetSingle(string key)
            => Options.TryGetValue(key, out var list) && list.Count > 0 ? list[0] : string.Empty;

        public IReadOnlyList<string> GetList(string key)
            => Options.TryGetValue(key, out var list) ? list : Array.Empty<string>();
    }

    /* ---- 输入校验与安全辅助 ---- */

    internal static bool IsValidProfileFileName(string? fileName)
    {
        if (string.IsNullOrWhiteSpace(fileName)) return false;
        var trimmed = fileName.Trim();
        if (trimmed.StartsWith('.') || trimmed.Contains("..", StringComparison.Ordinal)) return false;
        if (trimmed.Contains('/') || trimmed.Contains('\\') || trimmed.Contains('\0')) return false;
        return ProfileFileNameRegex().IsMatch(trimmed);
    }

    /// <summary>
    /// 拉取路由器现有配置时的只读文件名校验：兼容 LuCI-app-nikki 上传的含中文/空格的 .yaml/.yml 文件名，
    /// 同时严禁路径穿越、路径分隔符与控制字符（后续路径始终经 ShQuote 转义）。
    /// </summary>
    internal static bool IsSafeRemoteProfileReadName(string? fileName)
    {
        if (string.IsNullOrWhiteSpace(fileName)) return false;
        var trimmed = fileName.Trim();
        if (trimmed.StartsWith('.') || trimmed.Contains("..", StringComparison.Ordinal)) return false;
        if (trimmed.Contains('/') || trimmed.Contains('\\') || trimmed.Contains('\0')) return false;
        if (trimmed.Any(char.IsControl)) return false;
        return trimmed.EndsWith(".yaml", StringComparison.OrdinalIgnoreCase) ||
               trimmed.EndsWith(".yml", StringComparison.OrdinalIgnoreCase);
    }

    internal static bool IsValidBackupId(string? backupId)
    {
        if (string.IsNullOrWhiteSpace(backupId)) return false;
        return BackupIdRegex().IsMatch(backupId.Trim());
    }

    private static bool IsValidSafeToken(string? token)
    {
        if (string.IsNullOrWhiteSpace(token)) return false;
        var trimmed = token.Trim();
        if (trimmed.StartsWith('.') || trimmed.Contains("..", StringComparison.Ordinal)) return false;
        return SafeTokenRegex().IsMatch(trimmed);
    }

    private static string ShQuote(string value)
    {
        if (value.Contains('\0'))
        {
            throw new ArgumentException("参数包含非法空字符。");
        }
        return "'" + value.Replace("'", "'\"'\"'", StringComparison.Ordinal) + "'";
    }

    internal static string ComputeSha256Fingerprint(byte[] hostKey)
    {
        var hash = SHA256.HashData(hostKey);
        return "SHA256:" + Convert.ToBase64String(hash).TrimEnd('=');
    }

    private static string NormalizeLineEndings(string text)
        => (text ?? string.Empty).Replace("\r\n", "\n", StringComparison.Ordinal).Replace('\r', '\n');

    /* ---- 公开操作 1：连接测试与健康体检 ---- */

    internal static Task<(RouterHealthInfo Health, bool FingerprintUpdated)> TestConnectionAsync(
        RouterConfigStore.RouterConfigInput? configInput,
        string? trustFingerprint,
        CancellationToken cancellationToken)
    {
        return Task.Run(async () =>
        {
            using var session = await ConnectAsync(configInput, "router-test", trustFingerprint, cancellationToken).ConfigureAwait(false);

            const string script = """
printf '===OPENWRT_RELEASE===\n'
cat /etc/openwrt_release 2>/dev/null || true
printf '\n===UNAME===\n'
uname -r 2>/dev/null || true
printf '\n===MIHOMO===\n'
(mihomo -v 2>&1 | head -n 2) || true
printf '\n===NIKKI_STATUS===\n'
if [ -x /etc/init.d/nikki ]; then /etc/init.d/nikki status 2>&1 || true; else printf 'not-installed\n'; fi
printf '\n===ACTIVE_PROFILE===\n'
uci -q get nikki.config.profile 2>/dev/null || true
printf '\n===DF===\n'
(df -P -h /overlay 2>/dev/null || df -h /overlay 2>/dev/null || df -P -h / 2>/dev/null || df -h / 2>/dev/null || true)
printf '\n===MEMINFO===\n'
cat /proc/meminfo 2>/dev/null || true
printf '\n===FREE===\n'
free -m 2>/dev/null || true
printf '\n===FLOW_OFFLOAD===\n'
uci -q get firewall.@defaults[0].flow_offloading 2>/dev/null || true
printf '\n===FLOW_OFFLOAD_HW===\n'
uci -q get firewall.@defaults[0].flow_offloading_hw 2>/dev/null || true
printf '\n===END===\n'
""";

            var res = await RunCommandAsync(session.Client, script, StandardCommandTimeout, cancellationToken).ConfigureAwait(false);
            var sections = SplitSections(res.Stdout);

            var firmware = ParseFirmware(GetSection(sections, "OPENWRT_RELEASE"));
            var kernel = FirstNonEmptyLine(GetSection(sections, "UNAME"));
            var mihomoVersion = FirstNonEmptyLine(GetSection(sections, "MIHOMO"));
            var nikkiStatus = NormalizeNikkiStatus(GetSection(sections, "NIKKI_STATUS"));
            var activeProfile = FirstNonEmptyLine(GetSection(sections, "ACTIVE_PROFILE"));
            var (overlayAvail, overlayUsePct) = ParseDfUsage(GetSection(sections, "DF"));
            var memAvailMb = ParseAvailableMemoryMb(GetSection(sections, "MEMINFO"), GetSection(sections, "FREE"));
            var flowOffloading = IsUciTrue(FirstNonEmptyLine(GetSection(sections, "FLOW_OFFLOAD")));
            var flowOffloadingHw = IsUciTrue(FirstNonEmptyLine(GetSection(sections, "FLOW_OFFLOAD_HW")));

            var health = new RouterHealthInfo
            {
                Host = session.Host,
                Firmware = firmware,
                Kernel = kernel,
                MihomoVersion = mihomoVersion,
                NikkiStatus = nikkiStatus,
                ActiveProfile = activeProfile,
                OverlayAvail = overlayAvail,
                OverlayUsePct = overlayUsePct,
                MemAvailMb = memAvailMb,
                FlowOffloading = flowOffloading,
                FlowOffloadingHw = flowOffloadingHw,
                Fingerprint = session.Fingerprint
            };

            return (health, session.NewlyTrusted);
        }, cancellationToken);
    }

    /* ---- 公开操作 2：拉取实时在线 / DHCP / 静态 / 白名单设备 ---- */

    internal static Task<(List<RouterDeviceEntry> Devices, bool FingerprintUpdated)> FetchDevicesAsync(
        RouterConfigStore.RouterConfigInput? configInput,
        string? trustFingerprint,
        CancellationToken cancellationToken)
    {
        return Task.Run(async () =>
        {
            using var session = await ConnectAsync(configInput, "router-fetch-devices", trustFingerprint, cancellationToken).ConfigureAwait(false);

            const string script = """
printf '===DHCP_LEASES===\n'
cat /tmp/dhcp.leases 2>/dev/null || true
printf '\n===IP_NEIGH===\n'
(ip -4 neigh show dev br-lan 2>/dev/null || ip neigh show dev br-lan 2>/dev/null || ip -4 neigh show 2>/dev/null || ip neigh 2>/dev/null || cat /proc/net/arp 2>/dev/null || true)
printf '\n===UCI_DHCP===\n'
uci show dhcp 2>/dev/null || true
printf '\n===UCI_NIKKI===\n'
uci show nikki 2>/dev/null || true
printf '\n===END===\n'
""";

            var res = await RunCommandAsync(session.Client, script, StandardCommandTimeout, cancellationToken).ConfigureAwait(false);
            var sections = SplitSections(res.Stdout);

            var devices = MergeRouterDevices(
                GetSection(sections, "DHCP_LEASES"),
                GetSection(sections, "IP_NEIGH"),
                GetSection(sections, "UCI_DHCP"),
                GetSection(sections, "UCI_NIKKI"));

            return (devices, session.NewlyTrusted);
        }, cancellationToken);
    }

    /* ---- 公开操作 3：拉取路由器当前 Nikki UCI + Active YAML + Mixin YAML ---- */

    internal static Task<(RouterPullData Data, bool FingerprintUpdated)> PullConfigAsync(
        RouterConfigStore.RouterConfigInput? configInput,
        string? trustFingerprint,
        CancellationToken cancellationToken)
    {
        return Task.Run(async () =>
        {
            using var session = await ConnectAsync(configInput, "router-pull-config", trustFingerprint, cancellationToken).ConfigureAwait(false);

            const string uciScript = """
printf '===UCI_NIKKI===\n'
uci show nikki 2>/dev/null || true
printf '\n===UCI_DHCP===\n'
uci show dhcp 2>/dev/null || true
printf '\n===FLOW_OFFLOAD===\n'
uci -q get firewall.@defaults[0].flow_offloading 2>/dev/null || true
printf '\n===FLOW_OFFLOAD_HW===\n'
uci -q get firewall.@defaults[0].flow_offloading_hw 2>/dev/null || true
printf '\n===END===\n'
""";

            var uciRes = await RunCommandAsync(session.Client, uciScript, StandardCommandTimeout, cancellationToken).ConfigureAwait(false);
            var sections = SplitSections(uciRes.Stdout);

            var nikkiSections = ParseUciShow(GetSection(sections, "UCI_NIKKI"), "nikki");
            var dhcpSections = ParseUciShow(GetSection(sections, "UCI_DHCP"), "dhcp");
            var flowOffloading = IsUciTrue(FirstNonEmptyLine(GetSection(sections, "FLOW_OFFLOAD")));
            var flowOffloadingHw = IsUciTrue(FirstNonEmptyLine(GetSection(sections, "FLOW_OFFLOAD_HW")));

            var configSec = nikkiSections.FirstOrDefault(s => s.Id == "config" || s.Type == "config");
            var proxySec = nikkiSections.FirstOrDefault(s => s.Id == "proxy" || s.Type == "proxy");
            var mixinSec = nikkiSections.FirstOrDefault(s => s.Id == "mixin" || s.Type == "mixin");

            var (whitelistIps, whitelistMacs) = ExtractNikkiWhitelist(nikkiSections);
            var dhcpHosts = ExtractDhcpHosts(dhcpSections);

            var profileSpec = configSec?.GetSingle("profile") ?? string.Empty;
            var profileSource = "none";
            var profileFileName = string.Empty;
            var profileYaml = string.Empty;

            if (profileSpec.StartsWith("file:", StringComparison.OrdinalIgnoreCase))
            {
                profileSource = "file";
                var candidate = profileSpec["file:".Length..].Trim();
                if (IsSafeRemoteProfileReadName(candidate))
                {
                    profileFileName = candidate;
                    profileYaml = await ReadRemoteFileOrEmptyAsync(
                        session.Client,
                        "/etc/nikki/profiles/" + candidate,
                        cancellationToken).ConfigureAwait(false);
                }
            }
            else if (profileSpec.StartsWith("subscription:", StringComparison.OrdinalIgnoreCase))
            {
                profileSource = "subscription";
                var subId = profileSpec["subscription:".Length..].Trim();
                if (IsValidSafeToken(subId))
                {
                    var hasYamlExt = subId.EndsWith(".yaml", StringComparison.OrdinalIgnoreCase) ||
                                     subId.EndsWith(".yml", StringComparison.OrdinalIgnoreCase);
                    profileFileName = hasYamlExt ? subId : subId + ".yaml";

                    var primaryPath = "/etc/nikki/subscriptions/" + (hasYamlExt ? subId : subId + ".yaml");
                    profileYaml = await ReadRemoteFileOrEmptyAsync(session.Client, primaryPath, cancellationToken).ConfigureAwait(false);
                    if (string.IsNullOrEmpty(profileYaml) && !hasYamlExt)
                    {
                        profileYaml = await ReadRemoteFileOrEmptyAsync(
                            session.Client,
                            "/etc/nikki/subscriptions/" + subId,
                            cancellationToken).ConfigureAwait(false);
                    }
                }
            }

            var mixinYaml = await ReadRemoteFileOrEmptyAsync(
                session.Client,
                "/etc/nikki/mixin.yaml",
                cancellationToken).ConfigureAwait(false);

            var uciState = new RouterUciState
            {
                Enabled = IsUciTrue(configSec?.GetSingle("enabled")),
                Profile = profileSpec,
                TcpMode = proxySec?.GetSingle("tcp_mode") ?? string.Empty,
                UdpMode = proxySec?.GetSingle("udp_mode") ?? string.Empty,
                Ipv4Proxy = IsUciTrue(proxySec?.GetSingle("ipv4_proxy")),
                Ipv6Proxy = IsUciTrue(proxySec?.GetSingle("ipv6_proxy")),
                Ipv4DnsHijack = IsUciTrue(proxySec?.GetSingle("ipv4_dns_hijack")),
                Ipv6DnsHijack = IsUciTrue(proxySec?.GetSingle("ipv6_dns_hijack")),
                RouterProxy = IsUciTrue(proxySec?.GetSingle("router_proxy")),
                DnsListen = mixinSec?.GetSingle("dns_listen") ?? string.Empty,
                MixinFileContent = IsUciTrue(mixinSec?.GetSingle("mixin_file_content")),
                GeodataLoader = mixinSec?.GetSingle("geodata_loader") ?? string.Empty,
                FlowOffloading = flowOffloading,
                FlowOffloadingHw = flowOffloadingHw,
                LanWhitelistIps = whitelistIps,
                LanWhitelistMacs = whitelistMacs
            };

            var pullData = new RouterPullData
            {
                ProfileFileName = profileFileName,
                ProfileSource = profileSource,
                ProfileYaml = profileYaml,
                MixinYaml = mixinYaml,
                UciState = uciState,
                DhcpHosts = dhcpHosts
            };

            return (pullData, session.NewlyTrusted);
        }, cancellationToken);
    }

    /* ---- 公开操作 4：5 阶段安全推送、远端 mihomo -t 预检与回验 ---- */

    internal static Task<RouterPushResult> PushDeployAsync(
        RouterConfigStore.RouterConfigInput? configInput,
        string? trustFingerprint,
        RouterPushPayload payload,
        Action<string, string, string> reportProgress,
        CancellationToken cancellationToken)
    {
        return Task.Run(async () =>
        {
            var profileMode = string.Equals(payload.ProfileMode, "mixin", StringComparison.OrdinalIgnoreCase)
                ? "mixin"
                : "standalone";
            var profileFileName = (payload.ProfileFileName ?? string.Empty).Trim();

            if (profileMode == "standalone" && !IsValidProfileFileName(profileFileName))
            {
                throw new ArgumentException("无效的配置文件名：仅允许字母、数字、点、下划线、连字符，且必须以 .yaml 或 .yml 结尾（禁止路径分隔符与 ..）。");
            }

            if (string.IsNullOrWhiteSpace(payload.YamlContent))
            {
                throw new ArgumentException("YAML 配置内容为空，无法推送。");
            }

            var backupId = $"{DateTime.Now:yyyyMMdd-HHmmss}-{Guid.NewGuid().ToString("N")[..6]}";
            var backupDir = $"/tmp/mihomo-forge-backup/{backupId}";
            var targetFile = profileMode == "mixin"
                ? "/etc/nikki/mixin.yaml"
                : $"/etc/nikki/profiles/{profileFileName}";
            var stagingFile = $"/tmp/mf-staging-{backupId}.yaml";
            var mergedFile = $"/tmp/mf-merged-{backupId}.yaml";
            var testDir = $"/tmp/mf-testdir-{backupId}";
            var deployScriptFile = $"/tmp/mf-deploy-{backupId}.sh";

            var log = new StringBuilder();
            void AppendLog(string line) => log.AppendLine($"[{DateTime.Now:HH:mm:ss}] {line}");

            using var session = await ConnectAsync(configInput, "router-push-deploy", trustFingerprint, cancellationToken).ConfigureAwait(false);
            AppendLog($"已连接 {session.Host}（指纹 {session.Fingerprint}），backupId={backupId}，模式={profileMode}，目标={targetFile}");

            // Stage 1: 远端备份至 /tmp（umask 077 收紧权限，绝不占用 /overlay 闪存，并按最大数量裁剪旧快照）
            reportProgress("backup", "running", "正在路由器 /tmp 创建推送前安全备份...");
            var backupCmd = $$"""
set -eu
umask 077
BACKUP_ROOT='/tmp/mihomo-forge-backup'
BACKUP_DIR={{ShQuote(backupDir)}}
TARGET_FILE={{ShQuote(targetFile)}}
mkdir -p "$BACKUP_ROOT" "$BACKUP_DIR"
chmod 700 "$BACKUP_ROOT" "$BACKUP_DIR"
TARGET_EXISTED=0
if [ -f "$TARGET_FILE" ]; then
  cp -p "$TARGET_FILE" "$BACKUP_DIR/target.yaml"
  TARGET_EXISTED=1
fi
HOOK_EXISTED=0
if [ -f /etc/nikki/scripts/forge-mixin-hook.sh ]; then
  cp -p /etc/nikki/scripts/forge-mixin-hook.sh "$BACKUP_DIR/forge-mixin-hook.sh"
  HOOK_EXISTED=1
fi
if [ -f /etc/init.d/nikki ]; then
  cp -p /etc/init.d/nikki "$BACKUP_DIR/init-nikki"
fi
for _cfg in nikki dhcp firewall; do
  if [ -f "/etc/config/$_cfg" ]; then
    cp -p "/etc/config/$_cfg" "$BACKUP_DIR/config-$_cfg"
  fi
done
printf 'TARGET_FILE=%s\nPROFILE_MODE=%s\nTARGET_EXISTED=%s\nHOOK_EXISTED=%s\n' "$TARGET_FILE" {{ShQuote(profileMode)}} "$TARGET_EXISTED" "$HOOK_EXISTED" > "$BACKUP_DIR/meta.env"
_bk_keep=0
for _old in $(ls -1r "$BACKUP_ROOT" 2>/dev/null || true); do
  case "$_old" in
    [0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]-*)
      _bk_keep=$((_bk_keep + 1))
      if [ "$_bk_keep" -gt {{MaxRemoteBackupsToKeep}} ]; then
        rm -rf -- "$BACKUP_ROOT/$_old" 2>/dev/null || true
      fi
      ;;
  esac
done
echo "BACKUP_OK:$BACKUP_DIR:EXISTED=$TARGET_EXISTED"
""";
            CommandResult backupRes;
            try
            {
                backupRes = await RunCommandAsync(session.Client, backupCmd, StandardCommandTimeout, cancellationToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                var err = "远端备份异常：" + ex.Message;
                AppendLog(err);
                reportProgress("backup", "error", err);
                if (session.Client.IsConnected)
                {
                    await TryRemoveBackupDirAsync(session.Client, backupDir, cancellationToken).ConfigureAwait(false);
                }
                return new RouterPushResult
                {
                    Ok = false,
                    AbortedAtPrecheck = false,
                    BackupId = string.Empty,
                    Error = err,
                    Log = log.ToString().TrimEnd(),
                    FingerprintUpdated = session.NewlyTrusted
                };
            }

            if (backupRes.ExitCode != 0)
            {
                var err = FormatCommandError("远端备份失败", backupRes);
                AppendLog(err);
                reportProgress("backup", "error", err);
                if (session.Client.IsConnected)
                {
                    await TryRemoveBackupDirAsync(session.Client, backupDir, cancellationToken).ConfigureAwait(false);
                }
                return new RouterPushResult
                {
                    Ok = false,
                    AbortedAtPrecheck = false,
                    BackupId = string.Empty,
                    Error = err,
                    Log = log.ToString().TrimEnd(),
                    FingerprintUpdated = session.NewlyTrusted
                };
            }
            AppendLog("备份完成：" + FirstNonEmptyLine(backupRes.Stdout));
            reportProgress("backup", "done", $"已备份当前配置至 {backupDir}");

            // Stage 2: SCP（或小分片 Base64 回退）+ SHA256 安全上传至暂存路径
            reportProgress("upload", "running", "正在上传暂存配置并校验远端 SHA256...");
            int uploadedBytes;
            string verifiedSha;
            string transferMethod;
            try
            {
                (uploadedBytes, verifiedSha, transferMethod) = await UploadFileVerifiedAsync(
                    session,
                    stagingFile,
                    payload.YamlContent,
                    cancellationToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                var err = "上传暂存配置失败：" + ex.Message;
                AppendLog(err);
                reportProgress("upload", "error", err);
                if (session.Client.IsConnected)
                {
                    await TryCleanTempFilesAsync(session.Client, cancellationToken, stagingFile, stagingFile + ".b64", mergedFile).ConfigureAwait(false);
                    await TryRemoveBackupDirAsync(session.Client, backupDir, cancellationToken).ConfigureAwait(false);
                }
                return new RouterPushResult
                {
                    Ok = false,
                    AbortedAtPrecheck = false,
                    BackupId = string.Empty,
                    Error = err,
                    Log = log.ToString().TrimEnd(),
                    FingerprintUpdated = session.NewlyTrusted
                };
            }
            AppendLog($"上传成功（{transferMethod}）：{stagingFile}（{uploadedBytes} 字节，SHA256={verifiedSha[..16]}...）");
            reportProgress("upload", "done", $"已通过 {transferMethod.ToUpperInvariant()} 上传 {uploadedBytes} 字节并通过 SHA256 校验");

            // Stage 3: 远端真机 mihomo -t 预检（独立 /tmp/mf-testdir 隔离，避开运行中 mihomo 的 bbolt cache.db 排他锁；失败立即中止，绝不修改线上文件）
            reportProgress("precheck", "running", "正在路由器独立沙箱目录执行 mihomo -t 配置预检...");
            var yqErrFile = mergedFile + ".yq.err";
            CommandResult precheckRes;
            try
            {
                if (profileMode == "standalone")
                {
                    var precheckCmd = $$"""
set -eu
TEST_DIR={{ShQuote(testDir)}}
trap 'rm -rf -- "$TEST_DIR" 2>/dev/null || true' EXIT
rm -rf -- "$TEST_DIR" && mkdir -p -- "$TEST_DIR"
for _f in geoip.metadb Country.mmdb country.mmdb geoip.dat geosite.dat ASN.mmdb providers ruleset; do
  if [ -e "/etc/nikki/run/$_f" ]; then ln -s "/etc/nikki/run/$_f" "$TEST_DIR/$_f"; fi
done
SAFE_PATHS="/etc/nikki/run:/tmp" mihomo -t -d "$TEST_DIR" -f {{ShQuote(stagingFile)}} 2>&1
""";
                    precheckRes = await RunCommandAsync(session.Client, precheckCmd, PrecheckCommandTimeout, cancellationToken).ConfigureAwait(false);
                }
                else
                {
                    var mixinPrecheckCmd = $$"""
set -eu
TEST_DIR={{ShQuote(testDir)}}
YQ_ERR={{ShQuote(yqErrFile)}}
trap 'rm -rf -- "$TEST_DIR" "$YQ_ERR" 2>/dev/null || true' EXIT
ACTIVE_SPEC=$(uci -q get nikki.config.profile 2>/dev/null || true)
ACTIVE_FILE=""
case "$ACTIVE_SPEC" in
  *..* | */*)
    echo "Mixin 预检失败：nikki.config.profile 包含非法路径字符（$ACTIVE_SPEC）" >&2
    exit 2
    ;;
  file:*)
    ACTIVE_FILE="/etc/nikki/profiles/${ACTIVE_SPEC#file:}"
    ;;
  subscription:*)
    _sub="${ACTIVE_SPEC#subscription:}"
    if [ -f "/etc/nikki/subscriptions/${_sub}.yaml" ]; then
      ACTIVE_FILE="/etc/nikki/subscriptions/${_sub}.yaml"
    elif [ -f "/etc/nikki/subscriptions/${_sub}" ]; then
      ACTIVE_FILE="/etc/nikki/subscriptions/${_sub}"
    fi
    ;;
esac
if [ -z "$ACTIVE_FILE" ] || [ ! -f "$ACTIVE_FILE" ]; then
  echo "Mixin 预检失败：未找到当前生效的主配置（nikki.config.profile=$ACTIVE_SPEC）" >&2
  exit 2
fi
if ! command -v yq >/dev/null 2>&1; then
  echo "Mixin 预检失败：路由器未安装 yq，无法模拟合并 /etc/nikki/mixin.yaml" >&2
  exit 3
fi
if ! yq eval-all '... comments="" | . as $item ireduce ({}; . * $item) | .proxies = .nikki-proxies + .proxies | del(.nikki-proxies) | .proxy-groups = .nikki-proxy-groups + .proxy-groups | del(.nikki-proxy-groups) | .rules = .nikki-rules + .rules | del(.nikki-rules) | explode(.)' "$ACTIVE_FILE" {{ShQuote(stagingFile)}} > {{ShQuote(mergedFile)}} 2>"$YQ_ERR"; then
  if ! yq eval-all 'select(fileIndex == 0) * select(fileIndex == 1)' "$ACTIVE_FILE" {{ShQuote(stagingFile)}} > {{ShQuote(mergedFile)}} 2>"$YQ_ERR"; then
    if ! yq -M ". * load(\"{{stagingFile}}\")" "$ACTIVE_FILE" > {{ShQuote(mergedFile)}} 2>"$YQ_ERR"; then
      echo "Mixin 预检失败：yq 合并配置失败" >&2
      cat -- "$YQ_ERR" >&2 2>/dev/null || true
      exit 4
    fi
  fi
fi
rm -f -- "$YQ_ERR" 2>/dev/null || true
_LISTEN_RAW=$(yq -r '.dns.listen // ""' {{ShQuote(mergedFile)}} 2>/dev/null || true)
_DNS_PORT=$(printf '%s\n' "$_LISTEN_RAW" | sed -n 's/.*:\([0-9][0-9]*\)$/\1/p' | head -n 1)
[ -n "$_DNS_PORT" ] || _DNS_PORT="1053"
_LOOPBACK="udp://127.0.0.1:${_DNS_PORT}"
LOOPBACK="$_LOOPBACK" yq -M -i '
  .dns."proxy-server-nameserver" = (
    (.dns."proxy-server-nameserver" // [])
    | map(select(test("(?i)(127\\.|localhost|0\\.0\\.0\\.0|\\[::1\\])") | not))
  ) |
  if (.dns."proxy-server-nameserver" | length) == 0 then
    .dns."proxy-server-nameserver" = ["https://223.5.5.5/dns-query", "https://doh.pub/dns-query"]
  else . end |
  if ((.dns."default-nameserver" // []) | length) == 0 then
    .dns."default-nameserver" = ["223.5.5.5", "119.29.29.29"]
  else . end |
  if ((.dns."proxy-server-nameserver-policy" // {}) | length) > 0 then
    .dns."proxy-server-nameserver-policy" |= with_entries(
      .value = (
        [.value] | flatten
        | map(if test("(?i)^((udp|tcp)://)?(127\\.[0-9.]+|localhost|0\\.0\\.0\\.0|\\[::1\\]):[0-9]+$") then strenv(LOOPBACK) else . end)
        | unique
      )
    )
  else . end |
  if ((.hosts // {}) | length) > 0 then
    .dns."use-hosts" = true |
    .dns."proxy-server-nameserver-policy" = (
      (.dns."proxy-server-nameserver-policy" // {}) as $existing |
      (
        (.hosts // {})
        | to_entries
        | map(select(.key | test("^([0-9]{1,3}\\.){3}[0-9]{1,3}$|:") | not))
        | map({"key": .key, "value": [strenv(LOOPBACK)]})
        | from_entries
      ) * $existing
    )
  else . end |
  if ((.dns."enhanced-mode" // "fake-ip") == "fake-ip") and (((.dns."fake-ip-filter-mode" // "blacklist") | downcase) != "whitelist") and (((.hosts // {}) | length) > 0) then
    .dns."fake-ip-filter" = (
      ((.dns."fake-ip-filter" // []) + (
        (.hosts // {})
        | to_entries
        | map(.value)
        | flatten
        | map(select(tag == "!!str"))
        | map(select(test("^([0-9]{1,3}\\.){3}[0-9]{1,3}$|:") | not))
      )) | unique
    )
  else . end
' {{ShQuote(mergedFile)}} 2>&1 || true
rm -rf -- "$TEST_DIR" && mkdir -p -- "$TEST_DIR"
for _f in geoip.metadb Country.mmdb country.mmdb geoip.dat geosite.dat ASN.mmdb providers ruleset; do
  if [ -e "/etc/nikki/run/$_f" ]; then ln -s "/etc/nikki/run/$_f" "$TEST_DIR/$_f"; fi
done
SAFE_PATHS="/etc/nikki/run:/tmp" mihomo -t -d "$TEST_DIR" -f {{ShQuote(mergedFile)}} 2>&1
""";
                    precheckRes = await RunCommandAsync(session.Client, mixinPrecheckCmd, PrecheckCommandTimeout, cancellationToken).ConfigureAwait(false);
                }
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                var err = $"远端 mihomo -t 预检异常中止（线上配置未被修改）：{ex.Message}";
                AppendLog(err);
                reportProgress("precheck", "error", err);
                if (session.Client.IsConnected)
                {
                    await TryCleanTempFilesAsync(session.Client, cancellationToken, stagingFile, mergedFile, yqErrFile, stagingFile + ".b64", testDir).ConfigureAwait(false);
                    await TryRemoveBackupDirAsync(session.Client, backupDir, cancellationToken).ConfigureAwait(false);
                }
                return new RouterPushResult
                {
                    Ok = false,
                    AbortedAtPrecheck = true,
                    BackupId = string.Empty,
                    Error = err,
                    Log = log.ToString().TrimEnd(),
                    FingerprintUpdated = session.NewlyTrusted
                };
            }

            var precheckOutput = CombineOutput(precheckRes);
            AppendLog($"mihomo -t 预检退出码={precheckRes.ExitCode}");
            if (!string.IsNullOrWhiteSpace(precheckOutput))
            {
                AppendLog(precheckOutput);
            }

            if (precheckRes.ExitCode != 0)
            {
                if (session.Client.IsConnected)
                {
                    await TryCleanTempFilesAsync(session.Client, cancellationToken, stagingFile, mergedFile, yqErrFile, stagingFile + ".b64", testDir).ConfigureAwait(false);
                    await TryRemoveBackupDirAsync(session.Client, backupDir, cancellationToken).ConfigureAwait(false);
                }
                var errSummary = string.IsNullOrWhiteSpace(precheckOutput)
                    ? $"远端 mihomo -t 预检失败（退出码 {precheckRes.ExitCode}），已中止推送，线上配置未被修改。"
                    : $"远端 mihomo -t 预检未通过（线上配置未被修改）：{FirstMeaningfulErrorLine(precheckOutput)}";
                reportProgress("precheck", "error", "远端 mihomo -t 预检未通过，已中止推送（线上配置未被修改）");
                return new RouterPushResult
                {
                    Ok = false,
                    AbortedAtPrecheck = true,
                    BackupId = string.Empty,
                    Error = errSummary,
                    Log = log.ToString().TrimEnd(),
                    FingerprintUpdated = session.NewlyTrusted
                };
            }

            await TryCleanTempFilesAsync(session.Client, cancellationToken, mergedFile, yqErrFile, testDir).ConfigureAwait(false);
            reportProgress("precheck", "done", "远端 mihomo -t 预检通过");

            // Stage 4: 同文件系统原子替换目标文件 + 按勾选执行部署脚本 / 重启 Nikki
            reportProgress("apply", "running", "正在原子替换目标配置并应用路由器设置...");
            var targetDir = profileMode == "mixin" ? "/etc/nikki" : "/etc/nikki/profiles";
            var sameFsTemp = $"{targetFile}.mf-tmp-{backupId}";
            var installFileCmd = $"""
set -eu
mkdir -p {ShQuote(targetDir)}
cp {ShQuote(stagingFile)} {ShQuote(sameFsTemp)}
chmod 644 {ShQuote(sameFsTemp)}
mv -f {ShQuote(sameFsTemp)} {ShQuote(targetFile)}
rm -f -- {ShQuote(stagingFile)}
echo "APPLIED_FILE:{targetFile}"
""";
            CommandResult installRes;
            try
            {
                installRes = await RunCommandAsync(session.Client, installFileCmd, StandardCommandTimeout, cancellationToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                var err = "原子替换目标配置文件异常（可使用「回滚到推送前」恢复）：" + ex.Message;
                AppendLog(err);
                if (session.Client.IsConnected)
                {
                    await TryCleanTempFilesAsync(session.Client, cancellationToken, stagingFile, sameFsTemp).ConfigureAwait(false);
                }
                reportProgress("apply", "error", err);
                return new RouterPushResult
                {
                    Ok = false,
                    AbortedAtPrecheck = false,
                    BackupId = backupId,
                    Error = err,
                    Log = log.ToString().TrimEnd(),
                    FingerprintUpdated = session.NewlyTrusted
                };
            }

            if (installRes.ExitCode != 0)
            {
                var err = FormatCommandError("原子替换目标配置文件失败", installRes);
                AppendLog(err);
                if (session.Client.IsConnected)
                {
                    await TryCleanTempFilesAsync(session.Client, cancellationToken, stagingFile, sameFsTemp).ConfigureAwait(false);
                }
                reportProgress("apply", "error", err);
                return new RouterPushResult
                {
                    Ok = false,
                    AbortedAtPrecheck = false,
                    BackupId = backupId,
                    Error = err,
                    Log = log.ToString().TrimEnd(),
                    FingerprintUpdated = session.NewlyTrusted
                };
            }
            AppendLog($"已原子写入目标配置：{targetFile}");

            var needScriptRun = payload.ApplyUci || payload.ApplyStaticDhcp || payload.DisableFlowOffload || payload.RestartNikki;
            if (needScriptRun)
            {
                if (!string.IsNullOrWhiteSpace(payload.DeployScript))
                {
                    try
                    {
                        await UploadFileVerifiedAsync(
                            session,
                            deployScriptFile,
                            payload.DeployScript,
                            cancellationToken).ConfigureAwait(false);

                        var applyStatic = payload.ApplyStaticDhcp ? "1" : "0";
                        var applyFlow = payload.DisableFlowOffload ? "1" : "0";
                        var applyUci = payload.ApplyUci ? "1" : "0";
                        var applyRestart = payload.RestartNikki ? "1" : "0";

                        var runDeployCmd =
                            $"APPLY_STATIC_DHCP={applyStatic} APPLY_FLOW_OFFLOAD={applyFlow} APPLY_UCI={applyUci} APPLY_RESTART={applyRestart} " +
                            $"sh {ShQuote(deployScriptFile)} 2>&1";
                        var deployRes = await RunCommandAsync(session.Client, runDeployCmd, DeployCommandTimeout, cancellationToken).ConfigureAwait(false);
                        var deployOut = CombineOutput(deployRes);
                        if (!string.IsNullOrWhiteSpace(deployOut))
                        {
                            AppendLog(deployOut);
                        }

                        if (deployRes.ExitCode != 0)
                        {
                            var err = $"部署脚本执行失败（退出码 {deployRes.ExitCode}）：{FirstMeaningfulErrorLine(deployOut)}";
                            AppendLog(err);
                            reportProgress("apply", "error", "部署脚本执行失败，可使用「回滚到推送前」恢复");
                            return new RouterPushResult
                            {
                                Ok = false,
                                AbortedAtPrecheck = false,
                                BackupId = backupId,
                                Error = err,
                                Log = log.ToString().TrimEnd(),
                                FingerprintUpdated = session.NewlyTrusted
                            };
                        }
                    }
                    catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
                    {
                        throw;
                    }
                    catch (Exception ex)
                    {
                        var err = $"执行部署脚本期间 SSH 异常或超时（目标配置已写入，可使用「回滚到推送前」恢复）：{ex.Message}";
                        AppendLog(err);
                        reportProgress("apply", "error", err);
                        return new RouterPushResult
                        {
                            Ok = false,
                            AbortedAtPrecheck = false,
                            BackupId = backupId,
                            Error = err,
                            Log = log.ToString().TrimEnd(),
                            FingerprintUpdated = session.NewlyTrusted
                        };
                    }
                    finally
                    {
                        if (session.Client.IsConnected)
                        {
                            await TryCleanTempFilesAsync(session.Client, cancellationToken, deployScriptFile, deployScriptFile + ".b64").ConfigureAwait(false);
                        }
                    }
                }
                else if (payload.RestartNikki)
                {
                    CommandResult restartRes;
                    try
                    {
                        restartRes = await RunCommandAsync(
                            session.Client,
                            "/etc/init.d/nikki restart 2>&1",
                            DeployCommandTimeout,
                            cancellationToken).ConfigureAwait(false);
                    }
                    catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
                    {
                        throw;
                    }
                    catch (Exception ex)
                    {
                        var err = $"重启 Nikki 服务期间 SSH 异常或超时（可使用「回滚到推送前」恢复）：{ex.Message}";
                        AppendLog(err);
                        reportProgress("apply", "error", err);
                        return new RouterPushResult
                        {
                            Ok = false,
                            AbortedAtPrecheck = false,
                            BackupId = backupId,
                            Error = err,
                            Log = log.ToString().TrimEnd(),
                            FingerprintUpdated = session.NewlyTrusted
                        };
                    }

                    var restartOut = CombineOutput(restartRes);
                    if (!string.IsNullOrWhiteSpace(restartOut)) AppendLog(restartOut);
                    if (restartRes.ExitCode != 0)
                    {
                        var err = FormatCommandError("重启 Nikki 服务失败", restartRes);
                        AppendLog(err);
                        reportProgress("apply", "error", err);
                        return new RouterPushResult
                        {
                            Ok = false,
                            AbortedAtPrecheck = false,
                            BackupId = backupId,
                            Error = err,
                            Log = log.ToString().TrimEnd(),
                            FingerprintUpdated = session.NewlyTrusted
                        };
                    }
                }
            }

            reportProgress("apply", "done", "配置已原子应用并完成路由器重载");

            // Stage 5: 实机回验（Nikki 状态、nftables 白名单链、overlay/RAM、app.log）
            reportProgress("verify", "running", "正在采集 Nikki 状态、nftables 隔离链与资源回验...");
            const string verifyScript = """
printf '===NIKKI_STATUS===\n'
if [ -x /etc/init.d/nikki ]; then /etc/init.d/nikki status 2>&1 || true; else printf 'not-installed\n'; fi
printf '\n===NFT_DNS===\n'
nft list chain inet nikki lan_dns_hijack 2>/dev/null || true
printf '\n===NFT_PROXY===\n'
(nft list chain inet nikki lan_tproxy 2>/dev/null || nft list chain inet nikki lan_redirect 2>/dev/null || true)
printf '\n===NFT_FALLBACK===\n'
nft list chains inet nikki 2>/dev/null | head -n 40 || true
printf '\n===DF===\n'
(df -P -h /overlay 2>/dev/null || df -h /overlay 2>/dev/null || df -P -h / 2>/dev/null || df -h / 2>/dev/null || true)
printf '\n===MEMINFO===\n'
cat /proc/meminfo 2>/dev/null || true
printf '\n===FREE===\n'
free -m 2>/dev/null || true
printf '\n===APP_LOG===\n'
if [ -f /etc/nikki/run/app.log ]; then
  tail -n 30 /etc/nikki/run/app.log 2>/dev/null || true
elif [ -f /var/log/nikki/app.log ]; then
  tail -n 30 /var/log/nikki/app.log 2>/dev/null || true
elif [ -f /tmp/nikki/app.log ]; then
  tail -n 30 /tmp/nikki/app.log 2>/dev/null || true
fi
printf '\n===END===\n'
""";

            CommandResult verifyRes;
            try
            {
                if (payload.RestartNikki)
                {
                    await Task.Delay(1500, cancellationToken).ConfigureAwait(false);
                }

                verifyRes = await RunCommandAsync(session.Client, verifyScript, StandardCommandTimeout, cancellationToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                var err = $"配置已应用，但实机回验阶段 SSH 异常或超时（如需恢复可使用备份 {backupId} 一键回滚）：{ex.Message}";
                AppendLog(err);
                reportProgress("verify", "error", err);
                return new RouterPushResult
                {
                    Ok = false,
                    AbortedAtPrecheck = false,
                    BackupId = backupId,
                    Error = err,
                    Log = log.ToString().TrimEnd(),
                    FingerprintUpdated = session.NewlyTrusted
                };
            }
            var verifySections = SplitSections(verifyRes.Stdout);

            var nikkiStatus = NormalizeNikkiStatus(GetSection(verifySections, "NIKKI_STATUS"));
            var nftDns = GetSection(verifySections, "NFT_DNS").Trim();
            var nftProxy = GetSection(verifySections, "NFT_PROXY").Trim();
            var nftSummaryParts = new List<string>();
            if (!string.IsNullOrEmpty(nftDns)) nftSummaryParts.Add(nftDns);
            if (!string.IsNullOrEmpty(nftProxy)) nftSummaryParts.Add(nftProxy);
            var nftSummary = nftSummaryParts.Count > 0
                ? string.Join("\n\n", nftSummaryParts)
                : GetSection(verifySections, "NFT_FALLBACK").Trim();
            var (overlayAvail, _) = ParseDfUsage(GetSection(verifySections, "DF"));
            var memAvailMb = ParseAvailableMemoryMb(GetSection(verifySections, "MEMINFO"), GetSection(verifySections, "FREE"));
            var appLogTail = GetSection(verifySections, "APP_LOG").Trim();

            AppendLog($"实机回验完成：nikki={nikkiStatus}, overlay可用={overlayAvail}, 可用内存={memAvailMb}MB");
            reportProgress("verify", "done", $"实机回验完成（Nikki: {nikkiStatus}）");

            return new RouterPushResult
            {
                Ok = true,
                AbortedAtPrecheck = false,
                BackupId = backupId,
                Error = null,
                Log = log.ToString().TrimEnd(),
                Verification = new RouterPushVerification
                {
                    NikkiStatus = nikkiStatus,
                    NftSummary = nftSummary,
                    OverlayAvail = overlayAvail,
                    MemAvailMb = memAvailMb,
                    AppLogTail = appLogTail
                },
                FingerprintUpdated = session.NewlyTrusted
            };
        }, cancellationToken);
    }

    /* ---- 公开操作 5：一键回滚至推送前快照 ---- */

    internal static Task<RouterRollbackResult> RollbackAsync(
        RouterConfigStore.RouterConfigInput? configInput,
        string backupId,
        string? trustFingerprint,
        CancellationToken cancellationToken)
    {
        return Task.Run(async () =>
        {
            if (!IsValidBackupId(backupId))
            {
                throw new ArgumentException("无效的 backupId 格式，已拒绝回滚请求。");
            }

            var cleanBackupId = backupId.Trim();
            var backupDir = $"/tmp/mihomo-forge-backup/{cleanBackupId}";

            using var session = await ConnectAsync(configInput, "router-rollback", trustFingerprint, cancellationToken).ConfigureAwait(false);

            var rollbackScript = $$"""
set -eu
BACKUP_DIR={{ShQuote(backupDir)}}
if [ ! -d "$BACKUP_DIR" ]; then
  echo "未找到备份目录：$BACKUP_DIR（路由器可能已重启或快照已清理）" >&2
  exit 2
fi
TARGET_FILE=$(sed -n 's/^TARGET_FILE=//p' "$BACKUP_DIR/meta.env" 2>/dev/null | head -n 1 || true)
TARGET_EXISTED=$(sed -n 's/^TARGET_EXISTED=//p' "$BACKUP_DIR/meta.env" 2>/dev/null | head -n 1 || true)
HOOK_EXISTED=$(sed -n 's/^HOOK_EXISTED=//p' "$BACKUP_DIR/meta.env" 2>/dev/null | head -n 1 || true)
case "$TARGET_FILE" in
  /etc/nikki/*)
    case "$TARGET_FILE" in
      *..*)
        echo "备份元数据中的目标路径非法：$TARGET_FILE" >&2
        exit 3
        ;;
    esac
    if [ "$TARGET_EXISTED" = "1" ] && [ -f "$BACKUP_DIR/target.yaml" ]; then
      cp -p "$BACKUP_DIR/target.yaml" "${TARGET_FILE}.mf-rb"
      mv -f "${TARGET_FILE}.mf-rb" "$TARGET_FILE"
      echo "[rollback] 已恢复配置文件：$TARGET_FILE"
    elif [ "$TARGET_EXISTED" = "0" ] && [ -n "$TARGET_FILE" ]; then
      rm -f -- "$TARGET_FILE"
      echo "[rollback] 已移除推送新增的配置文件：$TARGET_FILE"
    fi
    ;;
esac
if [ -f "$BACKUP_DIR/init-nikki" ]; then
  cp -p "$BACKUP_DIR/init-nikki" "/etc/init.d/.nikki.mf-rb"
  chmod 755 "/etc/init.d/.nikki.mf-rb"
  mv -f "/etc/init.d/.nikki.mf-rb" /etc/init.d/nikki
  echo "[rollback] 已恢复 /etc/init.d/nikki"
fi
if [ "$HOOK_EXISTED" = "1" ] && [ -f "$BACKUP_DIR/forge-mixin-hook.sh" ]; then
  mkdir -p /etc/nikki/scripts
  cp -p "$BACKUP_DIR/forge-mixin-hook.sh" "/etc/nikki/scripts/.forge-mixin-hook.sh.mf-rb"
  chmod 755 "/etc/nikki/scripts/.forge-mixin-hook.sh.mf-rb"
  mv -f "/etc/nikki/scripts/.forge-mixin-hook.sh.mf-rb" /etc/nikki/scripts/forge-mixin-hook.sh
  echo "[rollback] 已恢复 /etc/nikki/scripts/forge-mixin-hook.sh"
elif [ "$HOOK_EXISTED" = "0" ]; then
  rm -f -- /etc/nikki/scripts/forge-mixin-hook.sh
fi
for _cfg in nikki dhcp firewall; do
  if [ -f "$BACKUP_DIR/config-$_cfg" ]; then
    cp -p "$BACKUP_DIR/config-$_cfg" "/etc/config/${_cfg}.mf-rb"
    mv -f "/etc/config/${_cfg}.mf-rb" "/etc/config/$_cfg"
    echo "[rollback] 已恢复 /etc/config/$_cfg"
  fi
done
/etc/init.d/dnsmasq reload 2>&1 || true
/etc/init.d/firewall reload 2>&1 || true
/etc/init.d/nikki restart 2>&1
sleep 1
printf '===NIKKI_STATUS===\n'
if [ -x /etc/init.d/nikki ]; then /etc/init.d/nikki status 2>&1 || true; else printf 'unknown\n'; fi
printf '\n===END===\n'
""";

            var res = await RunCommandAsync(session.Client, rollbackScript, DeployCommandTimeout, cancellationToken).ConfigureAwait(false);
            if (res.ExitCode != 0)
            {
                var err = FormatCommandError("回滚执行失败", res);
                return new RouterRollbackResult
                {
                    Ok = false,
                    Error = err,
                    Log = CombineOutput(res),
                    NikkiStatus = string.Empty,
                    FingerprintUpdated = session.NewlyTrusted
                };
            }

            var sections = SplitSections(res.Stdout);
            var status = NormalizeNikkiStatus(GetSection(sections, "NIKKI_STATUS"));
            var cleanLog = res.Stdout.Split("===NIKKI_STATUS===", StringSplitOptions.None)[0].Trim();

            return new RouterRollbackResult
            {
                Ok = true,
                Error = null,
                Log = cleanLog,
                NikkiStatus = status,
                FingerprintUpdated = session.NewlyTrusted
            };
        }, cancellationToken);
    }

    /* ---- SSH 连接、3 种认证模式与 TOFU 主机指纹校验 ---- */

    private static (ConnectionInfo ConnectionInfo, List<IDisposable> Disposables) BuildConnectionInfo(
        RouterConfigStore.ResolvedRouterCredentials creds)
    {
        var disposables = new List<IDisposable>();
        var authMethods = new List<AuthenticationMethod>();

        try
        {
            switch (creds.AuthMode)
            {
                case "none":
                {
                    var noneAuth = new NoneAuthenticationMethod(creds.Username);
                    var emptyPwdAuth = new PasswordAuthenticationMethod(creds.Username, string.Empty);
                    var emptyKbdAuth = new KeyboardInteractiveAuthenticationMethod(creds.Username);
                    emptyKbdAuth.AuthenticationPrompt += (_, e) =>
                    {
                        foreach (var prompt in e.Prompts)
                        {
                            prompt.Response = string.Empty;
                        }
                    };
                    authMethods.Add(noneAuth);
                    authMethods.Add(emptyPwdAuth);
                    authMethods.Add(emptyKbdAuth);
                    disposables.Add(emptyPwdAuth);
                    disposables.Add(emptyKbdAuth);
                    break;
                }

                case "key":
                {
                    if (string.IsNullOrWhiteSpace(creds.KeyPath) || !File.Exists(creds.KeyPath))
                    {
                        throw new FileNotFoundException("未找到指定的 SSH 私钥文件，请重新选择私钥路径。", creds.KeyPath);
                    }

                    PrivateKeyFile keyFile;
                    try
                    {
                        keyFile = string.IsNullOrEmpty(creds.KeyPassphrase)
                            ? new PrivateKeyFile(creds.KeyPath)
                            : new PrivateKeyFile(creds.KeyPath, creds.KeyPassphrase);
                    }
                    catch (SshPassPhraseNullOrEmptyException)
                    {
                        throw new InvalidOperationException("该 SSH 私钥受口令保护，请填写私钥口令。");
                    }
                    catch (Exception ex)
                    {
                        throw new InvalidOperationException("无法加载 SSH 私钥文件：" + ex.Message, ex);
                    }

                    disposables.Add(keyFile);
                    var keyAuth = new PrivateKeyAuthenticationMethod(creds.Username, keyFile);
                    authMethods.Add(keyAuth);
                    disposables.Add(keyAuth);
                    break;
                }

                default:
                {
                    var pwd = creds.Password ?? string.Empty;
                    var pwdAuth = new PasswordAuthenticationMethod(creds.Username, pwd);
                    var kbdAuth = new KeyboardInteractiveAuthenticationMethod(creds.Username);
                    kbdAuth.AuthenticationPrompt += (_, e) =>
                    {
                        foreach (var prompt in e.Prompts)
                        {
                            prompt.Response = pwd;
                        }
                    };
                    authMethods.Add(pwdAuth);
                    authMethods.Add(kbdAuth);
                    disposables.Add(pwdAuth);
                    disposables.Add(kbdAuth);
                    break;
                }
            }

            var connectionInfo = new ConnectionInfo(creds.Host, creds.Port, creds.Username, authMethods.ToArray())
            {
                Timeout = ConnectTimeout,
                Encoding = Utf8NoBom
            };

            return (connectionInfo, disposables);
        }
        catch
        {
            foreach (var item in disposables)
            {
                try { item.Dispose(); } catch { }
            }
            throw;
        }
    }

    private static async Task<SshSession> ConnectAsync(
        RouterConfigStore.RouterConfigInput? configInput,
        string action,
        string? trustFingerprint,
        CancellationToken cancellationToken)
    {
        var creds = RouterConfigStore.ResolveCredentials(configInput);

        if (string.IsNullOrWhiteSpace(creds.Host) || creds.Host.Any(char.IsWhiteSpace) || creds.Host.Contains('\0'))
        {
            throw new ArgumentException("路由器主机地址（Host）无效，请填写有效的 IP 或主机名。");
        }
        if (string.IsNullOrWhiteSpace(creds.Username) || creds.Username.Any(char.IsControl))
        {
            throw new ArgumentException("SSH 用户名不能为空或包含控制字符。");
        }

        var (connectionInfo, disposables) = BuildConnectionInfo(creds);

        try
        {
            var previousFingerprint = RouterConfigStore.GetTrustedFingerprint(creds.Host, creds.Port);
            var normalizedTrust = (trustFingerprint ?? string.Empty).Trim();
            var observedFingerprint = string.Empty;
            var observedKeyType = "unknown";
            var hostKeyRejected = false;
            var newlyTrusted = false;

            var client = new SshClient(connectionInfo);
            client.HostKeyReceived += (_, e) =>
            {
                var fp = ComputeSha256Fingerprint(e.HostKey);
                observedFingerprint = fp;
                observedKeyType = string.IsNullOrWhiteSpace(e.HostKeyName) ? "unknown" : e.HostKeyName;

                if (!string.IsNullOrEmpty(previousFingerprint) &&
                    string.Equals(previousFingerprint, fp, StringComparison.Ordinal))
                {
                    e.CanTrust = true;
                }
                else if (!string.IsNullOrEmpty(normalizedTrust) &&
                         string.Equals(normalizedTrust, fp, StringComparison.Ordinal))
                {
                    e.CanTrust = true;
                    newlyTrusted = true;
                }
                else
                {
                    e.CanTrust = false;
                    hostKeyRejected = true;
                }
            };

            using var timeoutCts = new CancellationTokenSource(ConnectTimeout);
            using var linkedCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, timeoutCts.Token);

            try
            {
                await client.ConnectAsync(linkedCts.Token).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
            {
                client.Dispose();
                throw new TimeoutException($"连接路由器 {creds.Host}:{creds.Port} 超时（超过 {ConnectTimeout.TotalSeconds:0} 秒），请检查地址、端口与网络连通性。");
            }
            catch (SshAuthenticationException ex)
            {
                client.Dispose();
                if (newlyTrusted && !string.IsNullOrEmpty(observedFingerprint))
                {
                    RouterConfigStore.SaveTrustedFingerprint(creds.Host, creds.Port, observedFingerprint);
                }
                throw new InvalidOperationException("SSH 认证失败，请检查用户名、密码或私钥口令是否正确。", ex);
            }
            catch (Exception ex)
            {
                client.Dispose();
                if (hostKeyRejected && !string.IsNullOrEmpty(observedFingerprint))
                {
                    throw new RouterFingerprintUntrustedException(
                        creds.Host,
                        creds.Port,
                        observedFingerprint,
                        previousFingerprint,
                        observedKeyType,
                        action);
                }

                if (ex is SocketException or SshOperationTimeoutException)
                {
                    throw new InvalidOperationException($"无法连接到路由器 {creds.Host}:{creds.Port}：{ex.Message}", ex);
                }

                throw;
            }

            if (newlyTrusted && !string.IsNullOrEmpty(observedFingerprint))
            {
                RouterConfigStore.SaveTrustedFingerprint(creds.Host, creds.Port, observedFingerprint);
            }

            return new SshSession
            {
                Client = client,
                Credentials = creds,
                Host = creds.Host,
                Fingerprint = observedFingerprint,
                NewlyTrusted = newlyTrusted,
                Disposables = disposables
            };
        }
        catch
        {
            foreach (var item in disposables)
            {
                try { item.Dispose(); } catch { }
            }
            throw;
        }
    }

    /* ---- SSH 命令执行与 Dropbear 兼容 SCP / 小分片 Base64 + SHA256 文件传输 ---- */

    private static async Task<CommandResult> RunCommandAsync(
        SshClient client,
        string commandText,
        TimeSpan timeout,
        CancellationToken cancellationToken)
    {
        var normalizedCommand = NormalizeLineEndings(commandText);
        using var cmd = client.CreateCommand(normalizedCommand, Utf8NoBom);
        cmd.CommandTimeout = timeout;

        using var timeoutCts = new CancellationTokenSource(timeout);
        using var linkedCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, timeoutCts.Token);
        try
        {
            await cmd.ExecuteAsync(linkedCts.Token).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            throw new TimeoutException($"远端 SSH 命令执行超时（超过 {timeout.TotalSeconds:0} 秒）。");
        }

        return new CommandResult(cmd.ExitStatus ?? -1, cmd.Result ?? string.Empty, cmd.Error ?? string.Empty);
    }

    /// <summary>
    /// 优先通过 ScpClient 流式上传（不受 Dropbear MAX_CMD_LEN 限制，100 KB 仅需数十毫秒），
    /// 并校验远端 SHA256；若路由器未内置 scp 或 SCP 通道失败，自动无缝回退至小分片 Base64（每片 ~1.85 KB）+ SHA256 校验。
    /// </summary>
    private static async Task<(int Bytes, string Sha256Hex, string Method)> UploadFileVerifiedAsync(
        SshSession session,
        string remotePath,
        string content,
        CancellationToken cancellationToken)
    {
        var normalized = NormalizeLineEndings(content);
        var bytes = Utf8NoBom.GetBytes(normalized);
        var expectedSha = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();

        var mkdirCmd = $"mkdir -p -- $(dirname {ShQuote(remotePath)})";
        var mkdirRes = await RunCommandAsync(session.Client, mkdirCmd, StandardCommandTimeout, cancellationToken).ConfigureAwait(false);
        if (mkdirRes.ExitCode != 0)
        {
            throw new IOException(FormatCommandError("初始化远端暂存目录失败", mkdirRes));
        }

        // 1) 主快速路径：ScpClient 独立连接 + TOFU 指纹严格钉扎 + 远端 SHA256 校验
        string? scpFailure = null;
        try
        {
            await UploadViaScpAsync(session, remotePath, bytes, cancellationToken).ConfigureAwait(false);
            var actualSha = await VerifyRemoteSha256Async(session.Client, remotePath, expectedSha, cancellationToken).ConfigureAwait(false);
            return (bytes.Length, actualSha, "scp");
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            scpFailure = ex.Message;
            if (session.Client.IsConnected)
            {
                await TryCleanTempFilesAsync(session.Client, cancellationToken, remotePath).ConfigureAwait(false);
            }
        }

        // 2) 通用回退路径：小分片 Base64（每批 24 行 ≈ 1.85 KB，严守 Dropbear MAX_CMD_LEN）+ base64 -d + SHA256 校验
        if (!session.Client.IsConnected)
        {
            throw new IOException($"SCP 上传失败（{scpFailure}），且 SSH 主会话已断开，无法执行 Base64 回退上传。");
        }

        var b64Path = remotePath + ".b64";
        var initRes = await RunCommandAsync(session.Client, $": > {ShQuote(b64Path)}", StandardCommandTimeout, cancellationToken).ConfigureAwait(false);
        if (initRes.ExitCode != 0)
        {
            throw new IOException(FormatCommandError($"SCP 上传失败（{scpFailure}），回退初始化 Base64 暂存文件失败", initRes));
        }

        try
        {
            if (bytes.Length > 0)
            {
                var wrappedB64 = Convert.ToBase64String(bytes, Base64FormattingOptions.InsertLineBreaks)
                    .Replace("\r\n", "\n", StringComparison.Ordinal);
                var b64Lines = wrappedB64.Split('\n');

                for (var offset = 0; offset < b64Lines.Length; offset += Base64LinesPerChunk)
                {
                    var count = Math.Min(Base64LinesPerChunk, b64Lines.Length - offset);
                    var chunk = string.Join('\n', b64Lines, offset, count);
                    var chunkCmd = $"printf '%s\\n' '{chunk}' >> {ShQuote(b64Path)}";
                    var chunkRes = await RunCommandAsync(session.Client, chunkCmd, StandardCommandTimeout, cancellationToken).ConfigureAwait(false);
                    if (chunkRes.ExitCode != 0)
                    {
                        throw new IOException(FormatCommandError("分片写入远端 Base64 数据失败", chunkRes));
                    }
                }
            }

            var decodeCmd = $$"""
set -eu
if [ -s {{ShQuote(b64Path)}} ]; then
  if command -v base64 >/dev/null 2>&1; then
    base64 -d {{ShQuote(b64Path)}} > {{ShQuote(remotePath)}}
  elif command -v openssl >/dev/null 2>&1; then
    openssl enc -base64 -d -in {{ShQuote(b64Path)}} -out {{ShQuote(remotePath)}}
  else
    echo "NO_BASE64_TOOL" >&2
    exit 127
  fi
else
  : > {{ShQuote(remotePath)}}
fi
rm -f -- {{ShQuote(b64Path)}}
""";
            var decodeRes = await RunCommandAsync(session.Client, decodeCmd, StandardCommandTimeout, cancellationToken).ConfigureAwait(false);
            if (decodeRes.ExitCode != 0)
            {
                throw new IOException(FormatCommandError("远端 Base64 解码失败", decodeRes));
            }

            var actualSha = await VerifyRemoteSha256Async(session.Client, remotePath, expectedSha, cancellationToken).ConfigureAwait(false);
            return (bytes.Length, actualSha, "base64");
        }
        catch
        {
            if (session.Client.IsConnected)
            {
                await TryCleanTempFilesAsync(session.Client, cancellationToken, b64Path).ConfigureAwait(false);
            }
            throw;
        }
    }

    private static async Task UploadViaScpAsync(
        SshSession session,
        string remotePath,
        byte[] bytes,
        CancellationToken cancellationToken)
    {
        var (connInfo, disposables) = BuildConnectionInfo(session.Credentials);
        try
        {
            using var scp = new ScpClient(connInfo, RemotePathTransformation.ShellQuote)
            {
                OperationTimeout = StandardCommandTimeout
            };

            scp.HostKeyReceived += (_, e) =>
            {
                var fp = ComputeSha256Fingerprint(e.HostKey);
                e.CanTrust = !string.IsNullOrEmpty(session.Fingerprint) &&
                             string.Equals(session.Fingerprint, fp, StringComparison.Ordinal);
            };

            using var connectTimeoutCts = new CancellationTokenSource(ConnectTimeout);
            using var linkedConnectCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, connectTimeoutCts.Token);
            await scp.ConnectAsync(linkedConnectCts.Token).ConfigureAwait(false);

            using var cancelReg = cancellationToken.Register(() =>
            {
                try { scp.Disconnect(); } catch { }
            });

            using var stream = new MemoryStream(bytes, writable: false);
            scp.Upload(stream, remotePath);
            cancellationToken.ThrowIfCancellationRequested();

            try
            {
                if (scp.IsConnected) scp.Disconnect();
            }
            catch
            {
                // 忽略 SCP 断开异常。
            }
        }
        finally
        {
            foreach (var item in disposables)
            {
                try { item.Dispose(); } catch { }
            }
        }
    }

    private static async Task<string> VerifyRemoteSha256Async(
        SshClient client,
        string remotePath,
        string expectedSha,
        CancellationToken cancellationToken)
    {
        var verifyCmd = $$"""
set -eu
if command -v sha256sum >/dev/null 2>&1; then
  sha256sum {{ShQuote(remotePath)}} | awk '{print $1}'
elif command -v openssl >/dev/null 2>&1; then
  openssl dgst -sha256 {{ShQuote(remotePath)}} | awk '{print $NF}'
else
  echo "NO_SHA256_TOOL" >&2
  exit 126
fi
""";
        var verifyRes = await RunCommandAsync(client, verifyCmd, StandardCommandTimeout, cancellationToken).ConfigureAwait(false);
        if (verifyRes.ExitCode != 0)
        {
            throw new IOException(FormatCommandError("远端 SHA256 校验失败", verifyRes));
        }

        var actualSha = FirstNonEmptyLine(verifyRes.Stdout).Trim().ToLowerInvariant();
        if (!string.Equals(actualSha, expectedSha, StringComparison.Ordinal))
        {
            await TryCleanTempFilesAsync(client, cancellationToken, remotePath).ConfigureAwait(false);
            throw new IOException($"SHA256 完整性校验不匹配（期望 {expectedSha[..16]}...，实际 {actualSha}），已删除损坏的暂存文件。");
        }

        return actualSha;
    }

    private static async Task<string> ReadRemoteFileOrEmptyAsync(
        SshClient client,
        string remotePath,
        CancellationToken cancellationToken)
    {
        var cmd = $"if [ -f {ShQuote(remotePath)} ]; then cat -- {ShQuote(remotePath)}; fi";
        var res = await RunCommandAsync(client, cmd, StandardCommandTimeout, cancellationToken).ConfigureAwait(false);
        return res.ExitCode == 0 ? res.Stdout : string.Empty;
    }

    private static async Task TryCleanTempFilesAsync(
        SshClient client,
        CancellationToken cancellationToken,
        params string[] paths)
    {
        if (paths.Length == 0) return;
        try
        {
            var validPaths = paths.Where(p => !string.IsNullOrWhiteSpace(p)).ToList();
            if (validPaths.Count == 0) return;

            var tmpDirs = validPaths
                .Where(p => p.StartsWith("/tmp/mf-testdir-", StringComparison.Ordinal) && !p.Contains("..", StringComparison.Ordinal))
                .Select(ShQuote)
                .ToList();
            var regularFiles = validPaths
                .Where(p => !p.StartsWith("/tmp/mf-testdir-", StringComparison.Ordinal))
                .Select(ShQuote)
                .ToList();

            var cmds = new List<string>();
            if (regularFiles.Count > 0) cmds.Add($"rm -f -- {string.Join(' ', regularFiles)} 2>/dev/null || true");
            if (tmpDirs.Count > 0) cmds.Add($"rm -rf -- {string.Join(' ', tmpDirs)} 2>/dev/null || true");
            if (cmds.Count == 0) return;

            await RunCommandAsync(client, string.Join("; ", cmds), TimeSpan.FromSeconds(10), cancellationToken).ConfigureAwait(false);
        }
        catch
        {
            // 临时文件清理失败不掩盖主错误。
        }
    }

    private static async Task TryRemoveBackupDirAsync(
        SshClient client,
        string backupDir,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(backupDir) ||
            !backupDir.StartsWith("/tmp/mihomo-forge-backup/", StringComparison.Ordinal) ||
            backupDir.Contains("..", StringComparison.Ordinal))
        {
            return;
        }

        try
        {
            await RunCommandAsync(
                client,
                $"rm -rf -- {ShQuote(backupDir)} 2>/dev/null || true",
                TimeSpan.FromSeconds(10),
                cancellationToken).ConfigureAwait(false);
        }
        catch
        {
            // 备份目录清理失败不掩盖主错误。
        }
    }

    /* ---- 输出与 OpenWrt UCI / 网络表解析器 ---- */

    private static Dictionary<string, string> SplitSections(string text)
    {
        var result = new Dictionary<string, string>(StringComparer.Ordinal);
        string? currentName = null;
        var current = new StringBuilder();

        foreach (var rawLine in NormalizeLineEndings(text).Split('\n'))
        {
            if (rawLine.StartsWith("===", StringComparison.Ordinal) &&
                rawLine.EndsWith("===", StringComparison.Ordinal) &&
                rawLine.Length > 6)
            {
                if (currentName != null)
                {
                    result[currentName] = current.ToString();
                }

                currentName = rawLine[3..^3].Trim();
                current.Clear();
                if (currentName == "END") break;
                continue;
            }

            if (currentName != null)
            {
                if (current.Length > 0) current.Append('\n');
                current.Append(rawLine);
            }
        }

        if (currentName != null && currentName != "END")
        {
            result[currentName] = current.ToString();
        }

        return result;
    }

    private static string GetSection(Dictionary<string, string> sections, string name)
        => sections.TryGetValue(name, out var value) ? value : string.Empty;

    private static string FirstNonEmptyLine(string text)
    {
        foreach (var line in NormalizeLineEndings(text).Split('\n'))
        {
            var trimmed = line.Trim();
            if (!string.IsNullOrEmpty(trimmed)) return trimmed;
        }
        return string.Empty;
    }

    private static string ParseFirmware(string openwrtRelease)
    {
        var desc = string.Empty;
        var id = string.Empty;
        var release = string.Empty;

        foreach (var rawLine in NormalizeLineEndings(openwrtRelease).Split('\n'))
        {
            var line = rawLine.Trim();
            if (line.StartsWith("DISTRIB_DESCRIPTION=", StringComparison.Ordinal))
            {
                desc = UnquoteShellValue(line["DISTRIB_DESCRIPTION=".Length..]);
            }
            else if (line.StartsWith("DISTRIB_ID=", StringComparison.Ordinal))
            {
                id = UnquoteShellValue(line["DISTRIB_ID=".Length..]);
            }
            else if (line.StartsWith("DISTRIB_RELEASE=", StringComparison.Ordinal))
            {
                release = UnquoteShellValue(line["DISTRIB_RELEASE=".Length..]);
            }
        }

        if (!string.IsNullOrWhiteSpace(desc)) return desc;
        var combined = $"{id} {release}".Trim();
        return string.IsNullOrWhiteSpace(combined) ? "OpenWrt (unknown)" : combined;
    }

    private static string UnquoteShellValue(string raw)
    {
        var s = raw.Trim();
        if (s.Length >= 2 && ((s[0] == '\'' && s[^1] == '\'') || (s[0] == '"' && s[^1] == '"')))
        {
            return s[1..^1].Trim();
        }
        return s;
    }

    private static string NormalizeNikkiStatus(string raw)
    {
        var line = FirstNonEmptyLine(raw).ToLowerInvariant();
        if (string.IsNullOrEmpty(line)) return "unknown";
        if (line.Contains("running", StringComparison.Ordinal)) return "running";
        if (line.Contains("not-installed", StringComparison.Ordinal)) return "not-installed";
        if (line.Contains("inactive", StringComparison.Ordinal)) return "inactive";
        if (line.Contains("stopped", StringComparison.Ordinal)) return "stopped";
        return line;
    }

    private static (string Avail, string UsePct) ParseDfUsage(string dfOutput)
    {
        var lines = NormalizeLineEndings(dfOutput)
            .Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (lines.Length < 2) return (string.Empty, string.Empty);

        // 拼接可能被超长挂载源拆成两行的数据行。
        var dataTokens = new List<string>();
        for (var i = 1; i < lines.Length; i++)
        {
            var parts = lines[i].Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
            dataTokens.AddRange(parts);
            if (dataTokens.Count >= 6) break;
        }

        if (dataTokens.Count >= 5)
        {
            return (dataTokens[3], dataTokens[4]);
        }
        return (string.Empty, string.Empty);
    }

    private static int ParseAvailableMemoryMb(string meminfo, string freeOut)
    {
        long? memAvailKb = null;
        long memFreeKb = 0;
        long buffersKb = 0;
        long cachedKb = 0;

        foreach (var rawLine in NormalizeLineEndings(meminfo).Split('\n'))
        {
            var line = rawLine.Trim();
            if (line.StartsWith("MemAvailable:", StringComparison.Ordinal))
            {
                memAvailKb = ParseLeadingLong(line["MemAvailable:".Length..]);
            }
            else if (line.StartsWith("MemFree:", StringComparison.Ordinal))
            {
                memFreeKb = ParseLeadingLong(line["MemFree:".Length..]) ?? 0;
            }
            else if (line.StartsWith("Buffers:", StringComparison.Ordinal))
            {
                buffersKb = ParseLeadingLong(line["Buffers:".Length..]) ?? 0;
            }
            else if (line.StartsWith("Cached:", StringComparison.Ordinal))
            {
                cachedKb = ParseLeadingLong(line["Cached:".Length..]) ?? 0;
            }
        }

        if (memAvailKb.HasValue && memAvailKb.Value >= 0)
        {
            return (int)(memAvailKb.Value / 1024);
        }
        if (memFreeKb > 0)
        {
            return (int)((memFreeKb + buffersKb + cachedKb) / 1024);
        }

        foreach (var rawLine in NormalizeLineEndings(freeOut).Split('\n'))
        {
            var line = rawLine.Trim();
            if (!line.StartsWith("Mem:", StringComparison.OrdinalIgnoreCase)) continue;
            var parts = line.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length >= 7 && int.TryParse(parts[6], out var avail)) return avail;
            if (parts.Length >= 4 && int.TryParse(parts[3], out var free)) return free;
        }

        return 0;
    }

    private static long? ParseLeadingLong(string text)
    {
        var parts = text.Trim().Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        return parts.Length > 0 && long.TryParse(parts[0], out var value) ? value : null;
    }

    private static bool IsUciTrue(string? raw)
    {
        var s = (raw ?? string.Empty).Trim().ToLowerInvariant();
        return s is "1" or "true" or "yes" or "on";
    }

    private static List<UciSection> ParseUciShow(string output, string expectedPackage)
    {
        var ordered = new List<UciSection>();
        var byId = new Dictionary<string, UciSection>(StringComparer.Ordinal);
        var prefix = expectedPackage + ".";

        UciSection GetOrCreate(string secId)
        {
            if (!byId.TryGetValue(secId, out var sec))
            {
                sec = new UciSection { Id = secId };
                byId[secId] = sec;
                ordered.Add(sec);
            }
            return sec;
        }

        foreach (var rawLine in NormalizeLineEndings(output).Split('\n'))
        {
            var line = rawLine.Trim();
            if (!line.StartsWith(prefix, StringComparison.Ordinal)) continue;
            var eqIdx = line.IndexOf('=');
            if (eqIdx <= prefix.Length) continue;

            var lhs = line[prefix.Length..eqIdx];
            var rhs = line[(eqIdx + 1)..].Trim();
            var dotIdx = lhs.IndexOf('.');

            if (dotIdx < 0)
            {
                var sec = GetOrCreate(lhs);
                var vals = ParseUciValues(rhs);
                sec.Type = vals.Count > 0 ? vals[0] : rhs;
            }
            else
            {
                var secId = lhs[..dotIdx];
                var optName = lhs[(dotIdx + 1)..];
                var sec = GetOrCreate(secId);
                sec.Options[optName] = ParseUciValues(rhs);
            }
        }

        return ordered;
    }

    private static List<string> ParseUciValues(string rhs)
    {
        var values = new List<string>();
        var i = 0;
        var len = rhs.Length;

        while (i < len)
        {
            while (i < len && char.IsWhiteSpace(rhs[i])) i++;
            if (i >= len) break;

            if (rhs[i] == '\'')
            {
                i++;
                var sb = new StringBuilder();
                while (i < len)
                {
                    if (rhs[i] == '\'')
                    {
                        // UCI 使用 '\'' 表示单引号字面量。
                        if (i + 3 < len && rhs[i + 1] == '\\' && rhs[i + 2] == '\'' && rhs[i + 3] == '\'')
                        {
                            sb.Append('\'');
                            i += 4;
                            continue;
                        }
                        i++;
                        break;
                    }
                    sb.Append(rhs[i]);
                    i++;
                }
                values.Add(sb.ToString());
            }
            else
            {
                var start = i;
                while (i < len && !char.IsWhiteSpace(rhs[i])) i++;
                values.Add(rhs[start..i]);
            }
        }

        return values;
    }

    private static (List<string> Ips, List<string> Macs) ExtractNikkiWhitelist(List<UciSection> nikkiSections)
    {
        var ips = new List<string>();
        var macs = new List<string>();
        var seenIps = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var seenMacs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var sec in nikkiSections)
        {
            if (!string.Equals(sec.Type, "lan_access_control", StringComparison.Ordinal)) continue;

            var enabledRaw = sec.GetSingle("enabled");
            if (!string.IsNullOrEmpty(enabledRaw) && !IsUciTrue(enabledRaw)) continue;

            var proxyRaw = sec.GetSingle("proxy");
            var dnsRaw = sec.GetSingle("dns");
            if (!string.IsNullOrEmpty(proxyRaw) && !IsUciTrue(proxyRaw) &&
                !string.IsNullOrEmpty(dnsRaw) && !IsUciTrue(dnsRaw))
            {
                continue;
            }

            foreach (var rawIp in sec.GetList("ip"))
            {
                var ip = rawIp.Trim();
                if (!string.IsNullOrEmpty(ip) && seenIps.Add(ip))
                {
                    ips.Add(ip);
                }
            }

            foreach (var rawMac in sec.GetList("mac"))
            {
                var mac = NormalizeMac(rawMac);
                if (!string.IsNullOrEmpty(mac) && seenMacs.Add(mac))
                {
                    macs.Add(mac);
                }
            }
        }

        return (ips, macs);
    }

    private static List<RouterDhcpHost> ExtractDhcpHosts(List<UciSection> dhcpSections)
    {
        var result = new List<RouterDhcpHost>();
        foreach (var sec in dhcpSections)
        {
            if (!string.Equals(sec.Type, "host", StringComparison.Ordinal)) continue;
            var name = sec.GetSingle("name").Trim();
            var ip = NormalizeIpv4(sec.GetSingle("ip"));
            var macs = sec.GetList("mac").Select(NormalizeMac).Where(m => !string.IsNullOrEmpty(m)).ToList();
            var mac = macs.Count > 0 ? macs[0] : string.Empty;

            if (string.IsNullOrEmpty(ip) && string.IsNullOrEmpty(mac)) continue;
            result.Add(new RouterDhcpHost { Name = name, Ip = ip, Mac = mac });
        }
        return result;
    }

    private sealed class MutableDevice
    {
        public string Name { get; set; } = string.Empty;
        public string Ip { get; set; } = string.Empty;
        public string Mac { get; set; } = string.Empty;
        public HashSet<string> AllMacs { get; } = new(StringComparer.OrdinalIgnoreCase);
        public bool Online { get; set; }
        public string NeighState { get; set; } = string.Empty;
        public bool IsStaticDhcp { get; set; }
        public bool InNikkiWhitelist { get; set; }
    }

    private static List<RouterDeviceEntry> MergeRouterDevices(
        string dhcpLeasesText,
        string ipNeighText,
        string uciDhcpText,
        string uciNikkiText)
    {
        var devices = new List<MutableDevice>();
        var byIp = new Dictionary<string, MutableDevice>(StringComparer.Ordinal);
        var byMac = new Dictionary<string, MutableDevice>(StringComparer.OrdinalIgnoreCase);

        MutableDevice FindOrCreate(string ip, string mac)
        {
            if (!string.IsNullOrEmpty(ip) && byIp.TryGetValue(ip, out var existingByIp))
            {
                if (!string.IsNullOrEmpty(mac))
                {
                    if (string.IsNullOrEmpty(existingByIp.Mac)) existingByIp.Mac = mac;
                    existingByIp.AllMacs.Add(mac);
                    byMac.TryAdd(mac, existingByIp);
                }
                return existingByIp;
            }

            if (!string.IsNullOrEmpty(mac) && byMac.TryGetValue(mac, out var existingByMac))
            {
                if (string.IsNullOrEmpty(existingByMac.Ip) || string.IsNullOrEmpty(ip) || existingByMac.Ip == ip)
                {
                    if (string.IsNullOrEmpty(existingByMac.Ip) && !string.IsNullOrEmpty(ip))
                    {
                        existingByMac.Ip = ip;
                        byIp[ip] = existingByMac;
                    }
                    return existingByMac;
                }
            }

            var created = new MutableDevice { Ip = ip, Mac = mac };
            if (!string.IsNullOrEmpty(mac)) created.AllMacs.Add(mac);
            devices.Add(created);
            if (!string.IsNullOrEmpty(ip)) byIp[ip] = created;
            if (!string.IsNullOrEmpty(mac)) byMac[mac] = created;
            return created;
        }

        // 1) 静态 DHCP（优先级最高的名称与绑定标志）
        var dhcpSections = ParseUciShow(uciDhcpText, "dhcp");
        foreach (var sec in dhcpSections)
        {
            if (!string.Equals(sec.Type, "host", StringComparison.Ordinal)) continue;
            var name = sec.GetSingle("name").Trim();
            var ip = NormalizeIpv4(sec.GetSingle("ip"));
            var macs = sec.GetList("mac").Select(NormalizeMac).Where(m => !string.IsNullOrEmpty(m)).ToList();
            var primaryMac = macs.Count > 0 ? macs[0] : string.Empty;
            if (string.IsNullOrEmpty(ip) && string.IsNullOrEmpty(primaryMac)) continue;

            var dev = FindOrCreate(ip, primaryMac);
            dev.IsStaticDhcp = true;
            if (!string.IsNullOrEmpty(name)) dev.Name = name;
            foreach (var m in macs)
            {
                dev.AllMacs.Add(m);
                byMac.TryAdd(m, dev);
            }
        }

        // 2) 动态 DHCP 租约 (/tmp/dhcp.leases)
        foreach (var rawLine in NormalizeLineEndings(dhcpLeasesText).Split('\n'))
        {
            var parts = rawLine.Trim().Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length < 4) continue;
            var mac = NormalizeMac(parts[1]);
            var ip = NormalizeIpv4(parts[2]);
            var host = parts[3].Trim();
            if (host == "*") host = string.Empty;
            if (string.IsNullOrEmpty(ip) && string.IsNullOrEmpty(mac)) continue;

            var dev = FindOrCreate(ip, mac);
            if (string.IsNullOrEmpty(dev.Name) && !string.IsNullOrEmpty(host))
            {
                dev.Name = host;
            }
        }

        // 3) 实时邻居表 (ip neigh / /proc/net/arp)
        foreach (var rawLine in NormalizeLineEndings(ipNeighText).Split('\n'))
        {
            var line = rawLine.Trim();
            if (string.IsNullOrEmpty(line) || line.StartsWith("IP ", StringComparison.OrdinalIgnoreCase)) continue;
            var parts = line.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length < 2) continue;

            var ip = NormalizeIpv4(parts[0]);
            if (string.IsNullOrEmpty(ip)) continue;

            var mac = string.Empty;
            var state = string.Empty;

            var lladdrIdx = Array.IndexOf(parts, "lladdr");
            if (lladdrIdx >= 0 && lladdrIdx + 1 < parts.Length)
            {
                mac = NormalizeMac(parts[lladdrIdx + 1]);
            }

            // /proc/net/arp 兜底格式：IP HWType Flags MAC Mask Device
            if (string.IsNullOrEmpty(mac) && parts.Length >= 6 && parts[1].StartsWith("0x", StringComparison.OrdinalIgnoreCase))
            {
                var arpMac = NormalizeMac(parts[3]);
                if (!string.IsNullOrEmpty(arpMac) && arpMac != "00:00:00:00:00:00")
                {
                    mac = arpMac;
                    state = parts[2] == "0x2" ? "REACHABLE" : "STALE";
                }
            }
            else
            {
                var last = parts[^1].ToUpperInvariant();
                if (last is "REACHABLE" or "STALE" or "DELAY" or "PROBE" or "PERMANENT" or "FAILED" or "INCOMPLETE" or "NOARP" or "NONE")
                {
                    state = last;
                }
            }

            var isOnline = state is "REACHABLE" or "STALE" or "DELAY" or "PROBE" or "PERMANENT";

            // 跳过既无 MAC 又不在 DHCP 里的孤立 FAILED/INCOMPLETE 幽灵条目。
            if (!isOnline && string.IsNullOrEmpty(mac) && !byIp.ContainsKey(ip))
            {
                continue;
            }

            var dev = FindOrCreate(ip, mac);
            if (NeighStateRank(state) > NeighStateRank(dev.NeighState))
            {
                dev.NeighState = state;
            }
            if (isOnline) dev.Online = true;
        }

        // 4) Nikki 白名单标记 (lan_access_control)
        var nikkiSections = ParseUciShow(uciNikkiText, "nikki");
        var (whitelistIps, whitelistMacs) = ExtractNikkiWhitelist(nikkiSections);
        var normalizedWlIps = new HashSet<string>(
            whitelistIps.Select(StripCidr32).Where(s => !string.IsNullOrEmpty(s)),
            StringComparer.Ordinal);
        var normalizedWlMacs = new HashSet<string>(whitelistMacs, StringComparer.OrdinalIgnoreCase);

        foreach (var dev in devices)
        {
            if ((!string.IsNullOrEmpty(dev.Ip) && normalizedWlIps.Contains(dev.Ip)) ||
                dev.AllMacs.Any(m => normalizedWlMacs.Contains(m)))
            {
                dev.InNikkiWhitelist = true;
            }
        }

        // 补充仅存在于白名单的单机 IPv4 设备（离线也展示，方便用户识别已放行设备）。
        foreach (var wlIp in normalizedWlIps)
        {
            var singleIp = NormalizeIpv4(wlIp);
            if (string.IsNullOrEmpty(singleIp) || byIp.ContainsKey(singleIp)) continue;
            var dev = FindOrCreate(singleIp, string.Empty);
            dev.InNikkiWhitelist = true;
        }

        return devices
            .OrderByDescending(d => d.Online)
            .ThenByDescending(d => d.InNikkiWhitelist)
            .ThenByDescending(d => d.IsStaticDhcp)
            .ThenBy(d => Ipv4SortKey(d.Ip))
            .ThenBy(d => d.Name, StringComparer.OrdinalIgnoreCase)
            .Select(d => new RouterDeviceEntry
            {
                Name = d.Name,
                Ip = d.Ip,
                Mac = d.Mac,
                Online = d.Online,
                NeighState = d.NeighState,
                IsStaticDhcp = d.IsStaticDhcp,
                InNikkiWhitelist = d.InNikkiWhitelist
            })
            .ToList();
    }

    private static int NeighStateRank(string state) => state switch
    {
        "REACHABLE" => 6,
        "DELAY" => 5,
        "PROBE" => 4,
        "STALE" => 3,
        "PERMANENT" => 2,
        "INCOMPLETE" => 1,
        "FAILED" => 1,
        _ => 0
    };

    private static string NormalizeIpv4(string? raw)
    {
        var s = StripCidr32((raw ?? string.Empty).Trim());
        if (string.IsNullOrEmpty(s)) return string.Empty;
        if (IPAddress.TryParse(s, out var addr) && addr.AddressFamily == AddressFamily.InterNetwork)
        {
            return addr.ToString();
        }
        return string.Empty;
    }

    private static string StripCidr32(string raw)
        => raw.EndsWith("/32", StringComparison.Ordinal) ? raw[..^3] : raw;

    private static string NormalizeMac(string? raw)
    {
        var s = (raw ?? string.Empty).Trim().Replace('-', ':').ToLowerInvariant();
        return MacRegex().IsMatch(s) ? s : string.Empty;
    }

    private static uint Ipv4SortKey(string ip)
    {
        if (!IPAddress.TryParse(ip, out var addr) || addr.AddressFamily != AddressFamily.InterNetwork)
        {
            return uint.MaxValue;
        }
        var b = addr.GetAddressBytes();
        return ((uint)b[0] << 24) | ((uint)b[1] << 16) | ((uint)b[2] << 8) | b[3];
    }

    private static string CombineOutput(CommandResult res)
    {
        var stdout = (res.Stdout ?? string.Empty).Trim();
        var stderr = (res.Stderr ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(stdout)) return stderr;
        if (string.IsNullOrEmpty(stderr)) return stdout;
        return stdout + "\n" + stderr;
    }

    private static string FormatCommandError(string prefix, CommandResult res)
    {
        var detail = FirstMeaningfulErrorLine(CombineOutput(res));
        return string.IsNullOrEmpty(detail)
            ? $"{prefix}（退出码 {res.ExitCode}）"
            : $"{prefix}（退出码 {res.ExitCode}）：{detail}";
    }

    private static string FirstMeaningfulErrorLine(string text)
    {
        var lines = NormalizeLineEndings(text)
            .Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        foreach (var line in lines)
        {
            if (line.Contains("level=fatal", StringComparison.OrdinalIgnoreCase) ||
                line.Contains("level=error", StringComparison.OrdinalIgnoreCase) ||
                line.Contains("error", StringComparison.OrdinalIgnoreCase) ||
                line.Contains("failed", StringComparison.OrdinalIgnoreCase))
            {
                return line;
            }
        }
        return lines.Length > 0 ? lines[^1] : string.Empty;
    }
}
