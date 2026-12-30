#!/usr/bin/env node
// Mihomo Forge CLI（Node ESM，仅使用 node: 内置模块）。
// 架构与 CLI 用法见 docs/ARCHITECTURE.md：
//   node src/cli.mjs gen <project.json> [-o outDir] [--full [--base verge|mihomo] [--tun]]
//   node src/cli.mjs gen --sample [-o outDir] [--full ...]
//   node src/cli.mjs check <project.json>

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  VERSION, DEFAULT_NIKKI_PROFILE_FILE,
  normalizeProject, validateProject, buildArtifacts, buildFullConfig, buildOverrideScript,
  buildNikkiConfig, buildNikkiMixin, buildNikkiDeployScript
} from "./engine.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const SAMPLE_FILE = path.join(ROOT, "examples", "project.sample.json");
const DEFAULT_OUT_DIR = "out";
const MERGE_NAME = "forge-merge.yaml";
const SCRIPT_NAME = "forge-script.js";
const CONFIG_NAME = "forge-config.yaml";
const OVERRIDE_NAME = "forge-override.js";
const NIKKI_MIXIN_NAME = "nikki-mixin.yaml";
const NIKKI_DEPLOY_NAME = "nikki-deploy.sh";

const USAGE = `Mihomo Forge v${VERSION} - CLI (zero-dependency)

用法:
  node src/cli.mjs gen <project.json> [-o outDir] [--full [--base verge|mihomo] [--tun]] [--override] [--nikki [--carrier-file <yaml>]]
  node src/cli.mjs gen --sample [-o outDir] [--full ...] [--override] [--nikki]
     写入 forge-merge.yaml / forge-script.js；加 --full 额外写 forge-config.yaml；
     设了 carrierProvider 或加 --override 时写 forge-override.js；
     启用 nikki 或加 --nikki 时写 forge-nikki.yaml（或 nikki-mixin.yaml）与 nikki-deploy.sh
  node src/cli.mjs check <project.json>             只校验，不写文件
  node src/cli.mjs check --sample                   校验示例工程

选项:
  -o, --out <dir>          输出目录（缺省 ./out）
  --full                   额外生成单文件完整配置 forge-config.yaml
  --base <name>            --full 的基础段：verge（缺省，交给 Verge）/ mihomo（完整）
  --tun                    --full + base=mihomo 时输出 TUN 配置
  --override               额外生成主订阅覆写脚本 forge-override.js（设了 carrierProvider 时默认写入）
  --nikki                  额外生成 Nikki 路由器多人配置（forge-nikki.yaml / nikki-mixin.yaml）与 nikki-deploy.sh
  --carrier-file <path>    standalone 模式下读取本地主载体 YAML 进行合体渲染（自动改写回环 DNS 端口）
  -h, --help               显示帮助
`;

function stdout(line) {
  process.stdout.write(String(line) + "\n");
}

function stderr(line) {
  process.stderr.write(String(line) + "\n");
}

function die(lines) {
  for (const line of Array.isArray(lines) ? lines : [lines]) stderr(line);
  process.exit(1);
}

function parseArgs(argv) {
  const args = {
    command: null,
    project: null,
    outDir: DEFAULT_OUT_DIR,
    sample: false,
    help: false,
    full: false,
    base: null,
    tun: false,
    override: false,
    nikki: false,
    carrierFile: null
  };
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      args.help = true;
    } else if (arg === "--sample") {
      args.sample = true;
    } else if (arg === "--full") {
      args.full = true;
    } else if (arg === "--override") {
      args.override = true;
    } else if (arg === "--nikki") {
      args.nikki = true;
    } else if (arg === "--carrier-file") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("-")) die(`缺少 --carrier-file 后面的 YAML 文件路径。\n\n${USAGE}`);
      args.carrierFile = value;
      i += 1;
    } else if (arg.startsWith("--carrier-file=") && arg.length > "--carrier-file=".length) {
      args.carrierFile = arg.slice("--carrier-file=".length);
    } else if (arg === "--base") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("-")) die(`缺少 --base 后面的预设（verge / mihomo）。\n\n${USAGE}`);
      args.base = value;
      i += 1;
    } else if (arg.startsWith("--base=") && arg.length > "--base=".length) {
      args.base = arg.slice("--base=".length);
    } else if (arg === "--tun") {
      args.tun = true;
    } else if (arg === "-o" || arg === "--out") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("-")) die(`缺少 -o/--out 后面的输出目录。\n\n${USAGE}`);
      args.outDir = value;
      i += 1;
    } else if (arg.startsWith("--out=") && arg.length > "--out=".length) {
      args.outDir = arg.slice("--out=".length);
    } else if (arg === "--") {
      for (let j = i + 1; j < argv.length; j += 1) positional.push(argv[j]);
      break;
    } else if (arg.startsWith("-") && arg.length > 1) {
      die(`未知参数: ${arg}\n\n${USAGE}`);
    } else {
      positional.push(arg);
    }
  }
  if (positional.length > 2) die(`多余的参数: ${positional.slice(2).join(" ")}\n\n${USAGE}`);
  args.command = positional[0] || null;
  args.project = positional[1] || null;
  return args;
}

