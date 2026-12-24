// ============================================================
// Mihomo Forge — 引擎模块 01：常量、地区库与静态表
// ============================================================

export const VERSION = "1.3.5";

// ------------------------------------------------------------
// §3.1 地区库
// ------------------------------------------------------------

// 内置 15 个常用地区组（默认启用前 7 个，其余可在策略分组页按需开启）。
export const REGION_ORDER = ["HK", "TW", "JP", "SG", "US", "DE", "KR", "GB", "CA", "AU", "FR", "NL", "IN", "TR", "TH"];

// 默认勾选的常用地区。
export const DEFAULT_REGIONS = ["HK", "TW", "JP", "SG", "US", "DE", "KR"];

export const REGIONS = {
  HK: { label: "🇭🇰 香港", regex: "(?i)(香港|港岛|港島|九龙|九龍|新界|Hong ?Kong|HKG|HKT|(?:^|[^A-Za-z])HK(?:[^A-Za-z]|$)|🇭🇰)" },
  TW: { label: "🇹🇼 台湾", regex: "(?i)(台湾|臺灣|台北|臺北|新北|桃园|桃園|台中|台南|高雄|彰化|新竹|Taiwan|Taipei|(?:^|[^A-Za-z])TW(?:[^A-Za-z]|$)|🇹🇼)" },
  JP: { label: "🇯🇵 日本", regex: "(?i)(日本|东京|東京|大阪|名古屋|横滨|橫濱|福冈|福岡|札幌|九州|冲绳|沖繩|Japan|Tokyo|Osaka|Nagoya|(?:^|[^A-Za-z])JP(?:[^A-Za-z]|$)|🇯🇵)" },
  SG: { label: "🇸🇬 新加坡", regex: "(?i)(新加坡|狮城|獅城|Singapore|SGP|(?:^|[^A-Za-z])SG(?:[^A-Za-z]|$)|🇸🇬)" },
  US: { label: "🇺🇸 美国", regex: "(?i)(美国|美國|洛杉矶|洛杉磯|圣何塞|聖荷西|硅谷|矽谷|西雅图|西雅圖|纽约|紐約|达拉斯|達拉斯|芝加哥|迈阿密|United States|America|Los Angeles|San Jose|Silicon Valley|Seattle|New York|Dallas|Chicago|Miami|USA|(?:^|[^A-Za-z])US(?:[^A-Za-z]|$)|🇺🇸)" },
  DE: { label: "🇩🇪 德国", regex: "(?i)(德国|德國|法兰克福|法蘭克福|柏林|慕尼黑|Germany|Frankfurt|Berlin|Munich|(?:^|[^A-Za-z])DE(?:[^A-Za-z]|$)|🇩🇪)" },
  KR: { label: "🇰🇷 韩国", regex: "(?i)(韩国|韓國|首尔|首爾|釜山|仁川|Korea|Seoul|Busan|Incheon|(?:^|[^A-Za-z])KR(?:[^A-Za-z]|$)|🇰🇷)" },
  GB: { label: "🇬🇧 英国", regex: "(?i)(英国|英國|英格兰|英格蘭|伦敦|倫敦|曼彻斯特|曼徹斯特|United Kingdom|Britain|England|London|Manchester|(?:^|[^A-Za-z])(?:UK|GBR)(?:[^A-Za-z]|$)|🇬🇧)" },
  CA: { label: "🇨🇦 加拿大", regex: "(?i)(加拿大|多伦多|多倫多|温哥华|溫哥華|蒙特利尔|蒙特婁|渥太华|渥太華|Canada|Toronto|Vancouver|Montreal|Ottawa|🇨🇦)" },
  AU: { label: "🇦🇺 澳大利亚", regex: "(?i)(澳大利亚|澳大利亞|澳洲|悉尼|雪梨|墨尔本|墨爾本|布里斯班|堪培拉|Australia|Sydney|Melbourne|Brisbane|Canberra|🇦🇺)" },
  FR: { label: "🇫🇷 法国", regex: "(?i)(法国|法國|巴黎|马赛|馬賽|里昂|France|Paris|Marseille|Lyon|🇫🇷)" },
  NL: { label: "🇳🇱 荷兰", regex: "(?i)(荷兰|荷蘭|阿姆斯特丹|鹿特丹|海牙|Netherlands|Holland|Amsterdam|Rotterdam|The Hague|🇳🇱)" },
  IN: { label: "🇮🇳 印度", regex: "(?i)(印度|孟买|孟買|新德里|德里|班加罗尔|班加羅爾|India|Mumbai|Delhi|Bangalore|🇮🇳)" },
  TR: { label: "🇹🇷 土耳其", regex: "(?i)(土耳其|伊斯坦布尔|伊斯坦堡|安卡拉|伊兹密尔|Turkey|Istanbul|Ankara|Izmir|🇹🇷)" },
  TH: { label: "🇹🇭 泰国", regex: "(?i)(泰国|泰國|曼谷|清迈|清邁|普吉|Thailand|Bangkok|Chiang Mai|Phuket|🇹🇭)" }
};

