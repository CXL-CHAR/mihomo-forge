'use strict';

import * as fs from 'fs';
import * as common from '../lib/common.uc';
import * as auth from '../lib/auth.uc';
import * as sys from '../lib/system.uc';
import * as nikki from '../lib/nikki.uc';
import * as app from '../lib/app.uc';

let passed = 0;
let failed = 0;

function assert(cond, label) {
	if (cond) {
		passed++;
	} else {
		failed++;
		warn('FAIL: ' + label + '\n');
	}
}

// 1. Security validators
assert(common.is_safe_profile_name('forge-nikki.yaml'), 'valid profile name');
assert(!common.is_safe_profile_name('../evil.yaml'), 'reject path traversal profile');
assert(!common.is_safe_profile_name('sub/dir.yaml'), 'reject slash profile');
assert(!common.is_safe_profile_name('evil.sh'), 'reject non-yaml profile');

assert(common.is_safe_backup_id('20261203-001500'), 'valid backup id');
assert(!common.is_safe_backup_id('../20261203-001500'), 'reject traversal backup id');
assert(!common.is_safe_backup_id('20261203;id'), 'reject injection backup id');

assert(common.is_safe_static_relpath('index.html'), 'valid static root');
assert(common.is_safe_static_relpath('assets/app-1234abcd.js'), 'valid static asset');
assert(!common.is_safe_static_relpath('../etc/shadow'), 'reject static traversal');
assert(!common.is_safe_static_relpath('/etc/shadow'), 'reject absolute static');

assert(common.is_safe_http_url('https://example.com/sub?a=1&b=2'), 'valid https url');
assert(!common.is_safe_http_url('file:///etc/passwd'), 'reject file url');
assert(!common.is_safe_http_url("https://a.com/'test"), 'reject single quote url');
assert(!common.is_safe_http_url('https://a.com/foo bar'), 'reject space url');

assert(common.is_ipv4('192.168.10.1'), 'valid ipv4');
assert(!common.is_ipv4('192.168.10.256'), 'reject invalid ipv4 octet');
assert(common.is_ipv4_or_cidr('192.168.10.0/24'), 'valid cidr');
assert(!common.is_ipv4_or_cidr('192.168.10.0/33'), 'reject invalid cidr');
assert(common.is_mac('aa:bb:cc:dd:ee:ff'), 'valid mac');
assert(!common.is_mac('aa-bb-cc-dd-ee-ff'), 'reject dash mac');

// 2. Auth & CSRF verification (mock ubus)
let mock_ubus = {
	call: function(obj, fn, args) {
		if (obj == 'session' && fn == 'get') {
			if (args.ubus_rpc_session == '0123456789abcdef0123456789abcdef') {
				return { values: { token: 'tok_secret_123456', username: 'root' } };
			}
			if (args.ubus_rpc_session == 'fedcba9876543210fedcba9876543210') {
				return { values: { token: 'tok_readonly_1234', username: 'guest' } };
			}
			return null;
		}
		if (obj == 'session' && fn == 'access') {
			return { access: args.ubus_rpc_session == '0123456789abcdef0123456789abcdef' };
		}
		return null;
	}
};

let a1 = auth.verify_luci_auth({ headers: {} }, false, mock_ubus);
assert(!a1.ok && a1.status == 401, 'auth rejects missing cookie');

let a2 = auth.verify_luci_auth({ headers: { cookie: 'sysauth_http=bad' } }, false, mock_ubus);
assert(!a2.ok && a2.status == 401, 'auth rejects short sid');

let a3 = auth.verify_luci_auth({ headers: { cookie: 'sysauth_http=fedcba9876543210fedcba9876543210' } }, false, mock_ubus);
assert(!a3.ok && a3.status == 403, 'auth rejects user without nikki write ACL');

let a4 = auth.verify_luci_auth({ headers: { cookie: 'sysauth_http=0123456789abcdef0123456789abcdef' } }, false, mock_ubus);
assert(a4.ok && a4.token == 'tok_secret_123456', 'auth accepts valid admin GET');

let a5 = auth.verify_luci_auth({ headers: { cookie: 'sysauth_http=0123456789abcdef0123456789abcdef' } }, true, mock_ubus);
assert(!a5.ok && a5.status == 403, 'auth rejects POST without CSRF token');

let a6 = auth.verify_luci_auth({
	headers: {
		cookie: 'sysauth_http=0123456789abcdef0123456789abcdef',
		'x-forge-token': 'tok_secret_123456'
	}
}, true, mock_ubus);
assert(a6.ok, 'auth accepts POST with valid CSRF token');

