'use strict';

import * as fs from 'fs';
import { is_safe_static_relpath } from './common.uc';
import { verify_luci_auth } from './auth.uc';
import {
	collect_devices,
	collect_health,
	list_backups,
	read_workspace,
	write_workspace
} from './system.uc';
import {
	apply_declarative,
	fetch_subscription,
	pull_nikki_state,
	rollback_snapshot,
	run_mihomo_verify
} from './nikki.uc';

const WWW_ROOT = '/usr/share/mihomo-forge/www';
const MAX_POST_BODY = 4 * 1024 * 1024;

function send_json(io, status_code, status_text, payload) {
	let body = sprintf('%J', payload);
	io.send(sprintf(
		'Status: %d %s\r\nContent-Type: application/json; charset=utf-8\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n\r\n',
		status_code,
		status_text
	));
	io.send(body);
}

function content_type_for(rel) {
	if (match(rel, /\.html$/)) return 'text/html; charset=utf-8';
	if (match(rel, /\.js$/)) return 'application/javascript; charset=utf-8';
	if (match(rel, /\.css$/)) return 'text/css; charset=utf-8';
	if (match(rel, /\.svg$/)) return 'image/svg+xml';
	if (match(rel, /\.json$/)) return 'application/json; charset=utf-8';
	return 'application/octet-stream';
}

function read_json_body(io, env) {
	let cl = +(env.CONTENT_LENGTH || 0);
	if (cl > MAX_POST_BODY) {
		return { ok: false, status: 413, error: '请求体超过 4 MB 上限' };
	}
	let chunks = [];
	let total = 0;
	while (true) {
		let part = io.recv(8192);
		if (part == null || length(part) == 0) break;
		total += length(part);
		if (total > MAX_POST_BODY) {
			return { ok: false, status: 413, error: '请求体超过 4 MB 上限' };
		}
		push(chunks, part);
	}
	let raw = join('', chunks);
	if (length(trim(raw)) == 0) return { ok: true, data: {} };
	try {
		return { ok: true, data: json(raw) };
	} catch (e) {
		return { ok: false, status: 400, error: '无效的 JSON 请求体' };
	}
}