export const OTHER_GROUP_LABEL = "🌐 其他地区";
export const ENTRY_GROUP_LABEL = "🚀 节点选择";
export const INFO_GROUP_LABEL = "📊 机场信息";
export const DEFAULT_EXCLUDE_FILTER = "(?i)(剩余|到期|过期|流量|官网|网址|订阅|客服|通知|套餐|重置|购买|失联|群组)";
// 信息组（展示剩余流量 / 到期时间）使用的匹配正则；默认与信息节点词表一致。
export const INFO_FILTER = DEFAULT_EXCLUDE_FILTER;
export const DEFAULT_UA = "clash-verge/v2.5.10";
export const DEFAULT_INTERVAL = 3600;
export const TEST_URL = "https://www.gstatic.com/generate_204";

// 自定义策略组支持的类型与内置置顶策略。
export const CUSTOM_GROUP_TYPES = ["select", "url-test", "fallback", "load-balance"];
export const CUSTOM_GROUP_BUILTIN_PROXIES = ["DIRECT", "REJECT", "REJECT-DROP", "PASS"];
export const CUSTOM_GROUP_LB_STRATEGIES = ["consistent-hashing", "round-robin"];
export const CUSTOM_GROUP_LB_STRATEGY_DEFAULT = "consistent-hashing";
export const CUSTOM_GROUP_INTERVAL = 300;
export const CUSTOM_GROUP_TOLERANCE = 50;

// 完整配置（单文件）基础段预设；tun 及高级网络/DNS 字段仅在 base=mihomo 时生效。
export const FULL_CONFIG_BASES = ["verge", "mihomo"];
export const FULL_CONFIG_ENHANCED_MODES = ["fake-ip", "redir-host"];
export const DEFAULT_FULL_CONFIG_PORT = 7890;
export const DEFAULT_DNS_CN = ["https://223.5.5.5/dns-query", "https://doh.pub/dns-query"];
export const DEFAULT_DNS_FOREIGN = ["tls://8.8.8.8", "tls://1.1.1.1"];
export const DEFAULT_BOOTSTRAP_DNS = ["223.5.5.5", "119.29.29.29"];
// Steam 国内下载 CDN 及 302 跳转域名：避开 Fake-IP，让透明代理国内 IP 直通、降低内核 CPU 占用。
// 切勿加入 alibaba.cdn.steampipe.steamcontent.com 或 +.steamcontent.com（含海外缓存节点）。
export const DEFAULT_STEAM_CN_CDN_FAKE_IP_FILTER = [
  "+.dl.eccdnx.com",
  "+.clngaa.com",
  "+.cyngaa.com",
  "+.nsclouds.cn",
  "+.pphimalayanrt.com",
  "+.dl.bscstorage.net",
  "+.st.dl.pinyuncloud.com",
  "+.ksyna.com",
  "+.queniujq.cn",
  "+.8686c.com",
  "+.tnkjmec.com",
  "+.steamchina.com"
];
export const DEFAULT_FAKE_IP_FILTER = [
  "*.lan",
  "*.local",
  "*.localhost",
  "time.*.com",
  "time.nist.gov",
  "+.stun.*.*",
  "+.stun.*.*.*",
  "+.xboxlive.com",
  "+.nintendo.net",
  "+.push.apple.com",
  ...DEFAULT_STEAM_CN_CDN_FAKE_IP_FILTER
];
// 默认域名嗅探配置：TLS 补全 Steam WebSocket CM 端口段 27017-27039（不设 TLS override-destination），
// 避免加速器/本地 DNS 缓存绕过 Fake-IP 时因无域名而落入兜底代理。
export const DEFAULT_SNIFFER_LINES = [
  "sniffer:",
  "  enable: true",
  "  sniff:",
  "    HTTP:",
  "      ports: [80, 8080-8880]",
  "      override-destination: true",
  "    TLS:",
  '      ports: [443, 8443, "27017-27039"]',
  "    QUIC:",
  "      ports: [443, 8443]"
];
export const DEFAULT_FULL_CONFIG = { base: "verge", tun: false };

// ------------------------------------------------------------
// §3.2 内置规则集（.mrs）与镜像下载源
// ------------------------------------------------------------

// 4 个内置规则集的下载前缀；统一拼接 geosite/*.mrs。
export const RULE_SOURCE_BASES = {
  fastly: "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/",
  jsdelivr: "https://cdn.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/",
  github: "https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/"
};
export const RULE_SOURCE_IDS = ["fastly", "jsdelivr", "github", "custom"];
export const DEFAULT_RULE_SOURCE = { base: "fastly", custom: "" };

