include $(TOPDIR)/rules.mk

PKG_VERSION:=1.3.6
PKG_RELEASE:=1

LUCI_TITLE:=Mihomo Forge — Low-Memory Nikki Configuration Workbench
LUCI_DEPENDS:=+luci-base +uhttpd-mod-ucode +ucode-mod-fs +ucode-mod-uci +ucode-mod-ubus +ucode-mod-rtnl +curl +nikki
LUCI_PKGARCH:=all
LUCI_URL:=https://github.com/CXL-CHAR/mihomo-forge

define Package/luci-app-mihomo-forge/prerm
#!/bin/sh
if [ -z "$${IPKG_INSTROOT}" ]; then
	uci -q del_list uhttpd.main.ucode_prefix='/mihomo-forge=/usr/share/mihomo-forge/handler.uc' || true
	uci commit uhttpd || true
	/etc/init.d/uhttpd restart >/dev/null 2>&1 || /etc/init.d/uhttpd reload >/dev/null 2>&1 || true
	rm -rf /tmp/mihomo-forge /tmp/luci-indexcache /tmp/luci-modulecache
	/etc/init.d/rpcd reload >/dev/null 2>&1 || true
fi
exit 0
endef

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