function readProjectFile(file) {
  const abs = path.resolve(process.cwd(), file);
  let text;
  try {
    text = fs.readFileSync(abs, "utf8");
  } catch (error) {
    die([`无法读取工程文件: ${abs}`, String(error && error.message ? error.message : error)]);
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    die([`JSON 解析失败: ${abs}`, String(error && error.message ? error.message : error)]);
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    die(`工程文件必须是 JSON 对象: ${abs}`);
  }
  return { raw, file: abs };
}

function loadProject(args) {
  const source = args.sample ? SAMPLE_FILE : args.project;
  if (!source) {
    die([args.command === "gen" ? "缺少工程文件：gen <project.json> 或 gen --sample" : "缺少工程文件：check <project.json> 或 check --sample", "", USAGE.trimEnd()]);
  }
  const { raw, file } = readProjectFile(source);
  const project = normalizeProject(raw);
  const forceNikkiValidate = args.command === "gen" && (args.nikki || Boolean(args.carrierFile)) && !(project.nikki && project.nikki.enabled);
  const validationInput = forceNikkiValidate
    ? Object.assign({}, raw, {
        nikki: Object.assign(
          {},
          raw && raw.nikki && typeof raw.nikki === "object" && !Array.isArray(raw.nikki) ? raw.nikki : {},
          { enabled: true }
        )
      })
    : raw;
  const report = validateProject(validationInput) || {};
  const errors = Array.isArray(report.errors) ? report.errors : [];
  const warnings = Array.isArray(report.warnings) ? report.warnings : [];
  return { project, file, errors, warnings };
}

function displayPath(target) {
  const relative = path.relative(process.cwd(), target);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) return target;
  return relative;
}

function printDiagnostics(errors, warnings) {
  for (const warning of warnings) stdout(`[forge] warning: ${warning}`);
  for (const error of errors) stderr(`[forge] error: ${error}`);
}

