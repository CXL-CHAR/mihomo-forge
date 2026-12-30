'use strict';

import * as fs from 'fs';
import {
	BACKUP_DIR,
	MAX_BACKUPS,
	MIN_OVERLAY_KB,
	TMP_DIR,
	atomic_write,
	check_overlay_space_kb,
	is_ipv4,
	is_ipv4_or_cidr,
	is_mac,
	is_safe_backup_id,
	is_safe_http_url,
	is_safe_profile_name,
	is_safe_provider_id,
	iso_timestamp_now,
	mkdir_p,
	rm_rf,
	run_argv_capture,
	sh_quote,
	unique_suffix,
	with_apply_lock
} from './common.uc';
import { collect_health, list_backups, prune_backups } from './system.uc';

const NIKKI_DIR = '/etc/nikki';
const NIKKI_PROFILES_DIR = '/etc/nikki/profiles';
const NIKKI_SUBS_DIR = '/etc/nikki/subscriptions';
const NIKKI_RUN_DIR = '/etc/nikki/run';
const NIKKI_MIXIN_PATH = '/etc/nikki/mixin.yaml';
const NIKKI_HOOK_PATH = '/etc/nikki/scripts/forge-mixin-hook.sh';
const NIKKI_INIT_PATH = '/etc/init.d/nikki';
const MIHOMO_BIN = '/usr/libexec/mihomo';

const DEFAULT_FALLBACK_DNS = ['https://223.5.5.5/dns-query', 'https://doh.pub/dns-query'];
const DEFAULT_BOOTSTRAP_DNS = ['223.5.5.5', '119.29.29.29'];
const DEFAULT_STEAM_CN_CDN_FAKE_IP_FILTER = [
	'+.dl.eccdnx.com',
	'+.clngaa.com',
	'+.cyngaa.com',
	'+.nsclouds.cn',
	'+.pphimalayanrt.com',
	'+.dl.bscstorage.net',
	'+.st.dl.pinyuncloud.com',
	'+.ksyna.com',
	'+.queniujq.cn',
	'+.8686c.com',
	'+.tnkjmec.com',
	'+.steamchina.com'
];

export function resolve_active_profile_path(profile_val, stat_fn) {
	let exists = stat_fn || fs.stat;
	let val = trim(sprintf('%s', profile_val ?? ''));
	if (substr(val, 0, 5) == 'file:') {
		let fname = trim(substr(val, 5));
		if (is_safe_profile_name(fname)) {
			return {
				source: 'file',
				fileName: fname,
				path: NIKKI_PROFILES_DIR + '/' + fname
			};
		}
	} else if (substr(val, 0, 13) == 'subscription:') {
		let sub_id = trim(substr(val, 13));
		if (length(sub_id) > 0 && length(sub_id) <= 96 && index(sub_id, '..') < 0 && match(sub_id, /^[A-Za-z0-9._-]+$/)) {
			if (match(sub_id, /\.ya?ml$/i) != null) {
				return { source: 'subscription', fileName: sub_id, path: NIKKI_SUBS_DIR + '/' + sub_id };
			}
			let p1 = NIKKI_SUBS_DIR + '/' + sub_id + '.yaml';
			if (exists(p1)) {
				return { source: 'subscription', fileName: sub_id + '.yaml', path: p1 };
			}
			let p2 = NIKKI_SUBS_DIR + '/' + sub_id + '.yml';
			if (exists(p2)) {
				return { source: 'subscription', fileName: sub_id + '.yml', path: p2 };
			}
			let p3 = NIKKI_SUBS_DIR + '/' + sub_id;
			if (exists(p3)) {
				return { source: 'subscription', fileName: sub_id + '.yaml', path: p3 };
			}
			return { source: 'subscription', fileName: sub_id + '.yaml', path: p1 };
		}
	}
	return { source: 'none', fileName: '', path: '' };
}

export function pull_nikki_state() {
	let uci_state = {};
	let dhcp_hosts = [];
	let profile_val = '';

	try {
		let uci = require('uci');
		let c = uci.cursor();
		profile_val = c.get('nikki', 'config', 'profile') || '';
		let wl_ips = [];
		let wl_macs = [];
		c.foreach('nikki', 'lan_access_control', (s) => {
			if (s.enabled == '0') return;
			let ips = type(s.ip) == 'array' ? s.ip : (s.ip ? [s.ip] : []);
			for (let ip in ips) {
				let clean = trim(ip);
				if (clean) push(wl_ips, clean);
			}
			let macs = type(s.mac) == 'array' ? s.mac : (s.mac ? [s.mac] : []);
			for (let m in macs) {
				let clean = lc(trim(m));
				if (clean) push(wl_macs, clean);
			}
		});
		uci_state = {
			enabled: c.get('nikki', 'config', 'enabled') == '1',
			profile: profile_val,
			tcpMode: c.get('nikki', 'proxy', 'tcp_mode') || 'tproxy',
			udpMode: c.get('nikki', 'proxy', 'udp_mode') || 'tproxy',
			ipv4Proxy: c.get('nikki', 'proxy', 'ipv4_proxy') != '0',
			ipv6Proxy: c.get('nikki', 'proxy', 'ipv6_proxy') == '1',
			ipv4DnsHijack: c.get('nikki', 'proxy', 'ipv4_dns_hijack') != '0',
			ipv6DnsHijack: c.get('nikki', 'proxy', 'ipv6_dns_hijack') == '1',
			routerProxy: c.get('nikki', 'proxy', 'router_proxy') == '1',
			dnsListen: c.get('nikki', 'mixin', 'dns_listen') || '',
			mixinFileContent: c.get('nikki', 'mixin', 'mixin_file_content') == '1',
			geodataLoader: c.get('nikki', 'mixin', 'geodata_loader') || '',
			flowOffloading: c.get_first('firewall', 'defaults', 'flow_offloading') == '1',
			flowOffloadingHw: c.get_first('firewall', 'defaults', 'flow_offloading_hw') == '1',
			lanWhitelistIps: wl_ips,
			lanWhitelistMacs: wl_macs
		};
		c.foreach('dhcp', 'host', (s) => {
			let ip = trim(s.ip || '');
			let mac_raw = type(s.mac) == 'array' ? (s.mac[0] || '') : (s.mac || '');
			let mac = lc(trim(mac_raw));
			let name = trim(s.name || '');
			if (ip || mac) push(dhcp_hosts, { name, ip, mac });
		});
	} catch (e) {
		return { ok: false, error: '读取 UCI 配置失败: ' + sprintf('%s', e) };
	}

	let prof = resolve_active_profile_path(profile_val);
	let profile_yaml = '';
	if (prof.path && fs.stat(prof.path)) {
		profile_yaml = fs.readfile(prof.path) || '';
	}
	let mixin_yaml = fs.stat(NIKKI_MIXIN_PATH) ? (fs.readfile(NIKKI_MIXIN_PATH) || '') : '';

	return {
		ok: true,
		data: {
			profileFileName: prof.fileName,
			profileSource: prof.source,
			profileYaml: profile_yaml,
			mixinYaml: mixin_yaml,
			uciState: uci_state,
			dhcpHosts: dhcp_hosts
		}
	};
}