export const DEFAULT_GHPROXY_PREFIX = "https://gh-proxy.com/";
export const RULE_MIRROR_PRESETS = [
  {
    id: "fastly",
    label: "Fastly jsDelivr（推荐）",
    desc: "https://fastly.jsdelivr.net/gh/<owner>/<repo>@<ref>/<path>"
  },
  {
    id: "jsdelivr",
    label: "jsDelivr 主站",
    desc: "https://cdn.jsdelivr.net/gh/<owner>/<repo>@<ref>/<path>"
  },
  {
    id: "github",
    label: "GitHub 原始直连",
    desc: "https://raw.githubusercontent.com/<owner>/<repo>/<ref>/<path>"
  },
  {
    id: "ghproxy",
    label: "gh-proxy 反代",
    desc: "https://gh-proxy.com/https://raw.githubusercontent.com/<owner>/<repo>/<ref>/<path>"
  },
  {
    id: "custom",
    label: "自定义镜像前缀",
    desc: "自定义反代前缀（如 https://my-proxy.example/）或自定义基址"
  }
];

export const RULE_PROVIDER_DEFS = {
  private: {
    type: "http",
    behavior: "domain",
    format: "mrs",
    file: "private.mrs",
    interval: 86400,
    path: "./ruleset/private.mrs"
  },
  reject: {
    type: "http",
    behavior: "domain",
    format: "mrs",
    file: "category-ads-all.mrs",
    interval: 86400,
    path: "./ruleset/reject.mrs"
  },
  direct: {
    type: "http",
    behavior: "domain",
    format: "mrs",
    file: "cn.mrs",
    interval: 86400,
    path: "./ruleset/direct.mrs"
  },
  proxy: {
    type: "http",
    behavior: "domain",
    format: "mrs",
    file: "gfw.mrs",
    interval: 86400,
    path: "./ruleset/proxy.mrs"
  }
};

// ------------------------------------------------------------
// §3.2b v0.12 自定义 rule-providers
// ------------------------------------------------------------
// 用户在 UI 里维护的自定义规则集；type 固定 http，path 由 name/format 自动生成。
export const RULE_SET_BEHAVIORS = ["domain", "ipcidr", "classical"];
export const RULE_SET_FORMATS = ["mrs", "yaml", "text"];
export const RULE_PROVIDER_INTERVAL = 86400;

export const RULE_PROVIDER_EXT = { mrs: ".mrs", yaml: ".yaml", text: ".txt" };

export const BUILTIN_RULE_PROVIDER_IDS = Object.keys(RULE_PROVIDER_DEFS);

// ------------------------------------------------------------
// §3.3 内置规则链 + §3.4 别名映射
// ------------------------------------------------------------

export const BASE_RULES = [
  "RULE-SET,private,DIRECT",
  "RULE-SET,reject,REJECT",
  "RULE-SET,direct,DIRECT",
  "RULE-SET,proxy,🚀 节点选择",
  "GEOIP,LAN,DIRECT,no-resolve",
  "GEOIP,CN,DIRECT"
];

export const MATCH_RULE = "MATCH,🚀 节点选择";

// ------------------------------------------------------------
// §3.3b v0.11 规则模型：单列表 rules.items
// ------------------------------------------------------------
// items 是规则顺序的唯一来源：{ raw, source: "default|custom|imported", modified?: boolean }
// MATCH 必须最后一条且锁定（UI 不允许拖动/删除）。
export const RULE_SOURCES = ["default", "custom", "imported"];

