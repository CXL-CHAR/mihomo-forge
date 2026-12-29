using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace MihomoForge.Desktop;

internal sealed class MainForm : Form
{
    /// <summary>与页面 --bg 一致的浅色/深色主题底色，避免 WebView2 初始化或切换主题时闪白/闪黑。</summary>
    private static readonly Color PageBackground = Color.FromArgb(0xF5, 0xF7, 0xFB);
    private static readonly Color DarkPageBackground = Color.FromArgb(0x0B, 0x10, 0x1D);

    private const int DwmwaUseImmersiveDarkMode = 20;
    private const int DwmwaUseImmersiveDarkModeLegacy = 19;
    private const int DwmwaCaptionColor = 35;

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    private static readonly TimeSpan SmokeTimeout = TimeSpan.FromSeconds(60);

    private readonly bool _smoke;
    private readonly string _htmlPath;
    private readonly WebView2 _webView = new();
    private readonly System.Windows.Forms.Timer _smokeTimer = new();
    private readonly CancellationTokenSource _lifetimeCts = new();
    private readonly SemaphoreSlim _verifyLock = new(1, 1);
    private readonly SemaphoreSlim _exportLock = new(1, 1);
    private readonly SemaphoreSlim _workspaceLock = new(1, 1);
    private readonly SemaphoreSlim _routerLock = new(1, 1);
    private readonly SemaphoreSlim _fetchConcurrency = new(3, 3);

    private int _activeOps;
    private int _disposedFlag;
    private int _primitivesDisposed;
    private bool _finished;

    internal MainForm(bool smoke, string htmlPath)
    {
        _smoke = smoke;
        _htmlPath = htmlPath;
        ExitCode = smoke ? 1 : 0;

        Text = Program.Title;
        ClientSize = new Size(1280, 900);
        MinimumSize = new Size(960, 640);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = PageBackground;
        Font = new Font("Segoe UI", 9F);

        try
        {
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        }
        catch
        {
            // 图标缺失不影响启动。
        }

        _webView.Dock = DockStyle.Fill;
        _webView.DefaultBackgroundColor = PageBackground;
        Controls.Add(_webView);

        if (smoke)
        {
            // --smoke：不显示窗口（放到屏幕外、无边框、不进任务栏），只跑页面与脚本。
            ShowInTaskbar = false;
            ShowIcon = false;
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            Location = new Point(-32000, -32000);
            Size = new Size(1280, 900);
        }

        Shown += OnShown;
        FormClosing += OnFormClosing;
        FormClosed += OnFormClosed;

        _smokeTimer.Interval = (int)SmokeTimeout.TotalMilliseconds;
        _smokeTimer.Tick += (_, _) => FailSmoke($"页面加载超时（{SmokeTimeout.TotalSeconds:0} 秒）");
    }

    /// <summary>0 = 成功；非 0 = 失败。--smoke 以该值作为进程退出码。</summary>
    internal int ExitCode { get; private set; }

    internal string? SmokeVersion { get; private set; }

    private async void OnShown(object? sender, EventArgs e)
    {
        if (_smoke)
        {
            _smokeTimer.Start();
        }

        await InitializeWebViewAsync();
    }

    private async Task InitializeWebViewAsync()
    {
        try
        {
            var environment = await CoreWebView2Environment.CreateAsync(
                browserExecutableFolder: null,
                userDataFolder: AppHost.WebView2UserDataDirectory,
                options: null);

            if (IsDisposed || Disposing || _lifetimeCts.IsCancellationRequested) return;
            await _webView.EnsureCoreWebView2Async(environment);
            if (IsDisposed || Disposing || _lifetimeCts.IsCancellationRequested) return;

            var core = _webView.CoreWebView2;
            ConfigureSettings(core.Settings);

            // https://app.local/index.html 是固定 origin：localStorage 跨版本保留，同时禁止跨源读取。
            core.SetVirtualHostNameToFolderMapping(
                AppHost.VirtualHost,
                Path.GetDirectoryName(_htmlPath)!,
                CoreWebView2HostResourceAccessKind.DenyCors);

            core.DownloadStarting += OnDownloadStarting;
            core.NewWindowRequested += OnNewWindowRequested;
            core.NavigationStarting += OnNavigationStarting;
            core.NavigationCompleted += OnNavigationCompleted;
            core.ProcessFailed += OnProcessFailed;
            core.WebMessageReceived += OnWebMessageReceived;

            core.Navigate(AppHost.PageUrl);
        }
        catch (Exception ex)
        {
            if (!IsDisposed && !Disposing)
            {
                HandleInitializationError(ex);
            }
        }
    }

    private static void ConfigureSettings(CoreWebView2Settings settings)
    {
        settings.AreDevToolsEnabled = false;
        settings.IsStatusBarEnabled = false;
        settings.IsPasswordAutosaveEnabled = false;
        settings.IsGeneralAutofillEnabled = false;
        settings.IsSwipeNavigationEnabled = false;
        settings.AreBrowserAcceleratorKeysEnabled = true;
        settings.AreDefaultContextMenusEnabled = true;
        settings.IsWebMessageEnabled = true;
    }

    /* ---- WebView2 桥接：本机 mihomo -t 真机校验 & 一键原子覆盖导出 ---- */

    private void PostBridgeMessage(object payload)
    {
        if (Volatile.Read(ref _disposedFlag) != 0 || IsDisposed || Disposing || _lifetimeCts.IsCancellationRequested) return;
        try
        {
            if (InvokeRequired)
            {
                BeginInvoke(() => PostBridgeMessage(payload));
                return;
            }
            var core = _webView.CoreWebView2;
            if (core == null) return;
            core.PostWebMessageAsJson(JsonSerializer.Serialize(payload));
        }
        catch
        {
            // 窗口关闭过程中的异步回发静默忽略。
        }
    }

