'use strict';

import * as fs from 'fs';
import {
	BACKUP_DIR,
	DATA_DIR,
	MAX_BACKUPS,
	MIN_OVERLAY_KB,
	TMP_DIR,
	WORKSPACE_GZ,
	WORKSPACE_PLAIN,
	check_overlay_space_kb,
	format_iso_from_epoch,
	mkdir_p,
	overlay_stats,
	run_argv_capture,
	sh_quote,
	unique_suffix
} from './common.uc';

function read_trimmed(path) {
	let s = fs.readfile(path);
	return s ? trim(s) : '';
}

function parse_meminfo() {
	let raw = fs.readfile('/proc/meminfo') || '';
	let total_kb = 0;
	let avail_kb = 0;
	for (let line in split(raw, '\n')) {
		let m = match(line, /^MemTotal:[[:space:]]+([0-9]+)[[:space:]]+kB/);
		if (m) total_kb = +m[1];
		m = match(line, /^MemAvailable:[[:space:]]+([0-9]+)[[:space:]]+kB/);
		if (m) avail_kb = +m[1];
	}
	return {
		memTotalMb: total_kb > 0 ? int((total_kb + 512) / 1024) : 0,
		memAvailMb: avail_kb > 0 ? int((avail_kb + 512) / 1024) : 0
	};
}

function parse_zram() {
	let swaps = fs.readfile('/proc/swaps') || '';
	let total_kb = 0;
	let used_kb = 0;
	let found = false;
	for (let line in split(swaps, '\n')) {
		let m = match(line, /^\/dev\/zram[0-9]+[[:space:]]+[^[:space:]]+[[:space:]]+([0-9]+)[[:space:]]+([0-9]+)/);
		if (m) {
			found = true;
			total_kb += +m[1];
			used_kb += +m[2];
		}
	}
	if (!found) return null;
	let comp_raw = read_trimmed('/sys/block/zram0/comp_algorithm');
	let comp = 'lz4';
	let cm = match(comp_raw, /\[([^\]]+)\]/);
	if (cm) comp = cm[1];
	return {
		zramTotalMb: int((total_kb + 512) / 1024),
		zramUsedMb: int((used_kb + 512) / 1024),
		zramComp: comp
	};
}

function parse_firmware_desc() {
	let rel = fs.readfile('/etc/openwrt_release') || '';
	let m = match(rel, /DISTRIB_DESCRIPTION=['"]([^'"]+)['"]/);
	if (m) return m[1];
	return 'OpenWrt';
}

function parse_kernel_ver() {
	let v = read_trimmed('/proc/version');
	let m = match(v, /^Linux version ([^[:space:]]+)/);
	return m ? m[1] : v;
}

export function is_shadow_root_empty(shadow) {
	if (type(shadow) != 'string' || length(shadow) == 0) return false;
	for (let line in split(shadow, '\n')) {
		if (substr(line, 0, 5) == 'root:') {
			let parts = split(line, ':');
			// Only an empty hash field ("root::...") permits passwordless login; "!" and "*" indicate locked password (e.g. SSH key-only)
			return length(parts) >= 2 && parts[1] == '';
		}
	}
	return false;
}

function check_root_password_empty() {
	return is_shadow_root_empty(fs.readfile('/etc/shadow'));
}

function get_cached_mihomo_version() {
	let cache_file = TMP_DIR + '/mihomo-ver.txt';
	let cached = read_trimmed(cache_file);
	if (length(cached) > 0) return cached;
	if (!fs.access('/usr/libexec/mihomo', 'x')) return '';
	let r = run_argv_capture(['/usr/libexec/mihomo', '-v']);
	let first = trim(split(r.output || '', '\n')[0] || '');
	if (length(first) > 0) {
		mkdir_p(TMP_DIR, 0700);
		fs.writefile(cache_file, first + '\n');
	}
	return first;
}