// 规则类型元数据（UI 下拉 + 校验共用）。needsContent=false 的只有 MATCH/FINAL。
// noResolve=true 表示该类型允许追加 no-resolve 后缀（校验白名单另行限制）。
export const RULE_TYPES = [
  { type: "DOMAIN", label: "DOMAIN（精确域名）", needsContent: true, noResolve: false, placeholder: "example.com" },
  { type: "DOMAIN-SUFFIX", label: "DOMAIN-SUFFIX（域名后缀）", needsContent: true, noResolve: false, placeholder: "google.com" },
  { type: "DOMAIN-KEYWORD", label: "DOMAIN-KEYWORD（域名关键词）", needsContent: true, noResolve: false, placeholder: "google" },
  { type: "DOMAIN-REGEX", label: "DOMAIN-REGEX（域名正则）", needsContent: true, noResolve: false, placeholder: "^ads?\\." },
  { type: "GEOSITE", label: "GEOSITE（GeoSite 分类）", needsContent: true, noResolve: false, placeholder: "cn" },
  { type: "GEOIP", label: "GEOIP（IP 归属地）", needsContent: true, noResolve: true, placeholder: "CN" },
  { type: "IP-CIDR", label: "IP-CIDR（IPv4 网段）", needsContent: true, noResolve: true, placeholder: "203.0.113.0/24" },
  { type: "IP-CIDR6", label: "IP-CIDR6（IPv6 网段）", needsContent: true, noResolve: true, placeholder: "2001:db8::/32" },
  { type: "SRC-IP-CIDR", label: "SRC-IP-CIDR（来源 IPv4 网段）", needsContent: true, noResolve: true, placeholder: "192.168.1.0/24" },
  { type: "SRC-IP-CIDR6", label: "SRC-IP-CIDR6（来源 IPv6 网段）", needsContent: true, noResolve: true, placeholder: "2001:db8::/32" },
  { type: "IP-ASN", label: "IP-ASN（自治系统号）", needsContent: true, noResolve: true, placeholder: "13335" },
  { type: "SRC-GEOIP", label: "SRC-GEOIP（来源 IP 归属地）", needsContent: true, noResolve: false, placeholder: "LAN" },
  { type: "SRC-IP-ASN", label: "SRC-IP-ASN（来源自治系统号）", needsContent: true, noResolve: true, placeholder: "13335" },
  { type: "SRC-PORT", label: "SRC-PORT（来源端口）", needsContent: true, noResolve: false, placeholder: "6881" },
  { type: "DST-PORT", label: "DST-PORT（目标端口）", needsContent: true, noResolve: false, placeholder: "443" },
  { type: "PROCESS-NAME", label: "PROCESS-NAME（进程名）", needsContent: true, noResolve: false, placeholder: "chrome.exe" },
  { type: "PROCESS-PATH", label: "PROCESS-PATH（进程路径）", needsContent: true, noResolve: false, placeholder: "C:/Program Files/App/app.exe" },
  { type: "RULE-SET", label: "RULE-SET（规则集）", needsContent: true, noResolve: true, placeholder: "private" },
  { type: "SCRIPT", label: "SCRIPT（脚本）", needsContent: true, noResolve: false, placeholder: "script-name" },
  { type: "MATCH", label: "MATCH（兜底，必须最后）", needsContent: false, noResolve: false, placeholder: "" },
  { type: "FINAL", label: "FINAL（MATCH 别名）", needsContent: false, noResolve: false, placeholder: "" }
];

export const RULE_TYPE_MAP = {};
for (const meta of RULE_TYPES) RULE_TYPE_MAP[meta.type] = meta;

// no-resolve 只允许出现在这些类型上（mihomo 语义：IP/CIDR 及含 IP 列表的 RULE-SET）。
export const NO_RESOLVE_TYPES = ["GEOIP", "IP-CIDR", "IP-CIDR6", "SRC-IP-CIDR", "SRC-IP-CIDR6", "RULE-SET"];

// 规则模板：UI「从模板添加」用。每组 { id, label, items: [{type, content, defaultTarget}] }。
export const RULE_TEMPLATES = [
  {
    id: "ai",
    label: "AI 服务",
    items: [
      { type: "DOMAIN-SUFFIX", content: "openai.com", defaultTarget: ENTRY_GROUP_LABEL },
      { type: "DOMAIN-SUFFIX", content: "chatgpt.com", defaultTarget: ENTRY_GROUP_LABEL },
      { type: "DOMAIN-SUFFIX", content: "anthropic.com", defaultTarget: ENTRY_GROUP_LABEL },
      { type: "DOMAIN-SUFFIX", content: "claude.ai", defaultTarget: ENTRY_GROUP_LABEL },
      { type: "DOMAIN-SUFFIX", content: "gemini.google.com", defaultTarget: ENTRY_GROUP_LABEL },
      { type: "DOMAIN-SUFFIX", content: "perplexity.ai", defaultTarget: ENTRY_GROUP_LABEL }
    ]
  },
  {
    id: "stream",
    label: "流媒体",
    items: [
      { type: "DOMAIN-SUFFIX", content: "netflix.com", defaultTarget: ENTRY_GROUP_LABEL },
      { type: "DOMAIN-SUFFIX", content: "nflxvideo.net", defaultTarget: ENTRY_GROUP_LABEL },
      { type: "DOMAIN-SUFFIX", content: "youtube.com", defaultTarget: ENTRY_GROUP_LABEL },
      { type: "DOMAIN-SUFFIX", content: "googlevideo.com", defaultTarget: ENTRY_GROUP_LABEL },
      { type: "DOMAIN-SUFFIX", content: "disneyplus.com", defaultTarget: ENTRY_GROUP_LABEL },
      { type: "DOMAIN-SUFFIX", content: "spotify.com", defaultTarget: ENTRY_GROUP_LABEL },
      { type: "DOMAIN-SUFFIX", content: "twitch.tv", defaultTarget: ENTRY_GROUP_LABEL },
      { type: "DOMAIN-SUFFIX", content: "primevideo.com", defaultTarget: ENTRY_GROUP_LABEL }
    ]
  },
  {
    id: "telegram",
    label: "Telegram",
    items: [
      { type: "DOMAIN-SUFFIX", content: "telegram.org", defaultTarget: ENTRY_GROUP_LABEL },
      { type: "DOMAIN-SUFFIX", content: "t.me", defaultTarget: ENTRY_GROUP_LABEL },
      { type: "DOMAIN-SUFFIX", content: "telegram.me", defaultTarget: ENTRY_GROUP_LABEL },
      { type: "IP-CIDR", content: "91.108.4.0/22", defaultTarget: ENTRY_GROUP_LABEL }
    ]
  },
  {
    id: "apple",
    label: "Apple",
    items: [
      { type: "DOMAIN-SUFFIX", content: "apple.com", defaultTarget: ENTRY_GROUP_LABEL },
      { type: "DOMAIN-SUFFIX", content: "icloud.com", defaultTarget: ENTRY_GROUP_LABEL },
      { type: "DOMAIN-SUFFIX", content: "mzstatic.com", defaultTarget: ENTRY_GROUP_LABEL },
      { type: "DOMAIN-SUFFIX", content: "cdn-apple.com", defaultTarget: ENTRY_GROUP_LABEL }
    ]
  },
  {
    id: "microsoft",
    label: "Microsoft",
    items: [
      { type: "DOMAIN-SUFFIX", content: "microsoft.com", defaultTarget: ENTRY_GROUP_LABEL },
      { type: "DOMAIN-SUFFIX", content: "live.com", defaultTarget: ENTRY_GROUP_LABEL },
      { type: "DOMAIN-SUFFIX", content: "microsoftonline.com", defaultTarget: ENTRY_GROUP_LABEL },
      { type: "DOMAIN-SUFFIX", content: "office.com", defaultTarget: ENTRY_GROUP_LABEL }
    ]
  },
  {
    id: "ads",
    label: "广告拦截",
    items: [{ type: "RULE-SET", content: "reject", defaultTarget: "REJECT" }]
  }
];