    private static string ReadJsonString(JsonElement root, string propName)
        => root.TryGetProperty(propName, out var prop) && prop.ValueKind == JsonValueKind.String
            ? (prop.GetString() ?? string.Empty)
            : string.Empty;

    private static bool ReadJsonBool(JsonElement root, string propName, bool fallback = false)
        => root.TryGetProperty(propName, out var prop) && prop.ValueKind is JsonValueKind.True or JsonValueKind.False
            ? prop.GetBoolean()
            : fallback;

    private static bool? ReadJsonNullableBool(JsonElement root, string propName)
        => root.TryGetProperty(propName, out var prop) && prop.ValueKind is JsonValueKind.True or JsonValueKind.False
            ? prop.GetBoolean()
            : null;

    private static int ReadJsonInt(JsonElement root, string propName, int fallback = 0)
    {
        if (!root.TryGetProperty(propName, out var prop)) return fallback;
        if (prop.ValueKind == JsonValueKind.Number && prop.TryGetInt32(out var num)) return num;
        if (prop.ValueKind == JsonValueKind.String && int.TryParse(prop.GetString(), out var parsed)) return parsed;
        return fallback;
    }

    private static RouterConfigStore.RouterConfigInput? ReadRouterConfigInput(JsonElement root)
    {
        if (!root.TryGetProperty("config", out var cfg) || cfg.ValueKind != JsonValueKind.Object)
        {
            return null;
        }

        return new RouterConfigStore.RouterConfigInput
        {
            Host = ReadJsonString(cfg, "host"),
            Port = ReadJsonInt(cfg, "port", 22),
            Username = ReadJsonString(cfg, "username"),
            AuthMode = ReadJsonString(cfg, "authMode"),
            Password = ReadJsonString(cfg, "password"),
            KeyPath = ReadJsonString(cfg, "keyPath"),
            KeyPassphrase = ReadJsonString(cfg, "keyPassphrase"),
            RememberSecret = ReadJsonNullableBool(cfg, "rememberSecret")
        };
    }

    private static RouterSshService.RouterPushPayload ReadRouterPushPayload(JsonElement root)
    {
        if (!root.TryGetProperty("payload", out var payload) || payload.ValueKind != JsonValueKind.Object)
        {
            return new RouterSshService.RouterPushPayload();
        }

        return new RouterSshService.RouterPushPayload
        {
            ProfileMode = ReadJsonString(payload, "profileMode"),
            ProfileFileName = ReadJsonString(payload, "profileFileName"),
            YamlContent = ReadJsonString(payload, "yamlContent"),
            DeployScript = ReadJsonString(payload, "deployScript"),
            ApplyUci = ReadJsonBool(payload, "applyUci", fallback: true),
            ApplyStaticDhcp = ReadJsonBool(payload, "applyStaticDhcp", fallback: true),
            DisableFlowOffload = ReadJsonBool(payload, "disableFlowOffload", fallback: true),
            RestartNikki = ReadJsonBool(payload, "restartNikki", fallback: true)
        };
    }

    private void PostWorkspaceError(string message)
    {
        PostBridgeMessage(new
        {
            type = "workspace-error",
            error = message,
            message
        });
    }