// 规则条数从产物自身数出来（每条 `  - "..."`），不依赖 meta.rules 的具体口径。
function countRulesInMerge(merge) {
  const index = merge.lastIndexOf("\nrules:");
  if (index < 0) return 0;
  const tail = merge.slice(index);
  return tail.split("\n").filter((line) => /^ {2}- "/.test(line)).length;
}

function countCustomNodes(project) {
  return Array.isArray(project.customNodes) ? project.customNodes.length : 0;
}

function countProviders(project) {
  return Array.isArray(project.providers) ? project.providers.length : 0;
}

function countRegions(project) {
  return Array.isArray(project.regions) ? project.regions.length : 0;
}

function readCarrierFile(file) {
  const abs = path.resolve(process.cwd(), file);
  try {
    return { text: fs.readFileSync(abs, "utf8"), file: abs };
  } catch (error) {
    die([`无法读取主载体 YAML 文件: ${abs}`, String(error && error.message ? error.message : error)]);
  }
}

function writeTextFileSafe(targetPath, content) {
  try {
    fs.writeFileSync(targetPath, content, "utf8");
  } catch (error) {
    die([`无法写入输出文件: ${targetPath}`, String(error && error.message ? error.message : error)]);
  }
}

function safeNikkiProfileFileName(raw) {
  const base = path.basename(String(raw || DEFAULT_NIKKI_PROFILE_FILE).trim());
  if (!base || base === "." || base === "..") return DEFAULT_NIKKI_PROFILE_FILE;
  return base;
}

function cmdGen(args) {
  const { project, file, errors, warnings } = loadProject(args);
  printDiagnostics(errors, warnings);
  if (errors.length > 0) {
    stderr(`[forge] 校验失败：${errors.length} 个 error，未写入任何文件。`);
    process.exit(1);
  }

  let carrierYaml = "";
  let carrierFilePath = null;
  if (args.carrierFile) {
    const loaded = readCarrierFile(args.carrierFile);
    carrierYaml = loaded.text;
    carrierFilePath = loaded.file;
  }

  let artifacts;
  try {
    artifacts = buildArtifacts(project, carrierYaml ? { carrierYaml } : undefined);
  } catch (error) {
    die([`生成配置失败:`, String(error && error.message ? error.message : error)]);
  }
  const outDir = path.resolve(process.cwd(), args.outDir || DEFAULT_OUT_DIR);
  try {
    fs.mkdirSync(outDir, { recursive: true });
  } catch (error) {
    die([`无法创建输出目录: ${outDir}`, String(error && error.message ? error.message : error)]);
  }
  const mergePath = path.join(outDir, MERGE_NAME);
  const scriptPath = path.join(outDir, SCRIPT_NAME);
  writeTextFileSafe(mergePath, artifacts.merge);
  writeTextFileSafe(scriptPath, artifacts.script);

  let config = "";
  let configPath = null;
  if (args.full) {
    const fullOptions = {};
    if (args.base) fullOptions.base = args.base;
    if (args.tun) fullOptions.tun = true;
    try {
      config = buildFullConfig(project, fullOptions);
    } catch (error) {
      die([`生成完整配置失败:`, String(error && error.message ? error.message : error)]);
    }
    configPath = path.join(outDir, CONFIG_NAME);
    writeTextFileSafe(configPath, config);
  }

  const writeOverride = args.override || Boolean(project.carrierProvider);
  let override = "";
  let overridePath = null;
  if (writeOverride) {
    try {
      override = artifacts.override || buildOverrideScript(project);
    } catch (error) {
      die([`生成覆写脚本失败:`, String(error && error.message ? error.message : error)]);
    }
    overridePath = path.join(outDir, OVERRIDE_NAME);
    writeTextFileSafe(overridePath, override);
  }

  const writeNikki = args.nikki || Boolean(args.carrierFile) || Boolean(project.nikki && project.nikki.enabled);
  let nikkiText = "";
  let nikkiPath = null;
  let nikkiDeployText = "";
  let nikkiDeployPath = null;
  if (writeNikki) {
    const profileMode = project.nikki && project.nikki.profileMode === "mixin" ? "mixin" : "standalone";
    if (profileMode === "mixin" && carrierYaml) {
      stdout("[forge] warning: --carrier-file 仅用于 standalone 合体模式，当前 profileMode=mixin 已忽略");
    }
    const nikkiFileName = profileMode === "mixin"
      ? NIKKI_MIXIN_NAME
      : safeNikkiProfileFileName(project.nikki && project.nikki.profileFileName);
    try {
      nikkiText = artifacts.nikki || (profileMode === "mixin"
        ? buildNikkiMixin(project)
        : buildNikkiConfig(project, carrierYaml ? { carrierYaml } : {}));
      nikkiDeployText = artifacts.nikkiDeploy || buildNikkiDeployScript(project);
    } catch (error) {
      die([`生成 Nikki 配置失败:`, String(error && error.message ? error.message : error)]);
    }
    nikkiPath = path.join(outDir, nikkiFileName);
    nikkiDeployPath = path.join(outDir, NIKKI_DEPLOY_NAME);
    writeTextFileSafe(nikkiPath, nikkiText);
    writeTextFileSafe(nikkiDeployPath, nikkiDeployText);
  }

  const meta = artifacts.meta || {};
  const groups = Array.isArray(meta.groups) ? meta.groups : [];
  const rules = args.full
    ? countRulesInMerge(config)
    : (countRulesInMerge(artifacts.merge) || (Number.isInteger(meta.rules) ? meta.rules : 0));
  const mergeBytes = Buffer.byteLength(artifacts.merge, "utf8");
  const scriptBytes = Buffer.byteLength(artifacts.script, "utf8");
  const providers = countProviders(project);
  const customNodes = countCustomNodes(project);

  stdout(`[forge] Mihomo Forge v${VERSION}`);
  stdout(`[forge] project: ${displayPath(file)}`);
  stdout(`[forge] providers: ${providers}${customNodes > 0 ? ` + p_custom (${customNodes} node${customNodes > 1 ? "s" : ""})` : ""}`);
  if (project.carrierProvider) stdout(`[forge] carrier: ${project.carrierProvider}`);
  if (carrierFilePath) stdout(`[forge] carrier-file: ${displayPath(carrierFilePath)}`);
  stdout(`[forge] regions: ${countRegions(project)}`);
  stdout(`[forge] groups: ${groups.length}`);
  stdout(`[forge] rules: ${rules}`);
  stdout(`[forge] merge: ${mergeBytes} bytes -> ${displayPath(mergePath)}`);
  stdout(`[forge] script: ${scriptBytes} bytes -> ${displayPath(scriptPath)}`);
  if (args.full && configPath) {
    stdout(`[forge] config: ${Buffer.byteLength(config, "utf8")} bytes -> ${displayPath(configPath)}`);
  }
  if (writeOverride && overridePath) {
    stdout(`[forge] override: ${Buffer.byteLength(override, "utf8")} bytes -> ${displayPath(overridePath)}`);
  }
  if (writeNikki && nikkiPath && nikkiDeployPath) {
    stdout(`[forge] nikki: ${Buffer.byteLength(nikkiText, "utf8")} bytes -> ${displayPath(nikkiPath)}`);
    stdout(`[forge] nikki-deploy: ${Buffer.byteLength(nikkiDeployText, "utf8")} bytes -> ${displayPath(nikkiDeployPath)}`);
  }
  stdout(`[forge] done.`);
}

function cmdCheck(args) {
  const { project, file, errors, warnings } = loadProject(args);
  const items = project.rules && Array.isArray(project.rules.items) ? project.rules.items : [];
  const nonDefault = items.filter((item) => item && item.source !== "default").length;
  const ruleSource = project.ruleSource || {};
  const sourceText = ruleSource.base === "custom" ? "custom(" + (ruleSource.custom || "") + ")" : (ruleSource.base || "fastly");
  const customRuleProviders = Array.isArray(project.customRuleProviders) ? project.customRuleProviders.length : 0;
  let nikkiSummary = "";
  if (project.nikki && project.nikki.enabled) {
    const enabledMembers = (project.nikki.members || []).filter((m) => m && m.enabled);
    const enabledDevices = enabledMembers.reduce((sum, m) => sum + (Array.isArray(m.devices) ? m.devices.length : 0), 0);
    nikkiSummary = `, nikki: ${project.nikki.profileMode}/${project.nikki.proxyMode} (${enabledMembers.length} members, ${enabledDevices} devices)`;
  }
  stdout(`[forge] Mihomo Forge v${VERSION} - check`);
  stdout(`[forge] project: ${displayPath(file)}`);
  stdout(
    `[forge] providers: ${countProviders(project)}, customNodes: ${countCustomNodes(project)}, regions: ${countRegions(project)}, ` +
      `rules: ${items.length} (default ${items.length - nonDefault} / custom+imported ${nonDefault}), ` +
      `customRuleProviders: ${customRuleProviders}, ruleSource: ${sourceText}` +
      (project.carrierProvider ? `, carrier: ${project.carrierProvider}` : "") +
      nikkiSummary
  );
  printDiagnostics(errors, warnings);
  stdout(`[forge] ${errors.length} error(s), ${warnings.length} warning(s)`);
  if (errors.length > 0) {
    stderr("[forge] check failed.");
    process.exit(1);
  }
  stdout("[forge] check passed.");
}

function main(argv) {
  const args = parseArgs(argv);
  if (args.help) {
    stdout(USAGE);
    return;
  }
  if (!args.command) die([USAGE.trimEnd(), "", "[forge] 缺少子命令。"].join("\n"));
  if (args.command !== "gen" && (args.full || args.base !== null || args.tun || args.override || args.nikki || args.carrierFile !== null)) {
    die(["--full / --base / --tun / --override / --nikki / --carrier-file 只用于 gen 子命令。", "", USAGE.trimEnd()].join("\n"));
  }
  if (!args.full && (args.base !== null || args.tun)) {
    die(["--base / --tun 只能与 --full 一起使用。", "", USAGE.trimEnd()].join("\n"));
  }
  if (args.base !== null && args.base !== "verge" && args.base !== "mihomo") {
    die([`--base 只能是 verge 或 mihomo：${args.base}`, "", USAGE.trimEnd()].join("\n"));
  }
  if (args.command === "gen") return cmdGen(args);
  if (args.command === "check") return cmdCheck(args);
  die([`未知子命令: ${args.command}`, "", USAGE.trimEnd()].join("\n"));
}

main(process.argv.slice(2));