export const ALIAS_TARGETS = [
  {
    test: /广告|廣告|拦截|攔截|去广|去廣|净化|淨化|隐私|隱私|追踪|追蹤|跟踪|跟蹤|劫持|恶意|惡意|钓鱼|釣魚|木马|木馬|黑名单|黑名單|拒绝|拒絕|banad|banprogramad|(?:^|[^a-z])(?:reject(?:[-_ ]?drop)?|adblock|ad[-_ ]?block|adguard|ad[-_ ]?reject|ad[-_ ]?filter|ads|ad|advertising|advert|privacy|tracker|tracking|telemetry|hijack(?:ing)?|malware|phishing|block|ban)(?:[^a-z]|$)/i,
    target: "REJECT"
  },
  {
    test: /直连|直連|白名单|白名單|局域网|局域網|本地|本土|内网|內網|私有|国内|國內|大陆|大陸|内地|內地|中国(?!香港|台湾|臺灣|澳门|澳門|港台|港澳)|中國(?!香港|台湾|臺灣|澳门|澳門|港台|港澳)|(?:^|[^a-z])(?:direct|private|lan|local|domestic|mainland|china)(?:[^a-z]|$)|(?:^|[^a-z])cn(?![a-z0-9])/i,
    target: "DIRECT"
  },
  { test: /.*/, target: "🚀 节点选择" }
];

