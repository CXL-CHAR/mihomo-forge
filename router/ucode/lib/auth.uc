'use strict';

export function parse_cookies(cookie_hdr) {
	let out = {};
	if (type(cookie_hdr) != 'string' || length(cookie_hdr) == 0) return out;
	for (let part in split(cookie_hdr, ';')) {
		let trimmed = trim(part);
		let eq = index(trimmed, '=');
		if (eq <= 0) continue;
		let k = trim(substr(trimmed, 0, eq));
		let v = trim(substr(trimmed, eq + 1));
		if (length(k) > 0) out[k] = v;
	}
	return out;
}

export function extract_luci_sid(env) {
	let hdrs = env?.headers || {};
	let cookies = parse_cookies(hdrs['cookie'] || hdrs['Cookie'] || '');
	return cookies['sysauth_https'] || cookies['sysauth_http'] || cookies['sysauth'] || '';
}

export function verify_luci_auth(env, require_csrf, ubus_conn) {
	let sid = extract_luci_sid(env);
	if (!sid || !match(sid, /^[A-Fa-f0-9]{16,128}$/)) {
		return {
			ok: false,
			status: 401,
			error: '未检测到有效的 LuCI 登录会话，请先登录路由器管理界面。',
			loginUrl: '/cgi-bin/luci/'
		};
	}

	let conn = ubus_conn;
	if (!conn) {
		try {
			let ubus = require('ubus');
			conn = ubus.connect();
		} catch (e) {
			return {
				ok: false,
				status: 500,
				error: '无法连接 ubus 会话服务'
			};
		}
	}
	if (!conn) {
		return {
			ok: false,
			status: 500,
			error: 'ubus 连接不可用'
		};
	}

	let sdat = conn.call('session', 'get', { ubus_rpc_session: sid });
	let token = sdat?.values?.token;
	if (type(token) != 'string' || length(token) < 8) {
		return {
			ok: false,
			status: 401,
			error: 'LuCI 会话已过期，请重新登录。',
			loginUrl: '/cgi-bin/luci/'
		};
	}

	// Verify ACL write permissions matching luci-app-mihomo-forge.json (nikki, dhcp, firewall)
	for (let uci_obj in ['nikki', 'dhcp', 'firewall']) {
		let acl_forge = conn.call('session', 'access', {
			ubus_rpc_session: sid,
			scope: 'uci',
			object: uci_obj,
			function: 'write'
		});
		if (!acl_forge?.access) {
			return {
				ok: false,
				status: 403,
				error: sprintf('当前 LuCI 账户缺少管理 %s 配置的写入权限。', uci_obj),
				loginUrl: '/cgi-bin/luci/'
			};
		}
	}

	if (require_csrf) {
		let hdrs = env?.headers || {};
		let sent = hdrs['x-forge-token'] || hdrs['X-Forge-Token'] || '';
		if (type(sent) != 'string' || sent != token) {
			return {
				ok: false,
				status: 403,
				error: 'CSRF 令牌校验失败，请刷新页面后重试。'
			};
		}
	}

	return {
		ok: true,
		sid: sid,
		token: token,
		username: sdat?.values?.username || 'root'
	};
}
