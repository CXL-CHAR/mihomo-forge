using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using System.Text;

namespace MihomoForge.Desktop;

/// <summary>
/// 原生 HTTP/HTTPS 订阅拉取服务：绕开浏览器 CORS 限制，支持跟随系统代理 / 直连 / 自定义代理、
/// 自定义 User-Agent + Accept: */* 与 Subscription-Userinfo 流量元数据解析（v0.17.0）。
/// </summary>
internal static class SubscriptionFetcher
{
    private const int MaxPayloadBytes = 4 * 1024 * 1024;
    private const int MaxCachedCustomClients = 16;
    private const string DefaultUserAgent = "clash-verge/v2.5.10";
    private static readonly TimeSpan FetchTimeout = TimeSpan.FromSeconds(15);

    private static readonly Lazy<HttpClient> SystemClient = new(() => CreatePooledClient(useProxy: true, HttpClient.DefaultProxy));
    private static readonly Lazy<HttpClient> DirectClient = new(() => CreatePooledClient(useProxy: false, proxy: null));
    private static readonly ConcurrentDictionary<string, HttpClient> CustomProxyClients = new(StringComparer.OrdinalIgnoreCase);

    private static readonly HashSet<string> AllowedProxySchemes = new(StringComparer.OrdinalIgnoreCase)
    {
        "http",
        "https",
        "socks5",
        "socks5h",
        "socks4",
        "socks4a"
    };

    internal sealed record FetchResult(
        bool Ok,
        int HttpStatus,
        long ElapsedMs,
        string Content,
        long? Upload,
        long? Download,
        long? Total,
        long? Expire,
        string Error);

    private static HttpClient CreatePooledClient(bool useProxy, IWebProxy? proxy)
    {
        var handler = new SocketsHttpHandler
        {
            AutomaticDecompression = DecompressionMethods.All,
            AllowAutoRedirect = true,
            MaxAutomaticRedirections = 5,
            ConnectTimeout = TimeSpan.FromSeconds(10),
            PooledConnectionLifetime = TimeSpan.FromMinutes(2),
            PooledConnectionIdleTimeout = TimeSpan.FromMinutes(1),
            UseCookies = false,
            UseProxy = useProxy
        };

        if (useProxy && proxy != null)
        {
            handler.Proxy = proxy;
        }

        // 超时统一由单次请求 linkedCts 控制，确保覆盖连接、响应头与完整响应体读取。
        return new HttpClient(handler, disposeHandler: true)
        {
            Timeout = Timeout.InfiniteTimeSpan
        };
    }

    private static bool TryParseProxyUri(string rawProxy, out Uri proxyUri)
    {
        if (Uri.TryCreate(rawProxy, UriKind.Absolute, out var parsed) &&
            AllowedProxySchemes.Contains(parsed.Scheme) &&
            !string.IsNullOrWhiteSpace(parsed.Host) &&
            parsed.Port > 0)
        {
            proxyUri = parsed;
            return true;
        }

        proxyUri = null!;
        return false;
    }

