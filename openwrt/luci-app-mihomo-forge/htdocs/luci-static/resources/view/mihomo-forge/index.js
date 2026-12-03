'use strict';
'require view';

return view.extend({
	handleSaveApply: null,
	handleSave: null,
	handleReset: null,

	render: function() {
		var appUrl = '/mihomo-forge/';
		return E('div', { 'style': 'display:flex;flex-direction:column;gap:8px;' }, [
			E('div', {
				'style': 'display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;padding:6px 2px;'
			}, [
				E('div', { 'style': 'font-size:13px;opacity:0.85;' },
					'Mihomo Forge 路由器专版（零常驻内存 · 浏览器端编译 · 原生 ucode 后端）'),
				E('a', {
					'href': appUrl,
					'target': '_blank',
					'rel': 'noopener',
					'class': 'btn cbi-button cbi-button-action'
				}, '全屏打开 Mihomo Forge ↗')
			]),
			E('iframe', {
				'src': appUrl,
				'title': 'Mihomo Forge Router Workbench',
				'style': 'width:100%;height:calc(100vh - 150px);min-height:640px;border:1px solid rgba(128,128,128,0.22);border-radius:12px;background:#f5f7fb;'
			})
		]);
	}
});