// 导入规则分组语义分类库（用于规则目标智能映射与规则内容推断，支持二级父分类归并）
export const IMPORT_GROUP_CATEGORIES = [
  {
    id: "ai",
    label: "AI 服务",
    nameTest: /(?:^|[^a-z])(?:ai|aigc|gpt|chatgpt|openai|claude|anthropic|gemini|copilot|perplexity|midjourney|grok|xai|poe|deepseek|cursor|sora|llm|bard)(?:[^a-z]|$)|人工智能|大模型/i,
    contentTest: /openai\.com|chatgpt\.com|oaistatic\.com|oaiusercontent\.com|anthropic\.com|claude\.ai|gemini\.google\.com|generativelanguage\.googleapis\.com|perplexity\.ai|midjourney\.com|x\.ai|grok\.com|poe\.com|cursor\.(?:sh|com)|deepseek\.com|geosite[,:/-]openai|geosite[,:/-]anthropic|geosite[,:/-]google-gemini/i
  },
  {
    id: "youtube",
    label: "YouTube",
    parent: "streaming",
    nameTest: /油管|youtube|(?:^|[^a-z])ytb?(?:[^a-z]|$)/i,
    contentTest: /youtube\.com|youtu\.be|googlevideo\.com|ytimg\.com|youtubei\.googleapis\.com|geosite[,:/-]youtube/i
  },
  {
    id: "netflix",
    label: "Netflix",
    parent: "streaming",
    nameTest: /奈飞|奈菲|网飞|網飛|netflix|(?:^|[^a-z])nf(?:[^a-z]|$)/i,
    contentTest: /netflix\.com|netflix\.net|nflxvideo\.net|nflximg\.|nflxext\.com|nflxso\.net|geosite[,:/-]netflix/i
  },
  {
    id: "disney",
    label: "Disney+",
    parent: "streaming",
    nameTest: /迪士尼|disney\+?|disneyplus/i,
    contentTest: /disneyplus\.com|disney-plus\.net|bamgrid\.com|dssott\.com|geosite[,:/-]disney/i
  },
  {
    id: "spotify",
    label: "Spotify",
    parent: "streaming",
    nameTest: /声田|聲田|spotify/i,
    contentTest: /spotify\.com|scdn\.co|spoti\.fi|pscdn\.co|geosite[,:/-]spotify/i
  },
  {
    id: "tiktok",
    label: "TikTok",
    parent: "streaming",
    nameTest: /tiktok|国际抖音|海外抖音|國際抖音/i,
    contentTest: /tiktok\.com|tiktokv\.com|tiktokcdn\.com|byteoversea\.com|musical\.ly|geosite[,:/-]tiktok/i
  },
  {
    id: "emby",
    label: "Emby / 媒体库",
    parent: "streaming",
    nameTest: /emby|plex|jellyfin/i,
    contentTest: /emby\.media|plex\.tv|plex\.direct|jellyfin/i
  },
  {
    id: "bahamut",
    label: "巴哈姆特",
    parent: "streaming",
    nameTest: /巴哈姆特|巴哈|动画疯|動畫瘋|bahamut/i,
    contentTest: /bahamut\.com\.tw|gamer\.com\.tw|geosite[,:/-]bahamut/i
  },
  {
    id: "cn_media",
    label: "国内媒体 / B站",
    nameTest: /国内媒体|國內媒體|大陆媒体|大陸媒體|国内影音|國內影音|国内流媒体|國內流媒體|哔哩哔哩|嗶哩嗶哩|b站|bilibili|网易云|網易雲|netease|爱奇艺|愛奇藝|iqiyi|腾讯视频|騰訊視頻|优酷|優酷|youku|芒果tv|qq音乐|qq音樂/i,
    contentTest: /bilibili\.com|bilivideo\.com|hdslb\.com|biliapi\.|iqiyi\.com|qiyi\.com|youku\.com|v\.qq\.com|music\.163\.com|y\.qq\.com|mgtv\.com|geosite[,:/-]bilibili/i
  },
  {
    id: "streaming",
    label: "流媒体",
    nameTest: /流媒体|流媒體|国际媒体|國際媒體|国外媒体|國外媒體|海外媒体|海外媒體|欧美媒体|歐美媒體|日韩媒体|日韓媒體|港台媒体|港台媒體|影音|视频|視頻|影视|影視|动漫|動漫|prime ?video|apple ?tv\+?|paramount\+?|peacock|(?:^|[^a-z])(?:stream(?:ing)?|media|video|music|ott|hbo(?: ?max)?|max|hulu|dazn|abema|niconico|tv)(?:[^a-z]|$)/i,
    contentTest: /vimeo\.com|twitch\.tv|jtvnw\.net|hbomax\.com|hbo\.com|max\.com|hulu\.com|primevideo\.com|soundcloud\.com|dazn\.com|abema\.tv|nicovideo\.jp/i
  },
  {
    id: "apple",
    label: "Apple",
    nameTest: /苹果|蘋果|apple|icloud|app ?store|itunes|testflight|macos|ios/i,
    contentTest: /apple\.com|icloud\.com|mzstatic\.com|cdn-apple\.com|itunes\.apple\.com|icloud-content\.com|me\.com|geosite[,:/-]apple/i
  },
  {
    id: "microsoft",
    label: "Microsoft",
    nameTest: /微软|微軟|microsoft|onedrive|office|outlook|bing|必应|必應|xbox|windows|azure|teams|sharepoint|msn|skype/i,
    contentTest: /microsoft\.com|microsoftonline\.com|live\.com|office\.com|office365\.com|onedrive\.|bing\.com|msn\.com|windowsupdate\.com|azure\.com|xboxlive\.com|gfx\.ms|geosite[,:/-]microsoft/i
  },
  {
    id: "google",
    label: "Google",
    nameTest: /谷歌|google|gmail|fcm|gcp|firebase|chrome|android|pixel/i,
    contentTest: /google\.com|google\.[a-z]{2,3}|gmail\.com|gstatic\.com|googleapis\.com|googleusercontent\.com|ggpht\.com|gvt[0-9]\.com|android\.com|chrome\.com|firebase(?:io)?\.com|geosite[,:/-]google/i
  },
  {
    id: "telegram",
    label: "Telegram",
    nameTest: /电报|電報|纸飞机|紙飛機|telegram|(?:^|[^a-z])tg(?:[^a-z]|$)/i,
    contentTest: /telegram\.org|telegram\.me|t\.me|tdesktop\.com|telesco\.pe|telegra\.ph|91\.108\.(?:4|8|12|16|20|56)\.|149\.154\.16[0-9]\.|geosite[,:/-]telegram/i
  },
  {
    id: "twitter",
    label: "Twitter / X",
    parent: "social",
    nameTest: /推特|twitter|(?:^|[^a-z])x\.com(?:[^a-z]|$)/i,
    contentTest: /twitter\.com|twimg\.com|t\.co|x\.com|tweetdeck\.com|geosite[,:/-]twitter/i
  },
  {
    id: "discord",
    label: "Discord",
    parent: "social",
    nameTest: /discord/i,
    contentTest: /discord\.com|discord\.gg|discordapp\.com|discordcdn\.com|geosite[,:/-]discord/i
  },
  {
    id: "social",
    label: "社交媒体",
    nameTest: /社交|海外社交|国外社交|facebook|instagram|reddit|whatsapp|threads|linkedin|snapchat|pinterest|tumblr|(?:^|[^a-z])line(?:[^a-z]|$)/i,
    contentTest: /facebook\.com|fbcdn\.net|instagram\.com|cdninstagram\.com|reddit\.com|redd\.it|redditmedia\.com|whatsapp\.com|whatsapp\.net|line\.me|threads\.net|linkedin\.com/i
  },
  {
    id: "github",
    label: "GitHub",
    parent: "dev",
    nameTest: /github/i,
    contentTest: /github\.com|githubusercontent\.com|githubassets\.com|github\.io|ghcr\.io|geosite[,:/-]github/i
  },
  {
    id: "dev",
    label: "开发 / 云服务",
    nameTest: /开发|開發|编程|編程|代码|代碼|开发者|開發者|极客|極客|docker|npm|pypi|jetbrains|vercel|cloudflare|stackoverflow|heroku|digitalocean|(?:^|[^a-z])(?:dev(?:eloper)?|aws|cf)(?:[^a-z]|$)/i,
    contentTest: /docker\.(?:com|io)|npmjs\.(?:org|com)|pypi\.org|pythonhosted\.org|jetbrains\.com|vercel\.|cloudflare\.com|amazonaws\.com|stackoverflow\.com|gitlab\.com/i
  },
  {
    id: "steam",
    label: "Steam",
    parent: "gaming",
    nameTest: /steam/i,
    contentTest: /steampowered\.com|steamcommunity\.com|steamstatic\.com|steamcontent\.com|steamgames\.com|geosite[,:/-]steam/i
  },
  {
    id: "gaming",
    label: "游戏平台",
    nameTest: /游戏|遊戲|联机|聯機|主机游戏|主機遊戲|epic ?games|ubisoft|育碧|blizzard|暴雪|riot|拳头|拳頭|nintendo|任天堂|playstation|sony|psn|mihoyo|米哈游|hoyoverse|roblox|minecraft|xbox ?game|(?:^|[^a-z])(?:gam(?:ing|es?)|ea)(?:[^a-z]|$)/i,
    contentTest: /epicgames\.com|unrealengine\.com|ubisoft\.com|ea\.com|battle\.net|blizzard\.com|riotgames\.com|leagueoflegends\.com|nintendo\.|playstation\.|sonyentertainmentnetwork\.com|hoyoverse\.com|roblox\.com|minecraft\.net/i
  },
  {
    id: "finance",
    label: "金融 / 支付 / 加密",
    nameTest: /金融|支付|银行|銀行|证券|證券|券商|外汇|外匯|加密|虚拟币|虛擬幣|区块链|區塊鏈|数字货币|數字貨幣|币安|幣安|欧易|歐易|paypal|stripe|wise|binance|okx|coinbase|bybit|kraken|crypto|web3|(?:^|[^a-z])(?:pay|finance|bank)(?:[^a-z]|$)/i,
    contentTest: /paypal\.com|paypalobjects\.com|stripe\.com|wise\.com|binance\.com|okx\.com|coinbase\.com|kraken\.com|metamask\.io/i
  },
  {
    id: "scholar",
    label: "学术 / 百科",
    nameTest: /学术|學術|科研|论文|論文|维基|維基|百科|文献|文獻|scholar|wikipedia|arxiv|ieee|sciencedirect|springer/i,
    contentTest: /scholar\.google\.|wikipedia\.org|wikimedia\.org|arxiv\.org|ieee\.org|sciencedirect\.com|springer\.com|nature\.com|researchgate\.net/i
  },
  {
    id: "shopping",
    label: "跨境购物",
    nameTest: /购物|購物|海淘|电商|電商|亚马逊|亞馬遜|amazon|ebay|shopify|rakuten|mercari/i,
    contentTest: /amazon\.|ssl-images-amazon\.com|media-amazon\.com|ebay\.|shopify\.com|rakuten\.co\.jp/i
  },
  {
    id: "speedtest",
    label: "测速",
    nameTest: /测速|測速|网络测速|網絡測試|网络测试|速度测试|speedtest|networktest/i,
    contentTest: /speedtest\.net|ooklaserver\.net|fast\.com/i
  },
  {
    id: "dedicated",
    label: "专线 / 家宽",
    nameTest: /专线|專線|家宽|家寬|住宅|商宽|商寬|原生|静态|靜態|低延迟|低延遲|高速|独享|獨享|iplc|iepl|cn2|gia|bgp|vip|premium/i
  },
  {
    id: "download",
    label: "下载 / PT / BT",
    nameTest: /下载|下載|网盘|網盤|云盘|雲盤|pikpak|mega|dropbox|terabox|trackers?list|(?:^|[^a-z])(?:bt|pt|p2p|torrent|aria2|download)(?:[^a-z]|$)/i,
    contentTest: /mypikpak\.com|mega\.nz|mega\.co\.nz|dropbox\.com|dropboxusercontent\.com|terabox\.com/i
  }
];