// 3. Atomic write & overlay_stats
let tmp_test = '/tmp/mf-ucode-test-' + common.unique_suffix() + '.txt';
let wr = common.atomic_write(tmp_test, 'hello-router\n', 0644);
assert(wr.ok && fs.readfile(tmp_test) == 'hello-router\n', 'atomic_write creates and writes exact content');
fs.unlink(tmp_test);

let ov = common.overlay_stats();
assert(ov != null && ov.avail_kb > 0, 'overlay_stats returns positive avail_kb');

// 4. Mixin hook script POSIX sh -n syntax verification
let hook_src = nikki.render_mixin_hook_script(['https://223.5.5.5/dns-query'], ['223.5.5.5']);
let tmp_hook = '/tmp/mf-hook-test-' + common.unique_suffix() + '.sh';
fs.writefile(tmp_hook, hook_src);
let syn = common.run_argv_capture(['/bin/sh', '-n', tmp_hook]);
fs.unlink(tmp_hook);
assert(syn.ok, 'rendered forge-mixin-hook.sh passes POSIX sh -n: ' + (syn.output || ''));
assert(index(hook_src, 'NEED_STEAM_FILTER') >= 0, 'mixin hook checks missing Steam CN CDN fake-ip-filter');
assert(index(hook_src, '+.clngaa.com') >= 0 && index(hook_src, '+.steamchina.com') >= 0, 'mixin hook includes Steam CN CDN fake-ip-filter entries');
assert(index(hook_src, '+.steamcontent.com') < 0, 'mixin hook must not include overseas +.steamcontent.com');

// 5. Mutual exclusion lock
let locked_ok = common.with_apply_lock(() => {
	let nested = common.with_apply_lock(() => ({ ok: true }));
	assert(!nested.ok && nested.locked, 'with_apply_lock blocks concurrent re-entry');
	return { ok: true, val: 42 };
});
assert(locked_ok.ok && locked_ok.val == 42, 'with_apply_lock executes and releases cleanly');

// 6. Health & devices smoke (on host Linux without ubus/uci should degrade cleanly without crashing)
let h = sys.collect_health();
assert(type(h) == 'object' && h.memTotalMb > 0, 'collect_health works cleanly');
let devs = sys.collect_devices();
assert(type(devs) == 'array', 'collect_devices returns array');

// 7. HTTP dispatch smoke: 302 redirect, 401 auth gate, 400 traversal, 200 gzip + 304 ETag
function run_req(env, www_root) {
	let chunks = [];
	let io = { send: (s) => push(chunks, s), recv: () => null };
	app.dispatch(io, env, www_root);
	return join('', chunks);
}

let r_redir = run_req({ PATH_INFO: '', REQUEST_METHOD: 'GET', headers: {} });
assert(index(r_redir, '302 Found') >= 0 && index(r_redir, 'Location: /mihomo-forge/') >= 0, 'dispatch redirects empty path');

let r_unauth = run_req({ PATH_INFO: '/api/bootstrap', REQUEST_METHOD: 'GET', headers: {} });
assert(index(r_unauth, '401 Unauthorized') >= 0, 'dispatch enforces LuCI auth on /api/bootstrap');

let r_trav = run_req({ PATH_INFO: '/../etc/shadow', REQUEST_METHOD: 'GET', headers: {} });
assert(index(r_trav, '400 Bad Request') >= 0, 'dispatch blocks path traversal');

let www_dir = '/mnt/d/AI/mihomo-forge/dist-router/www';
if (fs.stat(www_dir + '/index.html.gz')) {
	let r_gz = run_req({ PATH_INFO: '/', REQUEST_METHOD: 'GET', headers: { 'accept-encoding': 'gzip, deflate' } }, www_dir);
	assert(index(r_gz, '200 OK') >= 0 && index(r_gz, 'Content-Encoding: gzip') >= 0, 'dispatch serves pre-compressed index.html.gz');
	let et_m = match(r_gz, /ETag: ("[^"]+")/);
	assert(et_m != null, 'static response includes ETag');
	if (et_m) {
		let r_304 = run_req({ PATH_INFO: '/', REQUEST_METHOD: 'GET', headers: { 'accept-encoding': 'gzip', 'if-none-match': et_m[1] } }, www_dir);
		assert(index(r_304, '304 Not Modified') >= 0, 'dispatch returns 304 Not Modified on matching ETag');
	}
}

print(sprintf('[ucode-tests] passed=%d failed=%d\n', passed, failed));
exit(failed > 0 ? 1 : 0);