function parse_userinfo_header(hdr_text) {
	if (!hdr_text) return null;
	for (let line in split(hdr_text, '\n')) {
		let m = match(line, /^subscription-userinfo:[[:space:]]*(.+)$/i);
		if (!m) continue;
		let obj = {};
		let any = false;
		for (let kv in split(trim(m[1]), ';')) {
			let pm = match(trim(kv), /^(upload|download|total|expire)[[:space:]]*=[[:space:]]*([0-9]+)$/i);
			if (pm) {
				obj[lc(pm[1])] = +pm[2];
				any = true;
			}
		}
		if (any) return obj;
	}
	return null;
}

export function find_local_nikki_cache(provider_id, run_dir_override) {
	let run_dir = run_dir_override || NIKKI_RUN_DIR;
	let exact_candidates = [];
	let fuzzy_candidates = [];
	let pid_l = lc(provider_id);
	let dirs = [run_dir + '/providers', run_dir + '/providers/proxy'];
	let total_files = 0;

	for (let dir in dirs) {
		let files = fs.lsdir(dir) || [];
		for (let name in files) {
			let full = dir + '/' + name;
			let st = fs.stat(full);
			if (!st || st.type != 'file') continue;
			total_files++;
			let lower = lc(name);
			if (lower == pid_l || lower == pid_l + '.yaml' || lower == pid_l + '.yml') {
				push(exact_candidates, full);
			} else if (index(lower, pid_l) >= 0) {
				push(fuzzy_candidates, full);
			}
		}
	}

	let candidates = [];
	for (let p in exact_candidates) push(candidates, p);
	for (let p in fuzzy_candidates) push(candidates, p);

	// Also check active subscription file if provider matches subscription
	if (!run_dir_override) {
		try {
			let uci = require('uci');
			let c = uci.cursor();
			let prof = resolve_active_profile_path(c.get('nikki', 'config', 'profile') || '');
			if (prof.source == 'subscription' && prof.path && fs.stat(prof.path)) {
				// Only use active subscription file if no dedicated proxy provider matched and provider looks like carrier
				if (length(candidates) == 0 && (index(pid_l, '01_') == 0 || total_files == 0)) {
					push(candidates, prof.path);
				}
			}
		} catch (e) {
			/* ignore */
		}
	}

	for (let path in candidates) {
		let st = fs.stat(path);
		if (st && st.type == 'file' && st.size > 0 && st.size <= 10 * 1024 * 1024) {
			let txt = fs.readfile(path);
			if (txt && length(txt) > 0) return { path, content: txt };
		}
	}
	return null;
}

function resolve_nikki_mixed_port() {
	try {
		let uci = require('uci');
		let c = uci.cursor();
		let p = +(c.get('nikki', 'mixin', 'mixed_port') || 0);
		if (p > 0 && p <= 65535) return p;
	} catch (e) {
		/* ignore */
	}
	let cfg = fs.readfile(NIKKI_RUN_DIR + '/config.yaml') || '';
	let m = match(cfg, /\nmixed-port:[[:space:]]*([0-9]+)/);
	if (m) {
		let p = +m[1];
		if (p > 0 && p <= 65535) return p;
	}
	return 7890;
}