    private static bool IsTrustedMessageSource(string? source)
    {
        if (string.IsNullOrWhiteSpace(source)) return false;
        if (!Uri.TryCreate(source, UriKind.Absolute, out var uri)) return false;
        return string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase) &&
               string.Equals(uri.Host, AppHost.VirtualHost, StringComparison.OrdinalIgnoreCase);
    }

    private bool TryEnterAsyncOp()
    {
        if (Volatile.Read(ref _disposedFlag) != 0) return false;
        Interlocked.Increment(ref _activeOps);
        if (Volatile.Read(ref _disposedFlag) != 0)
        {
            ExitAsyncOp();
            return false;
        }
        return true;
    }

    private void ExitAsyncOp()
    {
        if (Interlocked.Decrement(ref _activeOps) == 0 && Volatile.Read(ref _disposedFlag) != 0)
        {
            DisposeSyncPrimitives();
        }
    }

    private void DisposeSyncPrimitives()
    {
        if (Interlocked.Exchange(ref _primitivesDisposed, 1) != 0) return;
        try { _lifetimeCts.Dispose(); } catch { }
        try { _verifyLock.Dispose(); } catch { }
        try { _exportLock.Dispose(); } catch { }
        try { _workspaceLock.Dispose(); } catch { }
        try { _routerLock.Dispose(); } catch { }
        try { _fetchConcurrency.Dispose(); } catch { }
    }

    private async void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!IsTrustedMessageSource(e.Source)) return;

        string? raw;
        try
        {
            raw = e.TryGetWebMessageAsString();
        }
        catch
        {
            return;
        }

        if (string.IsNullOrWhiteSpace(raw)) return;
        if (!TryEnterAsyncOp()) return;

        var type = string.Empty;
        var requestId = string.Empty;
        var providerId = string.Empty;
        var exportFileName = string.Empty;
        try
        {
            // 先脱离 WebView2 同步 COM 事件回调栈，避免后续 ShowDialog / MessageBox 引发 COM 重入死锁。
            await Task.Yield();
            if (IsDisposed || Disposing || _lifetimeCts.IsCancellationRequested) return;

            using var doc = JsonDocument.Parse(raw);
            var root = doc.RootElement;
            type = ReadJsonString(root, "type");
            if (string.IsNullOrEmpty(type)) return;

            switch (type)
            {
                case "workspace-init":
                    await HandleWorkspaceInitAsync();
                    return;

                case "workspace-save":
                {
                    var json = ReadJsonString(root, "json");
                    await HandleWorkspaceSaveAsync("workspace", json);
                    return;
                }

                case "nikki-workspace-save":
                {
                    var json = ReadJsonString(root, "json");
                    await HandleWorkspaceSaveAsync("nikki", json);
                    return;
                }

                case "node-cache-save":
                {
                    var json = ReadJsonString(root, "json");
                    await HandleWorkspaceSaveAsync("cache", json);
                    return;
                }

                case "open-data-dir":
                    WorkspaceStore.OpenDataDirectory();
                    return;

                case "sub-fetch":
                {
                    requestId = ReadJsonString(root, "requestId");
                    providerId = ReadJsonString(root, "providerId");
                    var url = ReadJsonString(root, "url");
                    var ua = ReadJsonString(root, "ua");
                    var proxyMode = ReadJsonString(root, "proxyMode");
                    var proxyUrl = ReadJsonString(root, "proxyUrl");
                    await HandleSubFetchAsync(requestId, providerId, url, ua, proxyMode, proxyUrl);
                    return;
                }

                case "mihomo-init":
                    PostBridgeMessage(new { type = "mihomo-path", path = MihomoVerifier.ResolvePath() });
                    return;

                case "mihomo-pick":
                {
                    var picked = MihomoVerifier.PickExe(this);
                    if (!string.IsNullOrEmpty(picked))
                    {
                        MihomoVerifier.SavePath(picked);
                        PostBridgeMessage(new { type = "mihomo-path", path = picked });
                    }
                    return;
                }

                case "mihomo-test":
                {
                    var yaml = ReadJsonString(root, "yaml");
                    await HandleMihomoTestAsync(yaml);
                    return;
                }

                case "export-init":
                    PostBridgeMessage(new { type = "export-path", path = ConfigExporter.ResolvePath() });
                    return;

                case "export-pick":
                {
                    exportFileName = ReadJsonString(root, "fileName");
                    var picked = ConfigExporter.PickTargetPath(this, DefaultDownloadsDirectory(), exportFileName);
                    if (!string.IsNullOrEmpty(picked))
                    {
                        ConfigExporter.SavePath(picked, exportFileName);
                        PostBridgeMessage(new { type = "export-path", path = picked });
                    }
                    return;
                }

                case "export-overwrite":
                {
                    var content = ReadJsonString(root, "content");
                    if (string.IsNullOrWhiteSpace(content)) content = ReadJsonString(root, "yaml");
                    exportFileName = ReadJsonString(root, "fileName");
                    await HandleExportOverwriteAsync(content, exportFileName);
                    return;
                }

                case "theme-change":
                {
                    var isDark = root.TryGetProperty("dark", out var dProp) && dProp.ValueKind == JsonValueKind.True;
                    var bgHex = ReadJsonString(root, "bg");
                    ApplyWindowTheme(isDark, bgHex);
                    return;
                }

                case "router-config-init":
                    PostBridgeMessage(new
                    {
                        type = "router-config-loaded",
                        config = RouterConfigStore.LoadPublicConfig()
                    });
                    return;

                case "router-config-save":
                {
                    var cfg = ReadRouterConfigInput(root) ?? new RouterConfigStore.RouterConfigInput();
                    var clearSavedSecret = ReadJsonBool(root, "clearSavedSecret", fallback: false);
                    var saved = RouterConfigStore.SaveConfig(cfg, clearSavedSecret);
                    PostBridgeMessage(new
                    {
                        type = "router-config-loaded",
                        config = saved
                    });
                    return;
                }

                case "router-pick-key":
                {
                    var currentPath = ReadJsonString(root, "currentPath");
                    if (string.IsNullOrWhiteSpace(currentPath))
                    {
                        currentPath = RouterConfigStore.LoadPublicConfig().KeyPath;
                    }
                    var picked = RouterConfigStore.PickKeyFile(this, currentPath);
                    if (!string.IsNullOrEmpty(picked))
                    {
                        PostBridgeMessage(new { type = "router-key-path", path = picked });
                    }
                    return;
                }

                case "router-test":
                {
                    requestId = ReadJsonString(root, "requestId");
                    var cfg = ReadRouterConfigInput(root);
                    var trustFp = ReadJsonString(root, "trustFingerprint");
                    await HandleRouterTestAsync(requestId, cfg, trustFp);
                    return;
                }

                case "router-fetch-devices":
                {
                    requestId = ReadJsonString(root, "requestId");
                    var cfg = ReadRouterConfigInput(root);
                    var trustFp = ReadJsonString(root, "trustFingerprint");
                    await HandleRouterFetchDevicesAsync(requestId, cfg, trustFp);
                    return;
                }

                case "router-pull-config":
                {
                    requestId = ReadJsonString(root, "requestId");
                    var cfg = ReadRouterConfigInput(root);
                    var trustFp = ReadJsonString(root, "trustFingerprint");
                    await HandleRouterPullConfigAsync(requestId, cfg, trustFp);
                    return;
                }

                case "router-push-deploy":
                {
                    requestId = ReadJsonString(root, "requestId");
                    var cfg = ReadRouterConfigInput(root);
                    var trustFp = ReadJsonString(root, "trustFingerprint");
                    var payload = ReadRouterPushPayload(root);
                    await HandleRouterPushDeployAsync(requestId, cfg, trustFp, payload);
                    return;
                }

                case "router-rollback":
                {
                    requestId = ReadJsonString(root, "requestId");
                    var cfg = ReadRouterConfigInput(root);
                    var backupId = ReadJsonString(root, "backupId");
                    var trustFp = ReadJsonString(root, "trustFingerprint");
                    await HandleRouterRollbackAsync(requestId, cfg, backupId, trustFp);
                    return;
                }
            }
        }
        catch (OperationCanceledException) when (_lifetimeCts.IsCancellationRequested)
        {
            // 窗口关闭过程中的取消静默退出。
        }
        catch (Exception ex)
        {
            if (type == "sub-fetch")
            {
                PostBridgeMessage(new
                {
                    type = "sub-fetch-result",
                    requestId,
                    providerId,
                    ok = false,
                    httpStatus = 0,
                    elapsedMs = 0L,
                    content = string.Empty,
                    userinfo = (object?)null,
                    error = "订阅拉取异常：" + ex.Message
                });
            }
            else if (type is "router-test" or "router-fetch-devices" or "router-pull-config" or "router-push-deploy" or "router-rollback")
            {
                PostRouterActionError(type, requestId, "路由器通信异常：" + ex.Message);
            }
            else if (type is "router-config-init" or "router-config-save" or "router-pick-key")
            {
                PostWorkspaceError("路由器连接配置读写失败：" + ex.Message);
            }
            else if (type.StartsWith("export-", StringComparison.Ordinal))
            {
                PostBridgeMessage(new
                {
                    type = "export-result",
                    ok = false,
                    path = ConfigExporter.ResolvePath(exportFileName),
                    bytes = 0,
                    backupPath = string.Empty,
                    message = "覆盖导出失败：" + ex.Message
                });
            }
            else if (
                type.StartsWith("workspace-", StringComparison.Ordinal) ||
                type == "nikki-workspace-save" ||
                type == "node-cache-save" ||
                type == "open-data-dir")
            {
                PostWorkspaceError("本机工作区操作失败：" + ex.Message);
            }
            else if (type.StartsWith("mihomo-", StringComparison.Ordinal))
            {
                PostBridgeMessage(new
                {
                    type = "mihomo-result",
                    ok = false,
                    exitCode = -1,
                    output = "校验调用异常：" + ex.Message,
                    path = MihomoVerifier.ResolvePath()
                });
            }
        }
        finally
        {
            ExitAsyncOp();
        }
    }

    private async Task HandleWorkspaceInitAsync()
    {
        if (_lifetimeCts.IsCancellationRequested) return;
        await _workspaceLock.WaitAsync(_lifetimeCts.Token);
        try
        {
            var workspaceJson = await WorkspaceStore.LoadWorkspaceJsonAsync(_lifetimeCts.Token);
            var nikkiWorkspaceJson = await WorkspaceStore.LoadNikkiWorkspaceJsonAsync(_lifetimeCts.Token);
            var nodeCacheJson = await WorkspaceStore.LoadNodeCacheJsonAsync(_lifetimeCts.Token);
            PostBridgeMessage(new
            {
                type = "workspace-loaded",
                workspaceJson,
                nikkiWorkspaceJson,
                nodeCacheJson,
                dataDir = AppHost.LocalAppDataRoot
            });
        }
        catch (OperationCanceledException) when (_lifetimeCts.IsCancellationRequested)
        {
            // 窗口关闭时静默退出。
        }
        catch (Exception ex)
        {
            // 严禁在读取失败时回发空串 workspace-loaded，避免前端误触首次迁移覆盖已有磁盘配置。
            PostWorkspaceError("读取本机工作区文件失败（已中止初始化以防覆盖已有配置）：" + ex.Message);
        }
        finally
        {
            _workspaceLock.Release();
        }
    }

    private async Task HandleWorkspaceSaveAsync(string target, string json)
    {
        if (string.IsNullOrWhiteSpace(json)) return;
        // 独立短超时而非绑定 _lifetimeCts，避免关窗瞬间取消正在落盘的末次工作区保存。
        using var saveCts = new CancellationTokenSource(TimeSpan.FromSeconds(2));
        await _workspaceLock.WaitAsync(saveCts.Token);
        try
        {
            if (target == "cache") await WorkspaceStore.SaveNodeCacheJsonAsync(json, saveCts.Token);
            else if (target == "nikki") await WorkspaceStore.SaveNikkiWorkspaceJsonAsync(json, saveCts.Token);
            else await WorkspaceStore.SaveWorkspaceJsonAsync(json, saveCts.Token);
        }
        finally
        {
            _workspaceLock.Release();
        }
    }

    private async Task HandleSubFetchAsync(
        string requestId,
        string providerId,
        string url,
        string ua,
        string proxyMode,
        string proxyUrl)
    {
        await _fetchConcurrency.WaitAsync(_lifetimeCts.Token);
        try
        {
            var res = await SubscriptionFetcher.FetchAsync(url, ua, proxyMode, proxyUrl, _lifetimeCts.Token);
            PostBridgeMessage(new
            {
                type = "sub-fetch-result",
                requestId,
                providerId,
                ok = res.Ok,
                httpStatus = res.HttpStatus,
                elapsedMs = res.ElapsedMs,
                content = res.Content,
                userinfo = (res.Upload.HasValue || res.Download.HasValue || res.Total.HasValue || res.Expire.HasValue)
                    ? new { upload = res.Upload, download = res.Download, total = res.Total, expire = res.Expire }
                    : null,
                error = res.Error
            });
        }
        finally
        {
            _fetchConcurrency.Release();
        }
    }

    private static Color ParseHexColor(string? hex, Color fallback)
    {
        if (string.IsNullOrWhiteSpace(hex)) return fallback;
        var s = hex.Trim();
        if (s.Length != 7 || s[0] != '#') return fallback;
        try
        {
            return ColorTranslator.FromHtml(s);
        }
        catch
        {
            return fallback;
        }
    }

    private void ApplyWindowTheme(bool dark, string? bgHex = null)
    {
        if (IsDisposed || Disposing) return;
        var bg = ParseHexColor(bgHex, dark ? DarkPageBackground : PageBackground);
        BackColor = bg;
        _webView.DefaultBackgroundColor = bg;
        if (!IsHandleCreated) return;
        try
        {
            var useDark = dark ? 1 : 0;
            if (DwmSetWindowAttribute(Handle, DwmwaUseImmersiveDarkMode, ref useDark, sizeof(int)) != 0)
            {
                _ = DwmSetWindowAttribute(Handle, DwmwaUseImmersiveDarkModeLegacy, ref useDark, sizeof(int));
            }
            // Win11 原生标题栏背景与 M3 surface 表面色无缝融为一体 (COLORREF = 0x00BBGGRR)。
            var captionColor = (bg.B << 16) | (bg.G << 8) | bg.R;
            _ = DwmSetWindowAttribute(Handle, DwmwaCaptionColor, ref captionColor, sizeof(int));
        }
        catch
        {
            // 非 Win10/11 或不支持 DWM 属性时静默忽略。
        }
    }

    private async Task HandleMihomoTestAsync(string yaml)
    {
        if (!_verifyLock.Wait(0))
        {
            PostBridgeMessage(new { type = "mihomo-result", ok = false, exitCode = -1, output = "上一次 mihomo -t 校验尚未完成，请稍候。", path = MihomoVerifier.ResolvePath() });
            return;
        }
        try
        {
            var exe = MihomoVerifier.ResolvePath();
            if (string.IsNullOrEmpty(exe) || !File.Exists(exe))
            {
                exe = MihomoVerifier.PickExe(this);
                if (string.IsNullOrEmpty(exe))
                {
                    PostBridgeMessage(new { type = "mihomo-result", ok = false, exitCode = -1, output = "未选择 mihomo 内核可执行文件（verge-mihomo.exe / mihomo.exe）。", path = "" });
                    return;
                }
                MihomoVerifier.SavePath(exe);
            }

            var result = await MihomoVerifier.RunVerifyAsync(exe, yaml, _lifetimeCts.Token);
            PostBridgeMessage(new { type = "mihomo-result", ok = result.Ok, exitCode = result.ExitCode, output = result.Output, path = exe });
        }
        finally
        {
            _verifyLock.Release();
        }
    }

    private async Task HandleExportOverwriteAsync(string content, string? preferredFileName = null)
    {
        if (!_exportLock.Wait(0))
        {
            PostBridgeMessage(new { type = "export-result", ok = false, path = ConfigExporter.ResolvePath(preferredFileName), bytes = 0, backupPath = string.Empty, message = "正在写入目标文件，请勿重复点击。" });
            return;
        }
        try
        {
            if (string.IsNullOrWhiteSpace(content))
            {
                PostBridgeMessage(new { type = "export-result", ok = false, path = ConfigExporter.ResolvePath(preferredFileName), bytes = 0, backupPath = string.Empty, message = "配置内容为空，请先点击「⚡ 生成配置」。" });
                return;
            }
            var targetPath = ConfigExporter.ResolvePath(preferredFileName);
            if (string.IsNullOrEmpty(targetPath) || !ConfigExporter.AreExtensionsCompatible(targetPath, preferredFileName))
            {
                targetPath = ConfigExporter.PickTargetPath(this, DefaultDownloadsDirectory(), preferredFileName);
                if (string.IsNullOrEmpty(targetPath))
                {
                    PostBridgeMessage(new { type = "export-result", ok = false, path = "", bytes = 0, backupPath = string.Empty, message = "未选择导出保存路径。" });
                    return;
                }
                ConfigExporter.SavePath(targetPath, preferredFileName);
            }

            var (bytes, backupPath) = await ConfigExporter.WriteAtomicAsync(targetPath, content, _lifetimeCts.Token);
            var msg = string.IsNullOrEmpty(backupPath)
                ? $"已覆盖写入：{targetPath}"
                : $"已自动备份旧配置并覆盖写入：{targetPath}";
            PostBridgeMessage(new { type = "export-result", ok = true, path = targetPath, bytes, backupPath, message = msg });
        }
        finally
        {
            _exportLock.Release();
        }
    }

    /* ---- 路由器 SSH 双向通信桥接（v1.3.0） ---- */

    private void PostRouterFingerprintPrompt(string requestId, RouterSshService.RouterFingerprintUntrustedException fpEx)
    {
        PostBridgeMessage(new
        {
            type = "router-fingerprint-prompt",
            requestId,
            host = fpEx.Host,
            port = fpEx.Port,
            fingerprint = fpEx.Fingerprint,
            previousFingerprint = fpEx.PreviousFingerprint,
            keyType = fpEx.KeyType,
            action = fpEx.Action
        });
    }

    private void PostRouterActionError(string action, string requestId, string error)
    {
        switch (action)
        {
            case "router-test":
                PostBridgeMessage(new { type = "router-test-result", requestId, ok = false, error, health = (object?)null });
                break;
            case "router-fetch-devices":
                PostBridgeMessage(new { type = "router-devices-result", requestId, ok = false, error, devices = (object?)null });
                break;
            case "router-pull-config":
                PostBridgeMessage(new { type = "router-pull-result", requestId, ok = false, error, data = (object?)null });
                break;
            case "router-push-deploy":
                PostBridgeMessage(new
                {
                    type = "router-push-result",
                    requestId,
                    ok = false,
                    abortedAtPrecheck = false,
                    backupId = string.Empty,
                    error,
                    log = string.Empty,
                    verification = (object?)null
                });
                break;
            case "router-rollback":
                PostBridgeMessage(new
                {
                    type = "router-rollback-result",
                    requestId,
                    ok = false,
                    error,
                    log = string.Empty,
                    nikkiStatus = string.Empty
                });
                break;
            default:
                PostBridgeMessage(new { type = "router-test-result", requestId, ok = false, error, health = (object?)null });
                break;
        }
    }

    private async Task HandleRouterTestAsync(
        string requestId,
        RouterConfigStore.RouterConfigInput? configInput,
        string? trustFingerprint)
    {
        if (!_routerLock.Wait(0))
        {
            PostRouterActionError("router-test", requestId, "已有路由器 SSH 操作正在进行中，请稍候完成后重试。");
            return;
        }

        try
        {
            var (health, _) = await RouterSshService.TestConnectionAsync(
                configInput,
                trustFingerprint,
                _lifetimeCts.Token);
            PostBridgeMessage(new
            {
                type = "router-test-result",
                requestId,
                ok = true,
                error = (string?)null,
                health
            });
        }
        catch (RouterSshService.RouterFingerprintUntrustedException fpEx)
        {
            PostRouterFingerprintPrompt(requestId, fpEx);
        }
        catch (OperationCanceledException) when (_lifetimeCts.IsCancellationRequested)
        {
            // 窗口关闭时静默退出。
        }
        catch (Exception ex)
        {
            PostRouterActionError("router-test", requestId, ex.Message);
        }
        finally
        {
            _routerLock.Release();
        }
    }

    private async Task HandleRouterFetchDevicesAsync(
        string requestId,
        RouterConfigStore.RouterConfigInput? configInput,
        string? trustFingerprint)
    {
        if (!_routerLock.Wait(0))
        {
            PostRouterActionError("router-fetch-devices", requestId, "已有路由器 SSH 操作正在进行中，请稍候完成后重试。");
            return;
        }

        try
        {
            var (devices, _) = await RouterSshService.FetchDevicesAsync(
                configInput,
                trustFingerprint,
                _lifetimeCts.Token);
            PostBridgeMessage(new
            {
                type = "router-devices-result",
                requestId,
                ok = true,
                error = (string?)null,
                devices
            });
        }
        catch (RouterSshService.RouterFingerprintUntrustedException fpEx)
        {
            PostRouterFingerprintPrompt(requestId, fpEx);
        }
        catch (OperationCanceledException) when (_lifetimeCts.IsCancellationRequested)
        {
            // 窗口关闭时静默退出。
        }
        catch (Exception ex)
        {
            PostRouterActionError("router-fetch-devices", requestId, ex.Message);
        }
        finally
        {
            _routerLock.Release();
        }
    }

    private async Task HandleRouterPullConfigAsync(
        string requestId,
        RouterConfigStore.RouterConfigInput? configInput,
        string? trustFingerprint)
    {
        if (!_routerLock.Wait(0))
        {
            PostRouterActionError("router-pull-config", requestId, "已有路由器 SSH 操作正在进行中，请稍候完成后重试。");
            return;
        }

        try
        {
            var (data, _) = await RouterSshService.PullConfigAsync(
                configInput,
                trustFingerprint,
                _lifetimeCts.Token);
            PostBridgeMessage(new
            {
                type = "router-pull-result",
                requestId,
                ok = true,
                error = (string?)null,
                data
            });
        }
        catch (RouterSshService.RouterFingerprintUntrustedException fpEx)
        {
            PostRouterFingerprintPrompt(requestId, fpEx);
        }
        catch (OperationCanceledException) when (_lifetimeCts.IsCancellationRequested)
        {
            // 窗口关闭时静默退出。
        }
        catch (Exception ex)
        {
            PostRouterActionError("router-pull-config", requestId, ex.Message);
        }
        finally
        {
            _routerLock.Release();
        }
    }

    private async Task HandleRouterPushDeployAsync(
        string requestId,
        RouterConfigStore.RouterConfigInput? configInput,
        string? trustFingerprint,
        RouterSshService.RouterPushPayload payload)
    {
        if (!_routerLock.Wait(0))
        {
            PostRouterActionError("router-push-deploy", requestId, "已有路由器 SSH 操作正在进行中，请稍候完成后重试。");
            return;
        }

        try
        {
            var result = await RouterSshService.PushDeployAsync(
                configInput,
                trustFingerprint,
                payload,
                (stage, status, message) => PostBridgeMessage(new
                {
                    type = "router-push-progress",
                    requestId,
                    stage,
                    status,
                    message
                }),
                _lifetimeCts.Token);

            PostBridgeMessage(new
            {
                type = "router-push-result",
                requestId,
                ok = result.Ok,
                abortedAtPrecheck = result.AbortedAtPrecheck,
                backupId = result.BackupId,
                error = result.Error,
                log = result.Log,
                verification = result.Verification
            });
        }
        catch (RouterSshService.RouterFingerprintUntrustedException fpEx)
        {
            PostRouterFingerprintPrompt(requestId, fpEx);
        }
        catch (OperationCanceledException) when (_lifetimeCts.IsCancellationRequested)
        {
            // 窗口关闭时静默退出。
        }
        catch (Exception ex)
        {
            PostRouterActionError("router-push-deploy", requestId, ex.Message);
        }
        finally
        {
            _routerLock.Release();
        }
    }

    private async Task HandleRouterRollbackAsync(
        string requestId,
        RouterConfigStore.RouterConfigInput? configInput,
        string backupId,
        string? trustFingerprint)
    {
        if (!_routerLock.Wait(0))
        {
            PostRouterActionError("router-rollback", requestId, "已有路由器 SSH 操作正在进行中，请稍候完成后重试。");
            return;
        }

        try
        {
            var result = await RouterSshService.RollbackAsync(
                configInput,
                backupId,
                trustFingerprint,
                _lifetimeCts.Token);

            PostBridgeMessage(new
            {
                type = "router-rollback-result",
                requestId,
                ok = result.Ok,
                error = result.Error,
                log = result.Log,
                nikkiStatus = result.NikkiStatus
            });
        }
        catch (RouterSshService.RouterFingerprintUntrustedException fpEx)
        {
            PostRouterFingerprintPrompt(requestId, fpEx);
        }
        catch (OperationCanceledException) when (_lifetimeCts.IsCancellationRequested)
        {
            // 窗口关闭时静默退出。
        }
        catch (Exception ex)
        {
            PostRouterActionError("router-rollback", requestId, ex.Message);
        }
        finally
        {
            _routerLock.Release();
        }
    }

    /* ---- 下载 / 导航 / 外链拦截 ---- */

    private void OnDownloadStarting(object? sender, CoreWebView2DownloadStartingEventArgs e)
    {
        e.Handled = true;
        var deferral = e.GetDeferral();
        var suggestedName = string.IsNullOrWhiteSpace(e.ResultFilePath)
            ? string.Empty
            : Path.GetFileName(e.ResultFilePath);
        if (string.IsNullOrWhiteSpace(suggestedName))
        {
            suggestedName = "mihomo-forge-download.txt";
        }

        void CompleteDownload()
        {
            try
            {
                if (Volatile.Read(ref _disposedFlag) != 0 || IsDisposed || Disposing || _lifetimeCts.IsCancellationRequested)
                {
                    e.Cancel = true;
                    return;
                }

                using var dialog = new SaveFileDialog
                {
                    Title = "保存下载文件",
                    FileName = suggestedName,
                    Filter = BuildFilter(suggestedName),
                    InitialDirectory = DefaultDownloadsDirectory(),
                    AddExtension = true,
                    OverwritePrompt = true,
                    RestoreDirectory = true,
                };

                if (dialog.ShowDialog(this) != DialogResult.OK)
                {
                    e.Cancel = true;
                    return;
                }

                e.ResultFilePath = dialog.FileName;
            }
            catch (Exception ex)
            {
                e.Cancel = true;
                ShowError($"下载保存失败：{ex.Message}");
            }
            finally
            {
                deferral.Complete();
            }
        }

        try
        {
            if (IsHandleCreated && !IsDisposed && !Disposing)
            {
                BeginInvoke(CompleteDownload);
            }
            else
            {
                e.Cancel = true;
                deferral.Complete();
            }
        }
        catch
        {
            e.Cancel = true;
            deferral.Complete();
        }
    }

    private static string BuildFilter(string fileName)
    {
        var extension = Path.GetExtension(fileName).ToLowerInvariant();
        return extension switch
        {
            ".yaml" or ".yml" => "YAML 配置 (*.yaml;*.yml)|*.yaml;*.yml|所有文件 (*.*)|*.*",
            ".js" => "JavaScript 脚本 (*.js)|*.js|所有文件 (*.*)|*.*",
            ".sh" => "Shell 脚本 (*.sh)|*.sh|所有文件 (*.*)|*.*",
            ".json" => "JSON 文件 (*.json)|*.json|所有文件 (*.*)|*.*",
            ".txt" or ".md" => "文本文件 (*.txt;*.md)|*.txt;*.md|所有文件 (*.*)|*.*",
            _ => "所有文件 (*.*)|*.*",
        };
    }

    private static string DefaultDownloadsDirectory()
    {
        var downloads = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
            "Downloads");
        return Directory.Exists(downloads)
            ? downloads
            : Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
    }

    private void OnNewWindowRequested(object? sender, CoreWebView2NewWindowRequestedEventArgs e)
    {
        e.Handled = true;
        OpenInSystemBrowser(e.Uri);
    }

    private void OnNavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs e)
    {
        if (IsAppUri(e.Uri)) return;
        e.Cancel = true;
        OpenInSystemBrowser(e.Uri);
    }

    private static bool IsAppUri(string? uri)
    {
        if (string.IsNullOrWhiteSpace(uri)) return true;

        if (uri.StartsWith("https://app.local/", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(uri, "https://app.local", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        return string.Equals(uri, "about:blank", StringComparison.OrdinalIgnoreCase) ||
               uri.StartsWith("blob:https://app.local/", StringComparison.OrdinalIgnoreCase);
    }

    private static void OpenInSystemBrowser(string? uri)
    {
        if (string.IsNullOrWhiteSpace(uri) ||
            !Uri.TryCreate(uri, UriKind.Absolute, out var parsed) ||
            (parsed.Scheme != Uri.UriSchemeHttp && parsed.Scheme != Uri.UriSchemeHttps))
        {
            return;
        }

        try
        {
            Process.Start(new ProcessStartInfo(parsed.AbsoluteUri) { UseShellExecute = true });
        }
        catch
        {
            // 打开浏览器失败不影响主程序。
        }
    }

    /* ---- 冒烟检查与生命周期 ---- */

    private async void OnNavigationCompleted(object? sender, CoreWebView2NavigationCompletedEventArgs e)
    {
        if (!e.IsSuccess)
        {
            var message = $"页面加载失败：{e.WebErrorStatus}（HttpStatusCode={e.HttpStatusCode}）";
            if (_smoke) FailSmoke(message);
            else ShowError(message + "\n\n请确认程序文件完整，或重新运行。");
            return;
        }

        if (!_smoke || _finished) return;

        try
        {
            await RunSmokeCheckAsync();
        }
        catch (Exception ex)
        {
            FailSmoke($"执行冒烟脚本失败：{ex.Message}");
        }
    }

    private async Task RunSmokeCheckAsync()
    {
        var version = string.Empty;
        for (var attempt = 0; attempt < 50; attempt++)
        {
            if (_lifetimeCts.IsCancellationRequested) return;
            version = (await ReadTextAsync("(document.getElementById('app-version') || {}).textContent || ''")).Trim();
            if (version.Length > 0) break;
            await Task.Delay(200, _lifetimeCts.Token);
        }

        if (version.Length == 0)
        {
            FailSmoke("导航完成但读取不到 #app-version 文本");
            return;
        }

        var title = (await ReadTextAsync("document.title || ''")).Trim();
        SmokeVersion = version;

        Console.WriteLine($"[smoke] url: {AppHost.PageUrl}");
        Console.WriteLine($"[smoke] title: {title}");
        Console.WriteLine($"[smoke] app-version: {version}");
        Console.WriteLine("[smoke] result: OK");

        ExitCode = 0;
        CloseForm();
    }

    private async Task<string> ReadTextAsync(string script)
    {
        var raw = await _webView.CoreWebView2.ExecuteScriptAsync(script);
        if (string.IsNullOrEmpty(raw) || raw == "null" || raw == "undefined")
        {
            return string.Empty;
        }

        return JsonSerializer.Deserialize<string>(raw) ?? string.Empty;
    }

    private void OnProcessFailed(object? sender, CoreWebView2ProcessFailedEventArgs e)
    {
        var message = $"WebView2 进程异常：{e.ProcessFailedKind}";
        if (_smoke)
        {
            FailSmoke(message);
        }
        else if (e.ProcessFailedKind != CoreWebView2ProcessFailedKind.BrowserProcessExited)
        {
            ShowError(message + "\n\n请重新打开 Mihomo Forge。");
        }
    }

    private void HandleInitializationError(Exception ex)
    {
        var message = "无法初始化页面组件（WebView2）。\n\n" +
                      "请确认已安装 Microsoft Edge WebView2 Runtime，然后重试：\n" +
                      "https://go.microsoft.com/fwlink/p/?LinkId=2124703\n\n" +
                      $"详细信息：{ex.Message}";

        if (_smoke)
        {
            FailSmoke("WebView2 初始化失败：" + ex.Message);
            return;
        }

        ShowError(message);
    }

    private void ShowError(string message)
    {
        if (IsDisposed || Disposing) return;

        void ShowCore()
        {
            if (IsDisposed || Disposing) return;
            MessageBox.Show(this, message, Program.Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
        }

        // 避免在 WebView2 同步 COM 事件回调栈内开启嵌套模态消息循环。
        if (IsHandleCreated)
        {
            try
            {
                BeginInvoke(ShowCore);
                return;
            }
            catch
            {
                return;
            }
        }

        ShowCore();
    }

    private void FailSmoke(string message)
    {
        if (_finished) return;
        Console.WriteLine($"[smoke] ERROR: {message}");
        Console.WriteLine("[smoke] result: FAILED");
        ExitCode = 1;
        CloseForm();
    }

    private void CloseForm()
    {
        if (_finished) return;
        _finished = true;
        _smokeTimer.Stop();

        try
        {
            if (IsHandleCreated)
            {
                BeginInvoke(Close);
                return;
            }
        }
        catch
        {
            // 句柄已销毁时直接关闭。
        }

        Close();
    }

    private void OnFormClosing(object? sender, FormClosingEventArgs e)
    {
        try
        {
            if (!_lifetimeCts.IsCancellationRequested) _lifetimeCts.Cancel();
        }
        catch
        {
            // 忽略已释放时的取消异常。
        }
    }

    private void OnFormClosed(object? sender, FormClosedEventArgs e)
    {
        _smokeTimer.Stop();

        if (_smoke && !_finished)
        {
            Console.WriteLine("[smoke] ERROR: 窗口在冒烟检查完成前被关闭");
            Console.WriteLine("[smoke] result: FAILED");
            ExitCode = 1;
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            try { if (!_lifetimeCts.IsCancellationRequested) _lifetimeCts.Cancel(); } catch { }
            _smokeTimer.Dispose();

            // 若仍有在途异步桥接任务，延后至最后一个任务退出时再释放 SemaphoreSlim 与 CTS，防止 ObjectDisposedException。
            if (Interlocked.Exchange(ref _disposedFlag, 1) == 0 && Volatile.Read(ref _activeOps) == 0)
            {
                DisposeSyncPrimitives();
            }
        }

        base.Dispose(disposing);
    }
}
