'use strict';

import * as fs from 'fs';

export const DATA_DIR = '/etc/mihomo-forge';
export const BACKUP_DIR = '/etc/mihomo-forge/backups';
export const TMP_DIR = '/tmp/mihomo-forge';
export const LOCK_FILE = '/tmp/mihomo-forge/apply.lock';
export const WORKSPACE_GZ = '/etc/mihomo-forge/workspace.json.gz';
export const WORKSPACE_PLAIN = '/etc/mihomo-forge/workspace.json';
export const MAX_BACKUPS = 2;
export const MIN_OVERLAY_KB = 4096;

let _uid_seq = 0;

export function unique_suffix() {
	let c = clock();
	return sprintf('%d-%d-%d', c[0], c[1], ++_uid_seq);
}

export function sh_quote(s) {
	return "'" + replace(sprintf('%s', s ?? ''), /'/g, "'\\''") + "'";
}

export function is_safe_profile_name(name) {
	if (type(name) != 'string') return false;
	if (length(name) < 5 || length(name) > 96) return false;
	if (index(name, '..') >= 0 || index(name, '/') >= 0 || index(name, '\\') >= 0) return false;
	return match(name, /^[A-Za-z0-9_-][A-Za-z0-9._-]*\.ya?ml$/) != null;
}

export function is_safe_backup_id(id) {
	if (type(id) != 'string') return false;
	if (length(id) < 8 || length(id) > 64) return false;
	return match(id, /^[0-9]{8}-[0-9]{6}(-[A-Za-z0-9]+)?$/) != null;
}

export function is_safe_provider_id(id) {
	if (type(id) != 'string') return false;
	if (length(id) < 1 || length(id) > 64) return false;
	if (index(id, '..') >= 0) return false;
	return match(id, /^[A-Za-z0-9._-]+$/) != null;
}

export function is_safe_http_url(url) {
	if (type(url) != 'string') return false;
	if (length(url) < 8 || length(url) > 2048) return false;
	if (match(url, /[[:space:]'"]/) != null) return false;
	return match(url, /^https?:\/\/[A-Za-z0-9.:[]/) != null;
}

export function is_ipv4(ip) {
	if (type(ip) != 'string') return false;
	let m = match(ip, /^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$/);
	if (!m) return false;
	for (let i = 1; i <= 4; i++) {
		let n = +m[i];
		if (n < 0 || n > 255) return false;
	}
	return true;
}

export function is_ipv4_or_cidr(ip) {
	if (type(ip) != 'string') return false;
	let parts = split(ip, '/');
	if (length(parts) == 1) return is_ipv4(parts[0]);
	if (length(parts) == 2 && is_ipv4(parts[0])) {
		let p = +parts[1];
		return match(parts[1], /^[0-9]{1,2}$/) != null && p >= 0 && p <= 32;
	}
	return false;
}

export function is_mac(mac) {
	if (type(mac) != 'string') return false;
	return match(mac, /^[0-9A-Fa-f]{2}(:[0-9A-Fa-f]{2}){5}$/) != null;
}

export function is_safe_static_relpath(rel) {
	if (type(rel) != 'string' || length(rel) == 0 || length(rel) > 160) return false;
	if (index(rel, '..') >= 0 || index(rel, '\\') >= 0 || substr(rel, 0, 1) == '/') return false;
	return match(rel, /^[A-Za-z0-9._\/-]+$/) != null;
}

export function mkdir_p(dir, mode) {
	if (!dir || dir == '/') return true;
	let st = fs.stat(dir);
	if (st && st.type == 'directory') return true;
	let parent = fs.dirname(dir);
	if (parent && parent != dir && parent != '.') {
		if (!mkdir_p(parent, mode)) return false;
	}
	return fs.mkdir(dir, mode ?? 0755) || (fs.stat(dir)?.type == 'directory');
}

export function rm_rf(target) {
	if (!target || target == '/' || target == '/etc' || target == '/tmp') return false;
	let st = fs.lstat(target);
	if (!st) return true;
	if (st.type == 'directory') {
		let entries = fs.lsdir(target) || [];
		for (let name in entries) {
			rm_rf(target + '/' + name);
		}
		return fs.rmdir(target);
	}
	return fs.unlink(target);
}

export function atomic_write(path, content, mode) {
	let dir = fs.dirname(path);
	if (!mkdir_p(dir, 0755)) return { ok: false, error: '无法创建目录: ' + dir };
	let data = sprintf('%s', content ?? '');
	let expected = length(data);
	let tmp = sprintf('%s/.mf-tmp-%s', dir, unique_suffix());
	let fp = fs.open(tmp, 'wb');
	if (!fp) return { ok: false, error: '无法打开临时文件: ' + (fs.error() || tmp) };
	let written = fp.write(data);
	let flush_ok = fp.flush();
	let sync_ok = true;
	if (type(fp.fsync) == 'function') {
		sync_ok = fp.fsync();
	}
	let close_ok = fp.close();
	if (written == null || written != expected || !flush_ok || !sync_ok || !close_ok) {
		let err = fs.error() || sprintf('written %s/%d bytes or flush/close failed', sprintf('%s', written), expected);
		fs.unlink(tmp);
		return { ok: false, error: '写入临时文件失败: ' + err };
	}
	if (mode != null && !fs.chmod(tmp, mode)) {
		let err = fs.error() || 'chmod failed';
		fs.unlink(tmp);
		return { ok: false, error: '设置文件权限失败: ' + err };
	}
	if (!fs.rename(tmp, path)) {
		let err = fs.error() || 'rename failed';
		fs.unlink(tmp);
		return { ok: false, error: '原子替换文件失败: ' + err };
	}
	return { ok: true, bytes: expected };
}

export function overlay_stats() {
	let target = fs.stat('/overlay') ? '/overlay' : '/';
	let st = fs.statvfs(target);
	if (!st) return null;
	let bsz = st.frsize || st.bsize || 4096;
	let total_kb = int((st.blocks * bsz) / 1024);
	let avail_kb = int((st.bavail * bsz) / 1024);
	let used_kb = total_kb > avail_kb ? total_kb - avail_kb : 0;
	let pct = total_kb > 0 ? int((used_kb * 100) / total_kb) : 0;
	let avail_str = avail_kb >= 1024
		? sprintf('%.1fM', avail_kb / 1024.0)
		: sprintf('%dK', avail_kb);
	return {
		mount: target,
		total_kb,
		avail_kb,
		used_kb,
		use_pct: sprintf('%d%%', pct),
		avail_str
	};
}

export function check_overlay_space_kb(min_kb) {
	let threshold = min_kb ?? MIN_OVERLAY_KB;
	let st = overlay_stats();
	if (!st) return { ok: true, avail_kb: 0 };
	if (st.avail_kb < threshold) {
		return {
			ok: false,
			avail_kb: st.avail_kb,
			error: sprintf('闪存 Overlay 剩余空间不足 (%s < %dK)，已拒绝写入以防写满变砖', st.avail_str, threshold)
		};
	}
	return { ok: true, avail_kb: st.avail_kb };
}

export function run_argv_capture(argv, env_pairs) {
	mkdir_p(TMP_DIR, 0700);
	let out_file = sprintf('%s/cmd-%s.out', TMP_DIR, unique_suffix());
	let parts = [];
	if (type(env_pairs) == 'object') {
		for (let k, v in env_pairs) {
			if (match(k, /^[A-Z_][A-Z0-9_]*$/)) {
				push(parts, k + '=' + sh_quote(v));
			}
		}
	}
	for (let a in argv) {
		push(parts, sh_quote(a));
	}
	let cmd = join(' ', parts) + ' >' + sh_quote(out_file) + ' 2>&1';
	let code = system(['/bin/sh', '-c', cmd]);
	let output = fs.readfile(out_file) || '';
	fs.unlink(out_file);
	return {
		ok: code == 0,
		code: code,
		output: output
	};
}

export function with_apply_lock(fn) {
	mkdir_p(TMP_DIR, 0700);
	let fp = fs.open(LOCK_FILE, 'w');
	if (!fp) {
		return { ok: false, locked: false, error: '无法打开互斥锁文件: ' + LOCK_FILE };
	}
	if (!fp.lock('xn')) {
		fp.close();
		return {
			ok: false,
			locked: true,
			error: '另一个预检/应用/回滚任务正在路由器上运行，请稍候完成后再试（防止 512MB 内存并发 OOM）'
		};
	}
	let res = null;
	try {
		res = fn();
	} catch (e) {
		res = { ok: false, error: '内部执行异常: ' + sprintf('%s', e) };
	}
	fp.lock('u');
	fp.close();
	return res;
}

export function iso_timestamp_now() {
	let t = localtime();
	return sprintf('%04d%02d%02d-%02d%02d%02d', t.year, t.mon, t.mday, t.hour, t.min, t.sec);
}

export function format_iso_from_epoch(ep) {
	let t = gmtime(ep ?? time());
	return sprintf('%04d-%02d-%02dT%02d:%02d:%02dZ', t.year, t.mon, t.mday, t.hour, t.min, t.sec);
}