export function fetch_subscription(body) {
	let t0 = clock();
	let pid = trim(body?.providerId || '');
	let url = trim(body?.url || '');
	let ua = replace(trim(body?.ua || 'clash-verge/v2.0.0'), /[\r\n]/g, '');
	let mode = trim(body?.proxyMode || 'local-cache');
	let custom_proxy = trim(body?.proxyUrl || '');

	if (!is_safe_provider_id(pid)) {
		return { ok: false, httpStatus: 400, elapsedMs: 0, error: '无效的订阅 ID' };
	}

	if (mode == 'local-cache') {
		let hit = find_local_nikki_cache(pid);
		let t1 = clock();
		let ms = int(((t1[0] - t0[0]) * 1000) + ((t1[1] - t0[1]) / 1000000));
		if (hit) {
			return {
				ok: true,
				httpStatus: 200,
				elapsedMs: ms,
				content: hit.content,
				userinfo: null
			};
		}
		return {
			ok: false,
			httpStatus: 404,
			elapsedMs: ms,
			error: '本机 Nikki 缓存中未找到该机场文件，请在「拉取代理」切到「经 Nikki 本地代理」或「路由器直连」联网刷新。'
		};
	}

	if (!is_safe_http_url(url)) {
		return { ok: false, httpStatus: 400, elapsedMs: 0, error: '订阅 URL 必须为合法的 http:// 或 https:// 地址' };
	}

	let proxy_arg = '';
	if (mode == 'nikki') {
		proxy_arg = sprintf('http://127.0.0.1:%d', resolve_nikki_mixed_port());
	} else if (mode == 'custom') {
		if (!match(custom_proxy, /^(https?|socks5h?):\/\/[^[:space:]'"]+$/)) {
			return { ok: false, httpStatus: 400, elapsedMs: 0, error: '自定义代理地址格式不合法' };
		}
		proxy_arg = custom_proxy;
	}

	mkdir_p(TMP_DIR, 0700);
	let uid = unique_suffix();
	let hdr_file = TMP_DIR + '/sub-' + uid + '.hdr';
	let body_file = TMP_DIR + '/sub-' + uid + '.body';

	let argv = [
		'/usr/bin/curl', '-sS', '-L', '-g',
		'--max-time', '25',
		'--connect-timeout', '10',
		'--max-filesize', '10485760',
		'-A', ua,
		'-D', hdr_file,
		'-o', body_file,
		'-w', '%{http_code}'
	];
	if (proxy_arg) {
		push(argv, '-x', proxy_arg);
	}
	push(argv, url);

	let r = run_argv_capture(argv);
	let t1 = clock();
	let ms = int(((t1[0] - t0[0]) * 1000) + ((t1[1] - t0[1]) / 1000000));

	let body_st = fs.stat(body_file);
	if (body_st && body_st.size > 10 * 1024 * 1024) {
		fs.unlink(hdr_file);
		fs.unlink(body_file);
		return {
			ok: false,
			httpStatus: 413,
			elapsedMs: ms,
			error: '订阅响应体超过 10 MB 上限，已中止读取以防路由器内存溢出'
		};
	}

	let hdr_txt = fs.readfile(hdr_file) || '';
	let body_txt = fs.readfile(body_file) || '';
	fs.unlink(hdr_file);
	fs.unlink(body_file);

	let code_match = match(trim(r.output || ''), /([0-9]{3})$/);
	let http_status = code_match ? +code_match[1] : 0;

	if (!r.ok || (http_status > 0 && http_status >= 400)) {
		return {
			ok: false,
			httpStatus: http_status,
			elapsedMs: ms,
			error: trim(r.output || '') || sprintf('curl 拉取失败 (exit %d, HTTP %d)', r.code, http_status)
		};
	}

	return {
		ok: true,
		httpStatus: http_status || 200,
		elapsedMs: ms,
		content: body_txt,
		userinfo: parse_userinfo_header(hdr_txt)
	};
}

function is_loopback_dns(s) {
	if (type(s) != 'string') return false;
	return match(s, /(^|\/\/)(127\.|localhost([:\/]|$)|0\.0\.0\.0([:\/]|$)|\[::1\]|::1($|\/))/i) != null;
}

function sanitize_dns_list(arr, defaults, filter_loopback) {
	let out = [];
	let seen = {};
	if (type(arr) == 'array') {
		for (let item in arr) {
			if (type(item) != 'string') continue;
			let s = trim(item);
			if (length(s) == 0 || length(s) > 256) continue;
			if (match(s, /^[^[:space:]'"\\`$]+$/) == null) continue;
			if (filter_loopback && is_loopback_dns(s)) continue;
			if (!seen[s]) {
				seen[s] = true;
				push(out, s);
			}
		}
	}
	return length(out) > 0 ? out : defaults;
}

export function render_mixin_hook_script(fallback_dns, bootstrap_dns) {
	let fb_json = sprintf('%J', sanitize_dns_list(fallback_dns, DEFAULT_FALLBACK_DNS, true));
	let bs_json = sprintf('%J', sanitize_dns_list(bootstrap_dns, DEFAULT_BOOTSTRAP_DNS, true));
	let steam_json = sprintf('%J', DEFAULT_STEAM_CN_CDN_FAKE_IP_FILTER);
	return join('\n', [
		'#!/bin/sh',
		'# Mihomo Forge 动态 hosts / DNS 分流 Hook（路由器原生维护）',
		'set -eu',
		'',
		'CFG="${1:-/etc/nikki/run/config.yaml}"',
		'[ -f "$CFG" ] || exit 0',
		'command -v yq >/dev/null 2>&1 || exit 0',
		'',
		'LISTEN_RAW=$(yq -r \'.dns.listen // ""\' "$CFG" 2>/dev/null || true)',
		'DNS_PORT=$(printf \'%s\\n\' "$LISTEN_RAW" | sed -n \'s/.*:\\([0-9][0-9]*\\)$/\\1/p\' | head -n 1)',
		'[ -n "$DNS_PORT" ] || DNS_PORT="1053"',
		'LOOPBACK="udp://127.0.0.1:${DNS_PORT}"',
		'',
		'HAS_HOSTS=$(yq -r \'((.hosts // {}) | length) > 0\' "$CFG" 2>/dev/null || echo "false")',
		'HAS_LOOP_PSN=$(yq -r \'((.dns."proxy-server-nameserver" // []) | any_c(test("(?i)(127\\\\.|localhost|0\\\\.0\\\\.0\\\\.0|\\\\[::1\\\\])")))\' "$CFG" 2>/dev/null || echo "false")',
		'HAS_LOOP_POL=$(yq -r \'((.dns."proxy-server-nameserver-policy" // {}) | to_entries | map(.value) | flatten | any_c(test("(?i)(127\\\\.|localhost|0\\\\.0\\\\.0\\\\.0|\\\\[::1\\\\])")))\' "$CFG" 2>/dev/null || echo "false")',
		'NEED_STEAM_FILTER=$(yq -r \'((.dns."enhanced-mode" // "fake-ip") == "fake-ip") and (((.dns."fake-ip-filter-mode" // "blacklist") | downcase) != "whitelist") and (((' + steam_json + ' - (.dns."fake-ip-filter" // [])) | length) > 0)\' "$CFG" 2>/dev/null || echo "false")',
		'if [ "$HAS_HOSTS" != "true" ] && [ "$HAS_LOOP_PSN" != "true" ] && [ "$HAS_LOOP_POL" != "true" ] && [ "$NEED_STEAM_FILTER" != "true" ]; then',
		'  exit 0',
		'fi',
		'',
		'LOOPBACK="$LOOPBACK" yq -M -i \'',
		'  .dns."proxy-server-nameserver" = (',
		'    (.dns."proxy-server-nameserver" // [])',
		'    | map(select(test("(?i)(127\\\\.|localhost|0\\\\.0\\\\.0\\\\.0|\\\\[::1\\\\])") | not))',
		'  ) |',
		'  if (.dns."proxy-server-nameserver" | length) == 0 then',
		'    .dns."proxy-server-nameserver" = ' + fb_json,
		'  else . end |',
		'  if ((.dns."default-nameserver" // []) | length) == 0 then',
		'    .dns."default-nameserver" = ' + bs_json,
		'  else . end |',
		'  if ((.dns."proxy-server-nameserver-policy" // {}) | length) > 0 then',
		'    .dns."proxy-server-nameserver-policy" |= with_entries(',
		'      .value = (',
		'        [.value] | flatten',
		'        | map(if test("(?i)^((udp|tcp)://)?(127\\\\.[0-9.]+|localhost|0\\\\.0\\\\.0\\\\.0|\\\\[::1\\\\]):[0-9]+$") then strenv(LOOPBACK) else . end)',
		'        | unique',
		'      )',
		'    )',
		'  else . end |',
		'  if ((.hosts // {}) | length) > 0 then',
		'    .dns."use-hosts" = true |',
		'    .dns."proxy-server-nameserver-policy" = (',
		'      (.dns."proxy-server-nameserver-policy" // {}) as $existing |',
		'      (',
		'        (.hosts // {})',
		'        | to_entries',
		'        | map(select(.key | test("^([0-9]{1,3}\\\\.){3}[0-9]{1,3}$|:") | not))',
		'        | map({"key": .key, "value": [strenv(LOOPBACK)]})',
		'        | from_entries',
		'      ) * $existing',
		'    )',
		'  else . end |',
		'  if ((.dns."enhanced-mode" // "fake-ip") == "fake-ip") and (((.dns."fake-ip-filter-mode" // "blacklist") | downcase) != "whitelist") then',
		'    .dns."fake-ip-filter" = (',
		'      ((.dns."fake-ip-filter" // []) + ' + steam_json + ' + (',
		'        (.hosts // {})',
		'        | to_entries',
		'        | map(.value)',
		'        | flatten',
		'        | map(select(tag == "!!str"))',
		'        | map(sub("(?i)^domain:", ""))',
		'        | map(select(length > 0))',
		'        | map(select(test("^([0-9]{1,3}\\\\.){3}[0-9]{1,3}$|:") | not))',
		'      )) | unique',
		'    )',
		'  else . end',
		'\' "$CFG"',
		''
	]);
}

function link_geodata_readonly(check_dir) {
	let items = ['geoip.metadb', 'geoip.dat', 'geosite.dat', 'country.mmdb', 'GeoIP.dat', 'GeoSite.dat', 'Country.mmdb', 'ASN.mmdb', 'providers', 'ruleset'];
	for (let name in items) {
		let src = NIKKI_RUN_DIR + '/' + name;
		if (fs.stat(src)) {
			fs.symlink(src, check_dir + '/' + name);
		}
	}
}

function verify_yaml_unlocked(yaml_content, profile_mode, fallback_dns, bootstrap_dns) {
	if (!fs.access(MIHOMO_BIN, 'x')) {
		return { ok: false, exitCode: 127, output: '未找到本机内核 ' + MIHOMO_BIN, path: MIHOMO_BIN };
	}
	if (type(yaml_content) != 'string' || length(trim(yaml_content)) == 0) {
		return { ok: false, exitCode: 1, output: 'YAML 配置内容为空', path: MIHOMO_BIN };
	}

	let check_dir = TMP_DIR + '/check-' + unique_suffix();
	if (!mkdir_p(check_dir, 0700)) {
		return { ok: false, exitCode: 1, output: '无法创建预检临时目录 ' + check_dir, path: MIHOMO_BIN };
	}

	link_geodata_readonly(check_dir);
	let candidate_file = check_dir + '/candidate.yaml';
	let test_file = candidate_file;
	let cw = fs.writefile(candidate_file, yaml_content);
	if (cw == null || cw != length(yaml_content)) {
		rm_rf(check_dir);
		return { ok: false, exitCode: 1, output: '写入预检临时配置失败: ' + (fs.error() || candidate_file), path: MIHOMO_BIN };
	}

	if (profile_mode == 'mixin') {
		let base_path = '';
		let raw_profile = '';
		try {
			let uci = require('uci');
			let c = uci.cursor();
			raw_profile = c.get('nikki', 'config', 'profile') || '';
			let prof = resolve_active_profile_path(raw_profile);
			if (prof.path && fs.stat(prof.path)) base_path = prof.path;
		} catch (e) {
			/* ignore */
		}

		if (!base_path) {
			rm_rf(check_dir);
			return {
				ok: false,
				exitCode: 2,
				output: 'Mixin 预检失败：未找到现役主配置（nikki.config.profile=' + raw_profile + '）',
				path: MIHOMO_BIN
			};
		}
		if (!fs.access('/usr/bin/yq', 'x')) {
			rm_rf(check_dir);
			return {
				ok: false,
				exitCode: 3,
				output: 'Mixin 预检失败：路由器未安装 /usr/bin/yq，无法模拟合并 /etc/nikki/mixin.yaml',
				path: MIHOMO_BIN
			};
		}

		let merged_file = check_dir + '/merged.yaml';
		let nikki_merge_expr = '... comments="" | . as $item ireduce ({}; . * $item) | if has("nikki-proxies") then .proxies = .nikki-proxies + (.proxies // []) | del(.nikki-proxies) else . end | if has("nikki-proxy-groups") then .proxy-groups = .nikki-proxy-groups + (.proxy-groups // []) | del(.nikki-proxy-groups) else . end | if has("nikki-rules") then .rules = .nikki-rules + (.rules // []) | del(.nikki-rules) else . end | explode(.)';
		let merge_cmd = sprintf(
			'/usr/bin/yq eval-all %s %s %s > %s',
			sh_quote(nikki_merge_expr),
			sh_quote(base_path),
			sh_quote(candidate_file),
			sh_quote(merged_file)
		);
		let mr = run_argv_capture(['/bin/sh', '-c', merge_cmd]);
		let mst = fs.stat(merged_file);
		if (!mr.ok || !mst || mst.size == 0) {
			let fallback_cmd = sprintf(
				"/usr/bin/yq eval-all 'select(fileIndex == 0) * select(fileIndex == 1) | explode(.)' %s %s > %s",
				sh_quote(base_path),
				sh_quote(candidate_file),
				sh_quote(merged_file)
			);
			mr = run_argv_capture(['/bin/sh', '-c', fallback_cmd]);
			mst = fs.stat(merged_file);
		}
		if (!mr.ok || !mst || mst.size == 0) {
			rm_rf(check_dir);
			return {
				ok: false,
				exitCode: mr.code || 1,
				output: 'Mixin 与现役主订阅 yq 预合并失败:\n' + (mr.output || ''),
				path: MIHOMO_BIN
			};
		}
		// Run dynamic hosts/DNS hook normalization on merged precheck file
		let tmp_hook = check_dir + '/hook.sh';
		let hook_src = render_mixin_hook_script(fallback_dns, bootstrap_dns);
		let hw = fs.writefile(tmp_hook, hook_src);
		if (hw == null || hw != length(hook_src)) {
			rm_rf(check_dir);
			return {
				ok: false,
				exitCode: 1,
				output: '写入预检动态 Hook 脚本失败: ' + (fs.error() || tmp_hook),
				path: MIHOMO_BIN
			};
		}
		fs.chmod(tmp_hook, 0755);
		let hr = run_argv_capture(['/bin/sh', tmp_hook, merged_file]);
		if (!hr.ok) {
			rm_rf(check_dir);
			return {
				ok: false,
				exitCode: hr.code || 1,
				output: 'Mixin 动态 hosts/DNS Hook 预检归一化失败:\n' + (hr.output || ''),
				path: MIHOMO_BIN
			};
		}
		test_file = merged_file;
	}

	// Use GOGC=20 ONLY for this short-lived mihomo -t verification process to curb peak RAM on 512MB routers,
	// and grant SAFE_PATHS so symlinks to /etc/nikki/run/{providers,ruleset} pass Mihomo safe-path checks.
	let vr = run_argv_capture([MIHOMO_BIN, '-d', check_dir, '-t', '-f', test_file], {
		GOGC: '20',
		SAFE_PATHS: NIKKI_RUN_DIR + ':/tmp'
	});
	rm_rf(check_dir);

	return {
		ok: vr.ok,
		exitCode: vr.code,
		output: trim(vr.output || '') || (vr.ok ? 'configuration test is successful' : 'mihomo -t failed'),
		path: MIHOMO_BIN
	};
}

export function run_mihomo_verify(body) {
	let yaml_content = body?.yaml || '';
	let mode = body?.profileMode == 'standalone' ? 'standalone' : 'mixin';
	let fb_dns = type(body?.hookFallbackDns) == 'array' ? body.hookFallbackDns : null;
	let bs_dns = type(body?.bootstrapDns) == 'array' ? body.bootstrapDns : null;
	return with_apply_lock(() => verify_yaml_unlocked(yaml_content, mode, fb_dns, bs_dns));
}

function install_mixin_hook_and_attach(fallback_dns, bootstrap_dns, log_lines) {
	let script = render_mixin_hook_script(fallback_dns, bootstrap_dns);
	if (!mkdir_p(NIKKI_DIR + '/scripts', 0755)) {
		push(log_lines, '[hook] 错误：无法创建目录 ' + NIKKI_DIR + '/scripts');
		return false;
	}
	let tmp_hook = sprintf('%s/scripts/.forge-mixin-hook.%s.tmp', NIKKI_DIR, unique_suffix());
	let hw = fs.writefile(tmp_hook, script);
	if (hw == null || hw != length(script)) {
		fs.unlink(tmp_hook);
		push(log_lines, '[hook] 错误：写入 forge-mixin-hook.sh 临时文件失败');
		return false;
	}
	let syn = run_argv_capture(['/bin/sh', '-n', tmp_hook]);
	if (!syn.ok) {
		fs.unlink(tmp_hook);
		push(log_lines, '[hook] 警告：forge-mixin-hook.sh 语法检查失败，已跳过');
		return false;
	}
	fs.chmod(tmp_hook, 0755);
	if (!fs.rename(tmp_hook, NIKKI_HOOK_PATH)) {
		fs.unlink(tmp_hook);
		push(log_lines, '[hook] 错误：原子替换 ' + NIKKI_HOOK_PATH + ' 失败');
		return false;
	}
	push(log_lines, '[hook] 已原子更新动态 hosts/DNS Hook: ' + NIKKI_HOOK_PATH);

	let init_txt = fs.readfile(NIKKI_INIT_PATH);
	if (!init_txt || index(init_txt, 'mihomo-forge-mixin-hook') >= 0) {
		return true;
	}
	let lines = split(init_txt, '\n');
	let out = [];
	let attached = false;
	for (let line in lines) {
		push(out, line);
		if (!attached && index(line, '$MIXIN_FILE_PATH') >= 0 && index(line, 'yq') >= 0) {
			push(
				out,
				'\t\t\t[ -x /etc/nikki/scripts/forge-mixin-hook.sh ] && /etc/nikki/scripts/forge-mixin-hook.sh "$RUN_PROFILE_PATH" # mihomo-forge-mixin-hook'
			);
			attached = true;
		}
	}
	if (!attached) {
		push(log_lines, '[hook] 提示：未在 /etc/init.d/nikki 匹配到标准 Mixin 合并行，跳过挂接');
		return true;
	}
	let tmp_init = sprintf('/etc/init.d/.nikki.mf-%s.tmp', unique_suffix());
	let next_init = join('\n', out);
	let iw = fs.writefile(tmp_init, next_init);
	if (iw == null || iw != length(next_init)) {
		fs.unlink(tmp_init);
		push(log_lines, '[hook] 错误：写入 /etc/init.d/nikki 临时文件失败');
		return false;
	}
	let isyn = run_argv_capture(['/bin/sh', '-n', tmp_init]);
	if (!isyn.ok) {
		fs.unlink(tmp_init);
		push(log_lines, '[hook] 警告：/etc/init.d/nikki 语法复核失败，已保留原脚本');
		return false;
	}
	fs.chmod(tmp_init, 0755);
	if (!fs.rename(tmp_init, NIKKI_INIT_PATH)) {
		fs.unlink(tmp_init);
		push(log_lines, '[hook] 错误：原子替换 /etc/init.d/nikki 失败');
		return false;
	}
	push(log_lines, '[hook] 已在 /etc/init.d/nikki 挂接动态 hosts/DNS Hook');
	return true;
}

function create_backup_snapshot(target_profile_path) {
	if (!mkdir_p(BACKUP_DIR, 0700)) {
		return { ok: false, error: '无法创建快照目录 ' + BACKUP_DIR };
	}
	let backup_id = iso_timestamp_now();
	let stage_dir = TMP_DIR + '/bk-' + backup_id + '-' + unique_suffix();
	if (!mkdir_p(stage_dir, 0700)) {
		return { ok: false, error: '无法创建快照临时目录 ' + stage_dir };
	}

	let target_existed = (target_profile_path && fs.stat(target_profile_path)) ? true : false;
	let files_to_copy = [
		'/etc/config/nikki',
		'/etc/config/dhcp',
		'/etc/config/firewall',
		NIKKI_MIXIN_PATH,
		NIKKI_INIT_PATH,
		NIKKI_HOOK_PATH
	];
	if (target_existed && target_profile_path != NIKKI_MIXIN_PATH) {
		push(files_to_copy, target_profile_path);
	}

	let copied = [];
	for (let src in files_to_copy) {
		if (!fs.stat(src)) continue;
		let content = fs.readfile(src);
		if (content == null) continue;
		let rel = substr(src, 1); // strip leading /
		let dst = stage_dir + '/' + rel;
		if (!mkdir_p(fs.dirname(dst), 0755)) {
			rm_rf(stage_dir);
			return { ok: false, error: '无法创建快照子目录: ' + fs.dirname(dst) };
		}
		let w = fs.writefile(dst, content);
		if (w == null || w != length(content)) {
			rm_rf(stage_dir);
			return { ok: false, error: '拷贝备份文件失败: ' + src };
		}
		push(copied, src);
	}

	let meta = {
		backupId: backup_id,
		createdAt: backup_id,
		hookExisted: fs.stat(NIKKI_HOOK_PATH) ? true : false,
		targetExisted: target_existed,
		targetProfilePath: target_profile_path || '',
		files: copied
	};
	let meta_str = sprintf('%J\n', meta);
	let mw = fs.writefile(stage_dir + '/meta.json', meta_str);
	if (mw == null || mw != length(meta_str)) {
		rm_rf(stage_dir);
		return { ok: false, error: '写入快照元数据失败' };
	}

	let tmp_tar = sprintf('%s/.%s.tar.gz.tmp', BACKUP_DIR, backup_id);
	let final_tar = sprintf('%s/%s.tar.gz', BACKUP_DIR, backup_id);
	let tr = run_argv_capture(['tar', '-czf', tmp_tar, '-C', stage_dir, '.']);
	rm_rf(stage_dir);

	if (!tr.ok || !fs.stat(tmp_tar)) {
		fs.unlink(tmp_tar);
		return { ok: false, error: '打包压缩快照失败: ' + (tr.output || '') };
	}
	fs.chmod(tmp_tar, 0600);
	if (!fs.rename(tmp_tar, final_tar)) {
		fs.unlink(tmp_tar);
		return { ok: false, error: '原子落盘快照文件失败' };
	}
	prune_backups(MAX_BACKUPS);
	return { ok: true, backupId: backup_id };
}

function validate_declarative_spec(spec) {
	if (type(spec) != 'object') return '缺少 declarativeSpec 声明式规格对象';
	if (spec.profileMode != 'mixin' && spec.profileMode != 'standalone') return '无效的 profileMode';
	if (spec.proxyMode != 'tproxy' && spec.proxyMode != 'redirect-tun') return '无效的 proxyMode';
	let port = +(spec.dnsListenPort || 0);
	if (port < 1 || port > 65535) return '无效的 dnsListenPort (1-65535)';
	if (spec.profileMode == 'standalone' && !is_safe_profile_name(spec.profileFileName)) {
		return '非法的 profileFileName（仅允许字母/数字/._- 且以 .yaml 结尾）';
	}
	if (spec.geoipMmdbUrl && !is_safe_http_url(spec.geoipMmdbUrl)) {
		return '非法的 geoipMmdbUrl';
	}
	if (type(spec.staticDhcpEntries) == 'array') {
		for (let e in spec.staticDhcpEntries) {
			if (!is_ipv4(e?.ip) || !is_mac(e?.mac)) {
				return '静态 DHCP 条目包含无效 IP 或 MAC';
			}
		}
	}
	if (type(spec.memberWhitelists) == 'array') {
		for (let mw in spec.memberWhitelists) {
			if (type(mw?.ips) != 'array') return '成员白名单 ips 必须为数组';
			for (let ip in mw.ips) {
				if (!is_ipv4_or_cidr(ip)) return '白名单包含非法 IPv4/CIDR: ' + sprintf('%s', ip);
			}
		}
	}
	return null;
}

export function sanitize_dhcp_hostname(name, fallback_ip) {
	let raw = type(name) == 'string' ? trim(name) : '';
	let cleaned = replace(raw, /[^A-Za-z0-9._-]/g, '-');
	cleaned = replace(cleaned, /-{2,}/g, '-');
	cleaned = replace(cleaned, /^[-.]+|[-.]+$/g, '');
	if (length(cleaned) == 0 || !match(cleaned, /[A-Za-z0-9]/)) {
		cleaned = 'dev-' + replace(sprintf('%s', fallback_ip ?? 'host'), /[^A-Za-z0-9]/g, '-');
	}
	return substr(cleaned, 0, 63);
}

function early_apply_error(msg) {
	return {
		ok: false,
		error: msg,
		stages: [{ stage: 'backup', status: 'error', message: msg }],
		log: '[error] ' + msg
	};
}

function uci_must(res, action, uci_mod) {
	if (!res) {
		let detail = (uci_mod && type(uci_mod.error) == 'function') ? (uci_mod.error() || 'failed') : 'failed';
		die(sprintf('UCI %s 失败: %s', action, detail));
	}
	return res;
}

export function apply_declarative(body) {
	let profile_mode = body?.profileMode == 'standalone' ? 'standalone' : 'mixin';
	let profile_file = trim(sprintf('%s', body?.profileFileName ?? 'forge-nikki.yaml'));
	let yaml_content = body?.yamlContent || '';
	let spec = body?.declarativeSpec;
	let apply_uci = body?.applyUci !== false;
	let apply_static_dhcp = body?.applyStaticDhcp !== false;
	let disable_flow_offload = body?.disableFlowOffload !== false;
	let restart_nikki = body?.restartNikki !== false;

	if (profile_mode == 'standalone' && !is_safe_profile_name(profile_file)) {
		return early_apply_error('Profile 文件名不合法');
	}
	if (type(yaml_content) != 'string' || length(trim(yaml_content)) == 0) {
		return early_apply_error('YAML 配置内容不能为空');
	}
	if (length(yaml_content) > 4 * 1024 * 1024) {
		return early_apply_error('YAML 配置超过 4 MB 上限');
	}
	let spec_err = validate_declarative_spec(spec);
	if (spec_err) return early_apply_error(spec_err);

	if (apply_uci && !fs.stat('/etc/config/nikki')) {
		return early_apply_error('未找到 /etc/config/nikki，请确认已安装 nikki');
	}

	let sp = check_overlay_space_kb(MIN_OVERLAY_KB);
	if (!sp.ok) return early_apply_error(sp.error || '闪存 Overlay 剩余空间不足');

	let lock_res = with_apply_lock(() => {
		let stages = [];
		let logs = [];
		let target_path = profile_mode == 'mixin'
			? NIKKI_MIXIN_PATH
			: (NIKKI_PROFILES_DIR + '/' + profile_file);

		// Stage 2+3 first: validate with GOGC=20 mihomo -t BEFORE touching SPI-NAND backup flash
		// so failed prechecks neither wear flash nor prune valid pre-change snapshots!
		push(logs, sprintf('[1/5] 目标文件 %s (%d 字节)', target_path, length(yaml_content)));
		let vr = verify_yaml_unlocked(yaml_content, profile_mode, spec.hookFallbackDns, spec.bootstrapDns);
		push(logs, '[2/5] mihomo -t 预检输出:\n' + vr.output);
		if (!vr.ok) {
			push(stages, {
				stage: 'backup',
				status: 'done',
				message: '预检先行：未通过前跳过闪存快照，保护原有备份与闪存寿命'
			});
			push(stages, {
				stage: 'upload',
				status: 'done',
				message: sprintf('已接收目标配置 (%d 字节) -> %s', length(yaml_content), target_path)
			});
			push(stages, {
				stage: 'precheck',
				status: 'error',
				message: 'mihomo -t 预检失败，已中止且未改动线上配置'
			});
			return {
				ok: false,
				abortedAtPrecheck: true,
				error: 'mihomo -t 预检未通过，线上配置完好无损',
				stages,
				log: join('\n', logs),
				backups: list_backups()
			};
		}

		// Stage 1: Snapshot backup only after precheck succeeds
		let bk = create_backup_snapshot(target_path);
		if (!bk.ok) {
			push(stages, { stage: 'backup', status: 'error', message: bk.error });
			return { ok: false, error: bk.error, stages, log: join('\n', logs) + '\n' + bk.error };
		}
		push(stages, { stage: 'backup', status: 'done', message: '已创建压缩快照 ' + bk.backupId });
		push(stages, {
			stage: 'upload',
			status: 'done',
			message: sprintf('已接收目标配置 (%d 字节) -> %s', length(yaml_content), target_path)
		});
		push(stages, { stage: 'precheck', status: 'done', message: 'GOGC=20 低内存 mihomo -t 预检通过' });
		push(logs, '[3/5] 预检通过，已创建压缩快照: ' + bk.backupId + '.tar.gz');

		// Stage 4: Atomic write + Native UCI apply + Hook + Restart
		let wr = atomic_write(target_path, yaml_content, 0644);
		if (!wr.ok) {
			push(stages, { stage: 'apply', status: 'error', message: wr.error });
			return {
				ok: false,
				backupId: bk.backupId,
				error: wr.error,
				stages,
				log: join('\n', logs),
				backups: list_backups()
			};
		}
		push(logs, '[4/5] 已原子写入 ' + target_path);

		try {
			let uci = require('uci');
			let c = uci.cursor();
			if (!c) die('无法打开 uci 游标');

			// 4a. Static DHCP entries (idempotent upsert by MAC or IP)
			if (apply_static_dhcp && type(spec.staticDhcpEntries) == 'array' && length(spec.staticDhcpEntries) > 0) {
				for (let entry in spec.staticDhcpEntries) {
					let found_sec = null;
					c.foreach('dhcp', 'host', (s) => {
						if (found_sec) return;
						let cmac = lc(trim(type(s.mac) == 'array' ? (s.mac[0] || '') : (s.mac || '')));
						let cip = trim(s.ip || '');
						if (cmac == lc(entry.mac) || cip == entry.ip) {
							found_sec = s['.name'];
						}
					});
					let sec = found_sec || uci_must(c.add('dhcp', 'host'), 'add dhcp host', uci);
					let safe_name = sanitize_dhcp_hostname(entry.name, entry.ip);
					uci_must(c.set('dhcp', sec, 'name', safe_name), 'set dhcp.name', uci);
					uci_must(c.set('dhcp', sec, 'mac', lc(entry.mac)), 'set dhcp.mac', uci);
					uci_must(c.set('dhcp', sec, 'ip', entry.ip), 'set dhcp.ip', uci);
				}
				uci_must(c.commit('dhcp'), 'commit dhcp', uci);
				run_argv_capture(['/etc/init.d/dnsmasq', 'reload']);
				push(logs, sprintf('[4/5] 已幂等写入 %d 条静态 DHCP 并重载 dnsmasq', length(spec.staticDhcpEntries)));
			}

			// 4b. Firewall Flow Offload
			if (disable_flow_offload && spec.disableFlowOffload !== false) {
				let def_sec = null;
				c.foreach('firewall', 'defaults', (s) => {
					if (!def_sec) def_sec = s['.name'];
				});
				if (def_sec) {
					uci_must(c.set('firewall', def_sec, 'flow_offloading', '0'), 'set firewall.flow_offloading', uci);
					uci_must(c.set('firewall', def_sec, 'flow_offloading_hw', '0'), 'set firewall.flow_offloading_hw', uci);
					uci_must(c.commit('firewall'), 'commit firewall', uci);
					run_argv_capture(['/etc/init.d/firewall', 'reload']);
					push(logs, '[4/5] 已关闭 firewall 软件/硬件流卸载并重载 firewall');
				}
			}

			// 4c. Nikki UCI, Mixin Hook & strict lan_access_control whitelist
			if (apply_uci) {
				if (profile_mode == 'mixin') {
					let hook_ok = install_mixin_hook_and_attach(spec.hookFallbackDns, spec.bootstrapDns, logs);
					if (!hook_ok) {
						die('安装或挂接 forge-mixin-hook.sh 失败，请查看日志');
					}
				}

				let ipv6_str = spec.ipv6 ? '1' : '0';
				let rproxy_str = spec.routerProxy ? '1' : '0';

				uci_must(c.set('nikki', 'config', 'enabled', '1'), 'set nikki.config.enabled', uci);
				uci_must(c.set('nikki', 'config', 'mixin', '1'), 'set nikki.config.mixin', uci);
				if (profile_mode == 'standalone') {
					uci_must(c.set('nikki', 'config', 'profile', 'file:' + profile_file), 'set nikki.config.profile', uci);
					uci_must(c.set('nikki', 'mixin', 'mixin_file_content', '0'), 'set nikki.mixin.mixin_file_content', uci);
				} else {
					uci_must(c.set('nikki', 'mixin', 'mixin_file_content', '1'), 'set nikki.mixin.mixin_file_content', uci);
				}

				if (spec.proxyMode == 'redirect-tun') {
					uci_must(c.set('nikki', 'proxy', 'tcp_mode', 'redirect'), 'set nikki.proxy.tcp_mode', uci);
					uci_must(c.set('nikki', 'proxy', 'udp_mode', 'tun'), 'set nikki.proxy.udp_mode', uci);
				} else {
					uci_must(c.set('nikki', 'proxy', 'tcp_mode', 'tproxy'), 'set nikki.proxy.tcp_mode', uci);
					uci_must(c.set('nikki', 'proxy', 'udp_mode', 'tproxy'), 'set nikki.proxy.udp_mode', uci);
				}
				uci_must(c.set('nikki', 'proxy', 'enabled', '1'), 'set nikki.proxy.enabled', uci);
				uci_must(c.set('nikki', 'proxy', 'ipv4_proxy', '1'), 'set nikki.proxy.ipv4_proxy', uci);
				uci_must(c.set('nikki', 'proxy', 'ipv6_proxy', ipv6_str), 'set nikki.proxy.ipv6_proxy', uci);
				uci_must(c.set('nikki', 'proxy', 'ipv4_dns_hijack', '1'), 'set nikki.proxy.ipv4_dns_hijack', uci);
				uci_must(c.set('nikki', 'proxy', 'ipv6_dns_hijack', ipv6_str), 'set nikki.proxy.ipv6_dns_hijack', uci);
				uci_must(c.set('nikki', 'proxy', 'router_proxy', rproxy_str), 'set nikki.proxy.router_proxy', uci);

				uci_must(c.set('nikki', 'mixin', 'dns_listen', sprintf('[::]:%d', +(spec.dnsListenPort || 1053))), 'set nikki.mixin.dns_listen', uci);
				if (spec.geoipMmdbUrl) {
					uci_must(c.set('nikki', 'mixin', 'geoip_mmdb_url', spec.geoipMmdbUrl), 'set nikki.mixin.geoip_mmdb_url', uci);
				}
				uci_must(c.set('nikki', 'mixin', 'ipv6', ipv6_str), 'set nikki.mixin.ipv6', uci);
				uci_must(c.set('nikki', 'mixin', 'dns_ipv6', ipv6_str), 'set nikki.mixin.dns_ipv6', uci);
				uci_must(c.set('nikki', 'mixin', 'hosts', '0'), 'set nikki.mixin.hosts', uci);
				uci_must(c.set('nikki', 'mixin', 'dns_nameserver', '0'), 'set nikki.mixin.dns_nameserver', uci);
				uci_must(c.set('nikki', 'mixin', 'proxy_server_nameserver_policy', '0'), 'set nikki.mixin.proxy_server_nameserver_policy', uci);
				uci_must(c.set('nikki', 'mixin', 'dns_proxy_server_nameserver_policy', '0'), 'set nikki.mixin.dns_proxy_server_nameserver_policy', uci);
				uci_must(c.set('nikki', 'mixin', 'dns_nameserver_policy', '0'), 'set nikki.mixin.dns_nameserver_policy', uci);
				uci_must(c.set('nikki', 'mixin', 'fake_ip_filter', '0'), 'set nikki.mixin.fake_ip_filter', uci);
				uci_must(c.set('nikki', 'mixin', 'sniffer_sniff', '0'), 'set nikki.mixin.sniffer_sniff', uci);
				uci_must(c.set('nikki', 'mixin', 'rule', '0'), 'set nikki.mixin.rule', uci);
				uci_must(c.set('nikki', 'mixin', 'rule_provider', '0'), 'set nikki.mixin.rule_provider', uci);

				// Rebuild strict lan_access_control whitelist
				let old_acls = [];
				c.foreach('nikki', 'lan_access_control', (s) => {
					push(old_acls, s['.name']);
				});
				for (let sec in old_acls) {
					uci_must(c.delete('nikki', sec), 'delete nikki.lan_access_control', uci);
				}
				for (let mw in (spec.memberWhitelists || [])) {
					if (length(mw.ips || []) == 0) continue;
					let asec = uci_must(c.add('nikki', 'lan_access_control'), 'add nikki.lan_access_control', uci);
					uci_must(c.set('nikki', asec, 'enabled', '1'), 'set acl.enabled', uci);
					uci_must(c.set('nikki', asec, 'proxy', '1'), 'set acl.proxy', uci);
					uci_must(c.set('nikki', asec, 'dns', '1'), 'set acl.dns', uci);
					uci_must(c.set('nikki', asec, 'ip', mw.ips), 'set acl.ip', uci);
				}
				uci_must(c.commit('nikki'), 'commit nikki', uci);
				push(logs, '[4/5] 已通过原生 uci 模块提交 Nikki 配置与严格白名单');
			}
		} catch (e) {
			let emsg = '写入 UCI 失败: ' + sprintf('%s', e);
			push(stages, { stage: 'apply', status: 'error', message: emsg });
			return {
				ok: false,
				backupId: bk.backupId,
				error: emsg,
				stages,
				log: join('\n', logs),
				backups: list_backups()
			};
		}

		if (restart_nikki) {
			let rr = run_argv_capture([NIKKI_INIT_PATH, 'restart']);
			push(logs, '[4/5] /etc/init.d/nikki restart (exit ' + rr.code + ')');
			if (trim(rr.output || '')) push(logs, trim(rr.output));
			sleep(2000);
		}
		push(stages, { stage: 'apply', status: 'done', message: '配置、UCI 与服务重启已完成' });

		// Stage 5: Live verification
		let health = collect_health();
		let nft_summary = '';
		if (fs.access('/usr/sbin/nft', 'x')) {
			let nr = run_argv_capture(['/usr/sbin/nft', 'list', 'table', 'inet', 'nikki']);
			if (nr.ok) {
				nft_summary = join('\n', slice(split(nr.output || '', '\n'), 0, 50));
			}
		}
		let log_tail = '';
		for (let lp in ['/etc/nikki/run/app.log', '/var/log/nikki/app.log', '/tmp/nikki/app.log', '/tmp/log/nikki/app.log']) {
			if (fs.stat(lp)) {
				let llines = split(fs.readfile(lp) || '', '\n');
				let start = length(llines) > 20 ? length(llines) - 20 : 0;
				log_tail = join('\n', slice(llines, start));
				break;
			}
		}

		let ok_running = !restart_nikki || health.nikkiStatus == 'running';
		push(stages, {
			stage: 'verify',
			status: ok_running ? 'done' : 'error',
			message: ok_running
				? sprintf('Nikki: %s · 可用内存 %s MB · Overlay 余 %s', health.nikkiStatus, health.memAvailMb, health.overlayAvail)
				: 'Nikki 服务未处于 running 状态，可立即点击回滚'
		});
		push(logs, '[5/5] 实机回验完成: nikki=' + health.nikkiStatus);

		return {
			ok: ok_running,
			backupId: bk.backupId,
			error: ok_running ? '' : 'Nikki 启动后未检测到 running 状态，建议查看日志或一键回滚',
			stages,
			log: join('\n', logs),
			verification: {
				nikkiStatus: health.nikkiStatus,
				nftSummary: nft_summary,
				overlayAvail: health.overlayAvail,
				memAvailMb: health.memAvailMb,
				appLogTail: log_tail
			},
			health,
			backups: list_backups()
		};
	});

	if (lock_res && !lock_res.ok && type(lock_res.stages) != 'array') {
		lock_res.stages = [{ stage: 'backup', status: 'error', message: lock_res.error || '执行失败' }];
	}
	return lock_res;
}

export function rollback_snapshot(backup_id) {
	if (!is_safe_backup_id(backup_id)) {
		return { ok: false, error: '无效的快照编号' };
	}
	let tar_path = sprintf('%s/%s.tar.gz', BACKUP_DIR, backup_id);
	if (!fs.stat(tar_path)) {
		return { ok: false, error: '未找到快照文件: ' + backup_id };
	}

	return with_apply_lock(() => {
		let restore_dir = TMP_DIR + '/restore-' + unique_suffix();
		mkdir_p(restore_dir, 0700);
		let xr = run_argv_capture(['tar', '-xzf', tar_path, '-C', restore_dir]);
		if (!xr.ok) {
			rm_rf(restore_dir);
			return { ok: false, error: '解压快照失败: ' + (xr.output || '') };
		}

		let logs = ['[rollback] 开始恢复快照 ' + backup_id];
		let meta = null;
		let meta_raw = fs.readfile(restore_dir + '/meta.json');
		if (meta_raw) {
			try { meta = json(meta_raw); } catch (e) {}
		}

		let restore_list = [
			'/etc/config/nikki',
			'/etc/config/dhcp',
			'/etc/config/firewall',
			NIKKI_MIXIN_PATH,
			NIKKI_INIT_PATH,
			NIKKI_HOOK_PATH
		];
		let norm_target = '';
		if (meta?.targetProfilePath == NIKKI_MIXIN_PATH) {
			norm_target = NIKKI_MIXIN_PATH;
		} else if (meta?.targetProfilePath && index(meta.targetProfilePath, NIKKI_PROFILES_DIR + '/') == 0) {
			let fname = fs.basename(meta.targetProfilePath);
			if (is_safe_profile_name(fname) && meta.targetProfilePath == NIKKI_PROFILES_DIR + '/' + fname) {
				norm_target = NIKKI_PROFILES_DIR + '/' + fname;
				push(restore_list, norm_target);
			}
		}

		for (let dst in restore_list) {
			let src = restore_dir + dst;
			if (!fs.stat(src)) continue;
			let content = fs.readfile(src);
			if (content == null) {
				rm_rf(restore_dir);
				let emsg = '读取快照文件失败: ' + dst;
				push(logs, '[rollback] 错误: ' + emsg);
				return { ok: false, error: emsg, log: join('\n', logs), backups: list_backups() };
			}
			let mode = (dst == NIKKI_INIT_PATH || dst == NIKKI_HOOK_PATH) ? 0755 : 0644;
			let wr = atomic_write(dst, content, mode);
			if (!wr.ok) {
				rm_rf(restore_dir);
				let emsg = '还原 ' + dst + ' 失败: ' + (wr.error || 'write failed');
				push(logs, '[rollback] 错误: ' + emsg);
				return { ok: false, error: emsg, log: join('\n', logs), backups: list_backups() };
			}
			push(logs, '[rollback] 已还原 ' + dst);
		}

		if (meta && meta.targetExisted === false && norm_target && fs.stat(norm_target)) {
			fs.unlink(norm_target);
			push(logs, '[rollback] 已移除首次部署新增的 ' + norm_target);
		}

		if (meta && meta.hookExisted === false && fs.stat(NIKKI_HOOK_PATH)) {
			fs.unlink(NIKKI_HOOK_PATH);
			push(logs, '[rollback] 已移除新安装的 ' + NIKKI_HOOK_PATH);
		}

		rm_rf(restore_dir);

		run_argv_capture(['/etc/init.d/dnsmasq', 'reload']);
		run_argv_capture(['/etc/init.d/firewall', 'reload']);
		let rr = run_argv_capture([NIKKI_INIT_PATH, 'restart']);
		push(logs, '[rollback] nikki restart exit=' + rr.code);
		sleep(2000);

		let health = collect_health();
		return {
			ok: health.nikkiStatus == 'running',
			nikkiStatus: health.nikkiStatus,
			error: health.nikkiStatus == 'running' ? '' : '回滚后 Nikki 状态为 ' + health.nikkiStatus,
			log: join('\n', logs),
			health,
			backups: list_backups()
		};
	});
}