    internal static async Task<FetchResult> FetchAsync(
        string url,
        string? ua,
        string? proxyMode,
        string? proxyUrl,
        CancellationToken cancellationToken)
    {
        var sw = Stopwatch.StartNew();
        var trimmedUrl = (url ?? string.Empty).Trim();
        if (!Uri.TryCreate(trimmedUrl, UriKind.Absolute, out var targetUri) ||
            (targetUri.Scheme != Uri.UriSchemeHttp && targetUri.Scheme != Uri.UriSchemeHttps))
        {
            return Fail(0, sw, "订阅地址必须是 http:// 或 https:// 链接");
        }

        HttpClient client;
        HttpClient? transientClient = null;
        var mode = (proxyMode ?? "system").Trim().ToLowerInvariant();
        if (mode == "direct")
        {
            client = DirectClient.Value;
        }
        else if (mode == "custom")
        {
            var rawProxy = (proxyUrl ?? string.Empty).Trim();
            if (!TryParseProxyUri(rawProxy, out var pUri))
            {
                return Fail(0, sw, "自定义代理地址格式无效，须包含协议前缀（例如 http://127.0.0.1:7897 或 socks5://127.0.0.1:7897）");
            }

            var cacheKey = pUri.AbsoluteUri;
            if (CustomProxyClients.TryGetValue(cacheKey, out var cached))
            {
                client = cached;
            }
            else if (CustomProxyClients.Count < MaxCachedCustomClients)
            {
                client = CustomProxyClients.GetOrAdd(cacheKey, _ => CreatePooledClient(useProxy: true, new WebProxy(pUri)));
            }
            else
            {
                transientClient = CreatePooledClient(useProxy: true, new WebProxy(pUri));
                client = transientClient;
            }
        }
        else
        {
            client = SystemClient.Value;
        }

        using var _ = transientClient;
        using var timeoutCts = new CancellationTokenSource(FetchTimeout);
        using var linkedCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, timeoutCts.Token);
        var token = linkedCts.Token;

        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, targetUri);
            var effectiveUa = string.IsNullOrWhiteSpace(ua) ? DefaultUserAgent : ua.Trim();
            request.Headers.TryAddWithoutValidation("User-Agent", effectiveUa);
            request.Headers.TryAddWithoutValidation("Accept", "*/*");

            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token).ConfigureAwait(false);
            var status = (int)response.StatusCode;
            var (upload, download, total, expire) = ParseUserinfo(response);

            if (!response.IsSuccessStatusCode)
            {
                return new FetchResult(
                    Ok: false,
                    HttpStatus: status,
                    ElapsedMs: sw.ElapsedMilliseconds,
                    Content: string.Empty,
                    Upload: upload,
                    Download: download,
                    Total: total,
                    Expire: expire,
                    Error: $"HTTP {status} {response.ReasonPhrase ?? string.Empty}".Trim());
            }

            if (response.Content.Headers.ContentLength is long declaredLen && declaredLen > MaxPayloadBytes)
            {
                return Fail(status, sw, $"订阅响应体过大（{declaredLen:N0} 字节），超过 4 MB 安全上限");
            }

            await using var stream = await response.Content.ReadAsStreamAsync(token).ConfigureAwait(false);
            using var buffer = new MemoryStream();
            var chunk = new byte[16384];
            int read;
            while ((read = await stream.ReadAsync(chunk, token).ConfigureAwait(false)) > 0)
            {
                if (buffer.Length + read > MaxPayloadBytes)
                {
                    return Fail(status, sw, "订阅内容超过 4 MB 安全上限");
                }
                buffer.Write(chunk, 0, read);
            }

            var content = Encoding.UTF8.GetString(buffer.ToArray()).TrimStart('\uFEFF');
            return new FetchResult(
                Ok: true,
                HttpStatus: status,
                ElapsedMs: sw.ElapsedMilliseconds,
                Content: content,
                Upload: upload,
                Download: download,
                Total: total,
                Expire: expire,
                Error: string.Empty);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            return Fail(0, sw, "窗口已关闭，拉取已取消");
        }
        catch (OperationCanceledException)
        {
            return Fail(0, sw, "拉取超时（超过 15 秒），可尝试切换代理模式或检查机场链接");
        }
        catch (HttpRequestException ex)
        {
            return Fail(0, sw, "网络请求失败：" + ex.Message);
        }
        catch (Exception ex)
        {
            return Fail(0, sw, "拉取异常：" + ex.Message);
        }
    }

    private static FetchResult Fail(int status, Stopwatch sw, string error)
        => new(false, status, sw.ElapsedMilliseconds, string.Empty, null, null, null, null, error);

    private static (long? Upload, long? Download, long? Total, long? Expire) ParseUserinfo(HttpResponseMessage response)
    {
        long? upload = null;
        long? download = null;
        long? total = null;
        long? expire = null;

        if (!response.Headers.TryGetValues("Subscription-Userinfo", out var values))
        {
            return (upload, download, total, expire);
        }

        var raw = string.Join(";", values);
        foreach (var part in raw.Split(';', StringSplitOptions.RemoveEmptyEntries))
        {
            var kv = part.Split('=', 2, StringSplitOptions.TrimEntries);
            if (kv.Length != 2) continue;
            if (!long.TryParse(kv[1], out var num)) continue;
            switch (kv[0].ToLowerInvariant())
            {
                case "upload": upload = num; break;
                case "download": download = num; break;
                case "total": total = num; break;
                case "expire": expire = num; break;
            }
        }
        return (upload, download, total, expire);
    }
}