export function count_yaml_hosts(cfg) {
	if (type(cfg) != 'string' || length(cfg) == 0) return 0;
	let in_hosts = false;
	let count = 0;
	for (let line in split(cfg, '\n')) {
		let cleaned = replace(line, /\r$/, '');
		if (!in_hosts) {
			if (match(cleaned, /^hosts:[[:space:]]*(#.*)?$/)) {
				in_hosts = true;
			}
			continue;
		}
		if (match(cleaned, /^[^[:space:]#][^:]*:/)) break;
		// Skip comments and YAML sequence items (e.g. "    - 2400:3200::1" IPv6 entries)
		if (match(cleaned, /^[[:space:]]*(#|-([[:space:]]|$))/)) continue;
		if (match(cleaned, /^[[:space:]]{1,4}[^[:space:]#-][^:]*:/)) count++;
	}
	return count;
}

function count_active_hosts_quick() {
	return count_yaml_hosts(fs.readfile('/etc/nikki/run/config.yaml'));
}

export function collect_health(ubus_conn, uci_cur) {
	let mem = parse_meminfo();
	let zram = parse_zram();
	let ov = overlay_stats();

	let nikki_status = 'stopped';
	try {
		let conn = ubus_conn;
		if (!conn) {
			let ubus = require('ubus');
			conn = ubus.connect();
		}
		if (conn) {
			let svc = conn.call('service', 'list', { name: 'nikki' });
			let insts = svc?.nikki?.instances;
			if (type(insts) == 'object') {
				for (let k, inst in insts) {
					if (inst?.running) {
						nikki_status = 'running';
						break;
					}
				}
			}
		}
	} catch (e) {
		/* ignore */
	}

	let active_profile = '';
	let dns_listen = '';
	let mixed_port = 7890;
	let flow_offloading = false;
	let flow_offloading_hw = false;
	let ppe_status = 'TProxy 兼容安全';

	try {
		let c = uci_cur;
		if (!c) {
			let uci = require('uci');
			c = uci.cursor();
		}
		if (c) {
			active_profile = c.get('nikki', 'config', 'profile') || '';
			dns_listen = c.get('nikki', 'mixin', 'dns_listen') || '';
			let mp = +(c.get('nikki', 'mixin', 'mixed_port') || 0);
			if (mp > 0 && mp <= 65535) mixed_port = mp;
			flow_offloading = c.get_first('firewall', 'defaults', 'flow_offloading') == '1';
			flow_offloading_hw = c.get_first('firewall', 'defaults', 'flow_offloading_hw') == '1';
			let ppe_en = c.get('qca-ppe-qos', 'global', 'enabled') || c.get_first('qca-ppe-qos', 'global', 'enabled');
			if (flow_offloading_hw) {
				ppe_status = '硬件流卸载已开（可能绕过 TProxy）';
			} else if (flow_offloading) {
				ppe_status = '软件流卸载已开（建议关闭）';
			} else if (ppe_en == '1') {
				ppe_status = 'QCA-PPE QoS 已启用 · 流卸载已关闭';
			}
		}
	} catch (e) {
		/* ignore */
	}

	let hook_installed = fs.access('/etc/nikki/scripts/forge-mixin-hook.sh', 'x') ? true : false;
	let init_txt = fs.readfile('/etc/init.d/nikki') || '';
	let hook_attached = index(init_txt, 'mihomo-forge-mixin-hook') >= 0;

	let out = {
		host: read_trimmed('/proc/sys/kernel/hostname') || 'OpenWrt',
		firmware: parse_firmware_desc(),
		kernel: parse_kernel_ver(),
		mihomoVersion: get_cached_mihomo_version(),
		nikkiStatus: nikki_status,
		activeProfile: active_profile,
		overlayAvail: ov ? ov.avail_str : '-',
		overlayAvailKb: ov ? ov.avail_kb : 0,
		overlayUsePct: ov ? ov.use_pct : '-',
		memAvailMb: mem.memAvailMb,
		memTotalMb: mem.memTotalMb,
		flowOffloading: flow_offloading,
		flowOffloadingHw: flow_offloading_hw,
		ppeStatus: ppe_status,
		hookInstalled: hook_installed,
		hookAttached: hook_attached,
		hookHostsCount: count_active_hosts_quick(),
		nikkiDnsListen: dns_listen,
		nikkiMixedPort: mixed_port,
		rootPasswordEmpty: check_root_password_empty()
	};
	if (zram) {
		out.zramTotalMb = zram.zramTotalMb;
		out.zramUsedMb = zram.zramUsedMb;
		out.zramComp = zram.zramComp;
	}
	return out;
}

function decode_nud_state(state) {
	if (state & 0x02) return 'REACHABLE';
	if (state & 0x08) return 'DELAY';
	if (state & 0x10) return 'PROBE';
	if (state & 0x80) return 'PERMANENT';
	if (state & 0x04) return 'STALE';
	if (state & 0x20) return 'FAILED';
	return 'INCOMPLETE';
}

export function collect_devices(uci_cur) {
	let by_ip = {};
	let whitelist_ips = {};
	let whitelist_macs = {};
	let static_by_ip = {};
	let static_by_mac = {};

	// 1. UCI DHCP static leases & Nikki lan_access_control whitelist (zero fork!)
	try {
		let c = uci_cur;
		if (!c) {
			let uci = require('uci');
			c = uci.cursor();
		}
		if (c) {
			c.foreach('dhcp', 'host', (s) => {
				let ip = trim(s.ip || '');
				let mac_raw = type(s.mac) == 'array' ? (s.mac[0] || '') : (s.mac || '');
				let mac = lc(trim(mac_raw));
				let name = trim(s.name || '');
				if (ip) static_by_ip[ip] = { name, ip, mac };
				if (mac) static_by_mac[mac] = { name, ip, mac };
				if (ip) {
					by_ip[ip] = {
						name: name,
						ip: ip,
						mac: mac,
						online: false,
						neighState: 'STATIC',
						isStaticDhcp: true,
						inNikkiWhitelist: false
					};
				}
			});
			c.foreach('nikki', 'lan_access_control', (s) => {
				if (s.enabled == '0') return;
				let ips = type(s.ip) == 'array' ? s.ip : (s.ip ? [s.ip] : []);
				for (let raw in ips) {
					let clean = split(trim(raw), '/')[0];
					if (clean) whitelist_ips[clean] = true;
				}
				let macs = type(s.mac) == 'array' ? s.mac : (s.mac ? [s.mac] : []);
				for (let raw in macs) {
					let clean = lc(trim(raw));
					if (clean) whitelist_macs[clean] = true;
				}
			});
		}
	} catch (e) {
		/* ignore */
	}

	// 2. Active DHCP leases (/tmp/dhcp.leases)
	let leases = fs.readfile('/tmp/dhcp.leases') || '';
	for (let line in split(leases, '\n')) {
		let cols = split(trim(line), /[[:space:]]+/);
		if (length(cols) < 4) continue;
		let mac = lc(cols[1]);
		let ip = cols[2];
		let host = cols[3] == '*' ? '' : cols[3];
		if (!ip) continue;
		if (!by_ip[ip]) {
			by_ip[ip] = {
				name: host,
				ip: ip,
				mac: mac,
				online: false,
				neighState: 'DHCP',
				isStaticDhcp: false,
				inNikkiWhitelist: false
			};
		} else {
			if (!by_ip[ip].name && host) by_ip[ip].name = host;
			if (!by_ip[ip].mac && mac) by_ip[ip].mac = mac;
		}
	}

	// 3. Live Netlink neighbors via rtnl.so (zero fork!), fallback to /proc/net/arp
	let rtnl_ok = false;
	try {
		let rtnl = require('rtnl');
		let neighs = rtnl.request(rtnl.const.RTM_GETNEIGH, rtnl.const.NLM_F_DUMP, {
			family: rtnl.const.AF_INET
		});
		if (type(neighs) == 'array') {
			rtnl_ok = true;
			for (let n in neighs) {
				let ip = n.dst || '';
				let mac = lc(n.lladdr || '');
				if (!ip || !mac) continue;
				let st = +(n.state || 0);
				// Online: REACHABLE(0x02) | DELAY(0x08) | PROBE(0x10) | PERMANENT(0x80) | STALE(0x04)
				let online = (st & (0x02 | 0x04 | 0x08 | 0x10 | 0x80)) != 0;
				let st_name = decode_nud_state(st);
				if (!by_ip[ip]) {
					by_ip[ip] = {
						name: '',
						ip: ip,
						mac: mac,
						online: online,
						neighState: st_name,
						isStaticDhcp: false,
						inNikkiWhitelist: false
					};
				} else {
					by_ip[ip].mac = by_ip[ip].mac || mac;
					by_ip[ip].online = by_ip[ip].online || online;
					by_ip[ip].neighState = st_name;
				}
			}
		}
	} catch (e) {
		/* fallback to /proc/net/arp */
	}

	if (!rtnl_ok) {
		let arp = fs.readfile('/proc/net/arp') || '';
		let first = true;
		for (let line in split(arp, '\n')) {
			if (first) {
				first = false;
				continue;
			}
			let cols = split(trim(line), /[[:space:]]+/);
			if (length(cols) < 4) continue;
			let ip = cols[0];
			let flags = cols[2];
			let mac = lc(cols[3]);
			if (!ip || mac == '00:00:00:00:00:00') continue;
			let online = flags == '0x2' || flags == '0x6';
			if (!by_ip[ip]) {
				by_ip[ip] = {
					name: '',
					ip: ip,
					mac: mac,
					online: online,
					neighState: online ? 'REACHABLE' : 'STALE',
					isStaticDhcp: false,
					inNikkiWhitelist: false
				};
			} else {
				by_ip[ip].mac = by_ip[ip].mac || mac;
				by_ip[ip].online = by_ip[ip].online || online;
				by_ip[ip].neighState = online ? 'REACHABLE' : by_ip[ip].neighState;
			}
		}
	}

	let devices = [];
	for (let ip, d in by_ip) {
		let st_rec = static_by_ip[ip] || (d.mac ? static_by_mac[d.mac] : null);
		if (st_rec) {
			d.isStaticDhcp = true;
			if (!d.name && st_rec.name) d.name = st_rec.name;
		}
		d.inNikkiWhitelist = !!(whitelist_ips[ip] || (d.mac && whitelist_macs[d.mac]));
		if (!d.name) d.name = ip;
		push(devices, d);
	}

	sort(devices, (a, b) => {
		if (a.online != b.online) return a.online ? -1 : 1;
		if (a.inNikkiWhitelist != b.inNikkiWhitelist) return a.inNikkiWhitelist ? -1 : 1;
		return a.ip < b.ip ? -1 : (a.ip > b.ip ? 1 : 0);
	});
	return devices;
}

export function list_backups() {
	let entries = fs.lsdir(BACKUP_DIR);
	if (!entries) return [];
	let list = [];
	for (let name in entries) {
		let m = match(name, /^([0-9]{8}-[0-9]{6}(-[A-Za-z0-9]+)?)\.tar\.gz$/);
		if (!m) continue;
		let full = BACKUP_DIR + '/' + name;
		let st = fs.stat(full);
		if (!st) continue;
		push(list, {
			id: m[1],
			createdAt: format_iso_from_epoch(st.mtime),
			sizeBytes: st.size || 0
		});
	}
	sort(list, (a, b) => (a.id > b.id ? -1 : (a.id < b.id ? 1 : 0)));
	return list;
}

export function prune_backups(max_keep) {
	let limit = max_keep ?? MAX_BACKUPS;
	let list = list_backups();
	for (let i = limit; i < length(list); i++) {
		fs.unlink(BACKUP_DIR + '/' + list[i].id + '.tar.gz');
	}
}

export function read_workspace() {
	if (fs.stat(WORKSPACE_GZ)) {
		let r = run_argv_capture(['gzip', '-dc', WORKSPACE_GZ]);
		if (r.ok && length(r.output) > 0) return r.output;
	}
	if (fs.stat(WORKSPACE_PLAIN)) {
		return fs.readfile(WORKSPACE_PLAIN) || '';
	}
	return '';
}

export function write_workspace(json_str) {
	if (type(json_str) != 'string' || length(json_str) == 0) {
		return { ok: false, error: '工作区内容不能为空' };
	}
	if (length(json_str) > 2 * 1024 * 1024) {
		return { ok: false, error: '工作区 JSON 超过 2 MB 上限，拒绝写入闪存' };
	}
	// Validate JSON structure before touching flash
	try {
		let parsed = json(json_str);
		if (type(parsed) != 'object') {
			return { ok: false, error: '工作区 JSON 顶层必须是对象' };
		}
	} catch (e) {
		return { ok: false, error: '工作区 JSON 格式无效' };
	}

	let sp = check_overlay_space_kb(MIN_OVERLAY_KB);
	if (!sp.ok) return sp;

	if (!mkdir_p(DATA_DIR, 0700)) {
		return { ok: false, error: '无法创建目录 ' + DATA_DIR };
	}

	let uid = unique_suffix();
	let tmp_raw = sprintf('%s/ws-%s.json', TMP_DIR, uid);
	let tmp_gz = sprintf('%s/.ws-%s.gz', DATA_DIR, uid);
	if (!mkdir_p(TMP_DIR, 0700)) {
		return { ok: false, error: '无法创建临时目录 ' + TMP_DIR };
	}
	let raw_written = fs.writefile(tmp_raw, json_str);
	if (raw_written == null || raw_written != length(json_str)) {
		fs.unlink(tmp_raw);
		return { ok: false, error: '写入工作区临时文件失败: ' + (fs.error() || tmp_raw) };
	}
	fs.chmod(tmp_raw, 0600);

	let cmd = sprintf('gzip -9 -c %s > %s', sh_quote(tmp_raw), sh_quote(tmp_gz));
	let code = system(['/bin/sh', '-c', cmd]);
	fs.unlink(tmp_raw);

	let st = fs.stat(tmp_gz);
	if (code != 0 || !st || st.size <= 0) {
		fs.unlink(tmp_gz);
		return { ok: false, error: '压缩工作区失败 (gzip exit ' + sprintf('%s', code) + ')' };
	}
	fs.chmod(tmp_gz, 0600);
	if (!fs.rename(tmp_gz, WORKSPACE_GZ)) {
		fs.unlink(tmp_gz);
		return { ok: false, error: '原子替换 workspace.json.gz 失败' };
	}
	if (fs.stat(WORKSPACE_PLAIN)) fs.unlink(WORKSPACE_PLAIN);
	return {
		ok: true,
		savedAt: format_iso_from_epoch(time()),
		bytes: st ? st.size : 0
	};
}