// 合法组目标（导入规则映射后只允许这 3 个）
export const LEGAL_TARGETS = [ENTRY_GROUP_LABEL, "DIRECT", "REJECT"];
export const ILLEGAL_GROUP_NAMES = ["DIRECT", "REJECT", "GLOBAL"];
export const RESERVED_YAML_WORDS = /^(?:true|false|null|yes|no|on|off|~)$/i;

// 自定义节点常用协议的必填字段（其余字段原样输出；未知协议只给 warning）
export const CUSTOM_PROTOCOL_REQUIRED = {
  ss: ["cipher", "password"],
  vmess: ["uuid"],
  vless: ["uuid"],
  trojan: ["password"],
  hysteria2: ["password"],
  tuic: ["uuid", "password"],
  anytls: ["password"],
  socks5: [],
  http: []
};

// ============================================================
// v0.13 常用社区规则集预设（MetaCubeX meta-rules-dat .mrs）
// ============================================================

export const COMMUNITY_RULE_PROVIDER_PRESETS = [
  { name: "openai", label: "OpenAI / ChatGPT", behavior: "domain", format: "mrs", url: "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/openai.mrs", interval: 86400 },
  { name: "anthropic", label: "Claude / Anthropic", behavior: "domain", format: "mrs", url: "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/anthropic.mrs", interval: 86400 },
  { name: "google_gemini", label: "Google Gemini", behavior: "domain", format: "mrs", url: "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/google-gemini.mrs", interval: 86400 },
  { name: "youtube", label: "YouTube", behavior: "domain", format: "mrs", url: "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/youtube.mrs", interval: 86400 },
  { name: "netflix", label: "Netflix", behavior: "domain", format: "mrs", url: "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/netflix.mrs", interval: 86400 },
  { name: "telegram", label: "Telegram 域名", behavior: "domain", format: "mrs", url: "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/telegram.mrs", interval: 86400 },
  { name: "telegram_ip", label: "Telegram IP", behavior: "ipcidr", format: "mrs", url: "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geoip/telegram.mrs", interval: 86400 },
  { name: "steam", label: "Steam", behavior: "domain", format: "mrs", url: "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/steam.mrs", interval: 86400 },
  { name: "github", label: "GitHub", behavior: "domain", format: "mrs", url: "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/github.mrs", interval: 86400 },
  { name: "apple", label: "Apple", behavior: "domain", format: "mrs", url: "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/apple.mrs", interval: 86400 },
  { name: "microsoft", label: "Microsoft", behavior: "domain", format: "mrs", url: "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/microsoft.mrs", interval: 86400 }
];

// ============================================================
// v1.2.0 Nikki 路由器与多人隔离模式常量
// ============================================================

export const NIKKI_PROFILE_MODES = ["standalone", "mixin"];
export const NIKKI_PROXY_MODES = ["tproxy", "redirect-tun"];
export const NIKKI_MEMBER_GROUP_PRESETS = ["simple", "regions"];
export const NIKKI_MEMBER_RULE_PRESETS = ["cn-direct", "global", "gfw", "direct"];
export const NIKKI_FALLBACK_ACTIONS = ["DIRECT", "REJECT"];
export const DEFAULT_NIKKI_DNS_PORT = 1053;
export const DEFAULT_NIKKI_PROFILE_FILE = "forge-nikki.yaml";
export const DEFAULT_NIKKI_CONFIG = {
  enabled: false,
  profileMode: "standalone",
  proxyMode: "tproxy",
  dnsListenPort: DEFAULT_NIKKI_DNS_PORT,
  ipv6: false,
  routerProxy: false,
  disableFlowOffload: true,
  lowMemory: true,
  fallbackAction: "DIRECT",
  profileFileName: DEFAULT_NIKKI_PROFILE_FILE,
  members: []
};