function serve_static(io, env, rel_path, www_root) {
	let rel = rel_path;
	if (!rel || rel == '/') rel = 'index.html';
	if (substr(rel, 0, 1) == '/') rel = substr(rel, 1);
	if (!is_safe_static_relpath(rel)) {
		send_json(io, 400, 'Bad Request', { ok: false, error: '非法路径' });
		return;
	}

	let gz_path = (www_root || WWW_ROOT) + '/' + rel + '.gz';
	let st = fs.stat(gz_path);
	if (!st || st.type != 'file') {
		send_json(io, 404, 'Not Found', { ok: false, error: '未找到资源' });
		return;
	}

	let etag = sprintf('"%x-%x"', st.mtime || 0, st.size || 0);
	let hdrs = env?.headers || {};
	let inm = hdrs['if-none-match'] || hdrs['If-None-Match'] || '';
	let is_asset = index(rel, 'assets/') == 0;
	let cache_ctrl = is_asset
		? 'public, max-age=31536000, immutable'
		: 'no-cache, must-revalidate';

	if (inm == etag) {
		io.send(sprintf(
			'Status: 304 Not Modified\r\nETag: %s\r\nCache-Control: %s\r\n\r\n',
			etag,
			cache_ctrl
		));
		return;
	}

	let ae = lc(hdrs['accept-encoding'] || hdrs['Accept-Encoding'] || '');
	let accepts_gzip = index(ae, 'gzip') >= 0;
	let ctype = content_type_for(rel);

	if (accepts_gzip) {
		let fp = fs.open(gz_path, 'rb');
		if (!fp) {
			send_json(io, 500, 'Internal Server Error', { ok: false, error: '读取静态资源失败' });
			return;
		}
		io.send(sprintf(
			'Status: 200 OK\r\nContent-Type: %s\r\nContent-Encoding: gzip\r\nVary: Accept-Encoding\r\nContent-Length: %d\r\nETag: %s\r\nCache-Control: %s\r\nX-Content-Type-Options: nosniff\r\n\r\n',
			ctype,
			st.size,
			etag,
			cache_ctrl
		));
		while (true) {
			let buf = fp.read(16384);
			if (buf == null || length(buf) == 0) break;
			io.send(buf);
		}
		fp.close();
		return;
	}

	// Rare fallback for clients without Accept-Encoding: gzip
	let p = fs.popen('gzip -dc ' + "'" + replace(gz_path, /'/g, "'\\''") + "'", 'r');
	if (!p) {
		send_json(io, 500, 'Internal Server Error', { ok: false, error: '解压静态资源失败' });
		return;
	}
	io.send(sprintf(
		'Status: 200 OK\r\nContent-Type: %s\r\nVary: Accept-Encoding\r\nETag: %s\r\nCache-Control: %s\r\nX-Content-Type-Options: nosniff\r\n\r\n',
		ctype,
		etag,
		cache_ctrl
	));
	while (true) {
		let buf = p.read(16384);
		if (buf == null || length(buf) == 0) break;
		io.send(buf);
	}
	p.close();
}

function handle_api(io, env, api_path) {
	let method = uc(env?.REQUEST_METHOD || 'GET');
	let require_csrf = (method == 'POST');
	let auth = verify_luci_auth(env, require_csrf);
	if (!auth.ok) {
		send_json(io, auth.status || 401, auth.status == 403 ? 'Forbidden' : 'Unauthorized', {
			ok: false,
			error: auth.error,
			loginUrl: auth.loginUrl || '/cgi-bin/luci/'
		});
		return;
	}

	if (method == 'GET' && api_path == '/bootstrap') {
		let qs = env?.QUERY_STRING || '';
		let health_only = index(qs, 'healthOnly=1') >= 0;
		let health = collect_health();
		let payload = {
			ok: true,
			csrfToken: auth.token,
			health: health,
			backups: list_backups(),
			mihomoPath: '/usr/libexec/mihomo'
		};
		if (!health_only) {
			payload.workspaceJson = read_workspace();
			payload.devices = collect_devices();
		}
		send_json(io, 200, 'OK', payload);
		return;
	}

	if (method == 'GET' && api_path == '/devices') {
		send_json(io, 200, 'OK', { ok: true, devices: collect_devices() });
		return;
	}

	if (method == 'GET' && api_path == '/pull') {
		let res = pull_nikki_state();
		send_json(io, res.ok ? 200 : 500, res.ok ? 'OK' : 'Internal Server Error', res);
		return;
	}

	if (method == 'POST') {
		let parsed = read_json_body(io, env);
		if (!parsed.ok) {
			send_json(io, parsed.status || 400, 'Bad Request', { ok: false, error: parsed.error });
			return;
		}
		let body = parsed.data;

		if (api_path == '/workspace') {
			let res = write_workspace(body?.json);
			send_json(io, res.ok ? 200 : 400, res.ok ? 'OK' : 'Bad Request', res);
			return;
		}
		if (api_path == '/sub-fetch') {
			let res = fetch_subscription(body);
			send_json(io, 200, 'OK', res);
			return;
		}
		if (api_path == '/verify') {
			let res = run_mihomo_verify(body);
			send_json(io, 200, 'OK', res);
			return;
		}
		if (api_path == '/apply') {
			let res = apply_declarative(body);
			send_json(io, 200, 'OK', res);
			return;
		}
		if (api_path == '/rollback') {
			let res = rollback_snapshot(body?.backupId);
			send_json(io, 200, 'OK', res);
			return;
		}
	}

	send_json(io, 404, 'Not Found', { ok: false, error: '未知接口: ' + api_path });
}

export function dispatch(io, env, www_root) {
	let path_info = env?.PATH_INFO ?? '/';
	if (path_info == '') {
		io.send('Status: 302 Found\r\nLocation: /mihomo-forge/\r\n\r\n');
		return;
	}
	if (substr(path_info, 0, 5) == '/api/') {
		handle_api(io, env, substr(path_info, 4));
		return;
	}
	serve_static(io, env, path_info, www_root);
}
