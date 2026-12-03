// ============================================================
// Mihomo Forge v1.3.3 — 扩展脚本（Script）
// 与 forge-merge.yaml 成对使用；职责：兜底与清理
// 沙箱无网络/文件 IO；入口 main(config, profileName)
// ============================================================

function main(config, profileName) {
  const providers = config["proxy-providers"] || {};
  const names = Object.keys(providers);
  if (names.length === 0) {
    console.warn("[forge] " + profileName + ": no proxy-providers, skip");
    return config;
  }
  config["proxies"] = [];
  const rules = (config["rules"] || []).filter(function (r) {
    return typeof r === "string" && r.trim().length > 0;
  });
  const hasMatch = rules.some(function (r) {
    return r.trim().toUpperCase().indexOf("MATCH") === 0;
  });
  if (!hasMatch) rules.push("MATCH,🚀 节点选择");
  config["rules"] = rules;
  console.log("[forge] profile=" + profileName + " providers=" + names.length + " rules=" + rules.length);
  return config;
}
