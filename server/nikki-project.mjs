// ============================================================
// Mihomo Forge Server — v1.3.4 Nikki 专用工程文件导入、兼容转换与摘要
// 支持导入：
//   1) v1.3.4 Nikki 完整工程单文件 (mihomo-forge-nikki.json)
//   2) v1.3.3+ 独立 Nikki 工作区文件 (nikki-workspace.json)
//      - ownerSourceMode === "pulled-snapshot": 自动还原 ownerPulledSnapshot
//      - ownerSourceMode === "profile-ref": 自动与服务端客户端 project.json 合并
// ============================================================
import {
  REGION_ORDER,
  RULE_PROVIDER_DEFS,
  normalizeProject
} from "../src/engine.mjs";

function isPlainObject(v) {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

export function isBundledNikkiProjectJson(raw) {
  return (
    isPlainObject(raw) &&
    isPlainObject(raw.nikki) &&
    (Array.isArray(raw.providers) || isPlainObject(raw.rules) || typeof raw.version === "string")
  );
}

export function isNikkiWorkspaceJson(raw) {
  return (
    isPlainObject(raw) &&
    isPlainObject(raw.nikki) &&
    !Array.isArray(raw.providers) &&
    !isPlainObject(raw.rules) &&
    typeof raw.version !== "string"
  );
}

function parseDnsListText(val) {
  if (Array.isArray(val)) {
    return val.map((x) => String(x == null ? "" : x).trim()).filter(Boolean);
  }
  if (typeof val === "string") {
    return val
      .split(/[\r\n,]+/)
      .map((x) => x.trim())
      .filter(Boolean);
  }
  return undefined;
}

/**
 * 将桌面端 serializeDraftSnapshot 产出的 UI 草稿快照转为标准引擎 project 对象。
 */
function convertDraftSnapshotToProjectInput(snapshot) {
  if (!isPlainObject(snapshot)) return {};
  const out = Object.assign({}, snapshot);

  // UI 快照的 regions 可能是 { HK: true, TW: false, ... } 布尔映射
  if (isPlainObject(snapshot.regions)) {
    const order = Array.isArray(snapshot.regionOrder) && snapshot.regionOrder.length > 0
      ? snapshot.regionOrder
      : REGION_ORDER;
    const selected = [];
    for (const code of order) {
      if (snapshot.regions[code] === true) selected.push(code);
    }
    for (const code of Object.keys(snapshot.regions)) {
      if (snapshot.regions[code] === true && !selected.includes(code)) selected.push(code);
    }
    out.regions = selected;
  }

  // UI 快照的 builtinRuleProviders 与引擎格式一致，保持布尔映射对象
  if (isPlainObject(snapshot.builtinRuleProviders)) {
    const map = {};
    for (const name of Object.keys(RULE_PROVIDER_DEFS)) {
      map[name] = snapshot.builtinRuleProviders[name] !== false;
    }
    out.builtinRuleProviders = map;
  }

  // UI 快照的 full* 扁平字段还原为 fullConfig
  if (!isPlainObject(snapshot.fullConfig)) {
    const fc = {};
    if (snapshot.fullBase === "verge" || snapshot.fullBase === "mihomo") fc.base = snapshot.fullBase;
    if (typeof snapshot.fullTun === "boolean") fc.tun = snapshot.fullTun;
    if (snapshot.fullMixedPort !== undefined) {
      const p = Number(snapshot.fullMixedPort);
      if (Number.isInteger(p) && p >= 1 && p <= 65535) fc.mixedPort = p;
    }
    if (typeof snapshot.fullAllowLan === "boolean") fc.allowLan = snapshot.fullAllowLan;
    if (typeof snapshot.fullIpv6 === "boolean") fc.ipv6 = snapshot.fullIpv6;
    if (snapshot.fullEnhancedMode === "fake-ip" || snapshot.fullEnhancedMode === "redir-host") {
      fc.enhancedMode = snapshot.fullEnhancedMode;
    }
    const dnsCn = parseDnsListText(snapshot.fullDnsCn);
    if (dnsCn && dnsCn.length > 0) fc.dnsCn = dnsCn;
    const dnsForeign = parseDnsListText(snapshot.fullDnsForeign);
    if (dnsForeign && dnsForeign.length > 0) fc.dnsForeign = dnsForeign;
    if (Object.keys(fc).length > 0) out.fullConfig = fc;
  }

  delete out.nikki;
  return out;
}

/**
 * 与桌面端 v1.3.4 reconcileOwnerProviders 对齐：
 * 确保主用户（owner）的 providers 均指向有效订阅源；若全失效则自动补全当前全部有效源。
 */
function reconcileOwnerProviders(project) {
  if (!project || !project.nikki || !Array.isArray(project.nikki.members)) return project;
  const valid = new Set(
    (Array.isArray(project.providers) ? project.providers : [])
      .map((p) => String(p && p.id ? p.id : "").trim())
      .filter(Boolean)
  );
  if (Array.isArray(project.customNodes) && project.customNodes.length > 0) {
    valid.add("p_custom");
  }
  const all = Array.from(valid);
  const nextMembers = project.nikki.members.map((m) => {
    if (!m || m.role !== "owner") return m;
    if (m.importedProject && isPlainObject(m.importedProject)) return m;
    const cur = Array.isArray(m.providers) ? m.providers : [];
    const kept = cur.filter((pid) => valid.has(pid));
    return Object.assign({}, m, { providers: kept.length > 0 ? kept : all });
  });
  return Object.assign({}, project, {
    nikki: Object.assign({}, project.nikki, { members: nextMembers })
  });
}

/**
 * 解析并规范化上传到服务端的 Nikki 专用工程 JSON。
 * @param {unknown} raw - 用户上传或编辑的 JSON 对象
 * @param {object|null} fallbackClientProject - 服务端当前客户端 project.json（供 profile-ref 模式兜底引用）
 * @returns {{ kind: "nikki-bundled" | "nikki-workspace-snapshot" | "nikki-workspace-ref", project: object }}
 */
export function parseImportedNikkiProject(raw, fallbackClientProject = null) {
  if (!isPlainObject(raw)) {
    throw new Error("Nikki 工程文件必须是合法的 JSON 对象");
  }
  if (!isPlainObject(raw.nikki)) {
    throw new Error(
      "该文件缺少 nikki 配置段，不是 Nikki 专用工程文件。请在 Mihomo Forge v1.3.4 桌面端选择「Nikki 完整工程」导出 mihomo-forge-nikki.json 后导入。"
    );
  }

  let kind = "nikki-bundled";
  let baseInput;

  if (isBundledNikkiProjectJson(raw)) {
    kind = "nikki-bundled";
    baseInput = Object.assign({}, raw);
  } else if (isNikkiWorkspaceJson(raw)) {
    const hasPulledSnapshot =
      raw.ownerSourceMode === "pulled-snapshot" && isPlainObject(raw.ownerPulledSnapshot);
    if (hasPulledSnapshot) {
      kind = "nikki-workspace-snapshot";
      baseInput = convertDraftSnapshotToProjectInput(raw.ownerPulledSnapshot);
    } else if (isPlainObject(fallbackClientProject)) {
      kind = "nikki-workspace-ref";
      baseInput = Object.assign({}, fallbackClientProject);
      delete baseInput.nikki;
    } else {
      throw new Error(
        "检测到独立 nikki-workspace.json（引用模式），但服务端尚未配置客户端 project.json。请先保存客户端配置，或在 v1.3.4 桌面端导出单文件「Nikki 完整工程」(mihomo-forge-nikki.json)。"
      );
    }
  } else {
    throw new Error("无法识别该 Nikki 工程 JSON 格式");
  }

  // 服务端 Nikki 专用工程始终强制启用 nikki.enabled = true
  const mergedInput = Object.assign({}, baseInput, {
    nikki: Object.assign({}, raw.nikki, { enabled: true })
  });

  // 先对原始输入执行主用户 providers 对账，保留原始字段供 validateProject(rawForValidation) 校验
  const rawForValidation = reconcileOwnerProviders(mergedInput);
  const normalized = reconcileOwnerProviders(normalizeProject(rawForValidation));
  return { kind, project: normalized, rawForValidation };
}

/**
 * 生成供控制台概览与状态 API 展示的轻量 Nikki 工程摘要（不含敏感 URL/密码）。
 */
export function summarizeNikkiProject(project) {
  if (!isPlainObject(project) || !isPlainObject(project.nikki)) return null;
  const nikki = project.nikki;
  const members = Array.isArray(nikki.members) ? nikki.members : [];
  let deviceCount = 0;
  let enabledMemberCount = 0;
  const memberSummaries = members.map((m) => {
    const devices = Array.isArray(m.devices) ? m.devices : [];
    const enabled = m.enabled !== false;
    if (enabled) enabledMemberCount += 1;
    deviceCount += devices.length;
    const hasImported = isPlainObject(m.importedProject);
    const importedProviderCount = hasImported && Array.isArray(m.importedProject.providers)
      ? m.importedProject.providers.length
      : 0;
    return {
      id: String(m.id || ""),
      name: String(m.name || m.id || ""),
      role: String(m.role || "member"),
      enabled,
      deviceCount: devices.length,
      deviceIps: devices.map((d) => String(d && d.ip ? d.ip : "")).filter(Boolean),
      providerCount: hasImported ? importedProviderCount : (Array.isArray(m.providers) ? m.providers.length : 0),
      hasImportedProject: hasImported,
      importMode: hasImported ? (m.importMode || "full") : "",
      groupPreset: String(m.groupPreset || "simple"),
      rulePreset: String(m.rulePreset || "cn-direct")
    };
  });

  return {
    enabled: nikki.enabled === true,
    profileMode: String(nikki.profileMode || "standalone"),
    proxyMode: String(nikki.proxyMode || "tproxy"),
    dnsListenPort: Number(nikki.dnsListenPort || 1053),
    ipv6: nikki.ipv6 === true,
    lowMemory: nikki.lowMemory !== false,
    fallbackAction: String(nikki.fallbackAction || "DIRECT"),
    profileFileName: String(nikki.profileFileName || "forge-nikki.yaml"),
    rootProviderCount: Array.isArray(project.providers) ? project.providers.length : 0,
    customNodeCount: Array.isArray(project.customNodes) ? project.customNodes.length : 0,
    memberCount: members.length,
    enabledMemberCount,
    deviceCount,
    members: memberSummaries
  };
}
