#!/bin/zsh
set -euo pipefail
unset ELECTRON_RUN_AS_NODE NODE_OPTIONS

payload="${0:A:h}/.payload"
if [[ "$(/usr/sbin/sysctl -n hw.optional.arm64 2>/dev/null || true)" == 1 ]]; then
  architecture=arm64
else
  architecture=x64
fi
source_app="$payload/$architecture/Paseo.app"
destination="$HOME/Applications/Paseo Pi.app"
if /usr/bin/pgrep -x Paseo >/dev/null || /usr/bin/pgrep -x 'Paseo Pi' >/dev/null; then
  print -u2 '请先从菜单退出 Paseo 和 Paseo Pi，再重新运行安装器。'
  exit 1
fi

if [[ -e "$destination" ]]; then
  bundle_id=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$destination/Contents/Info.plist")
  if [[ "$bundle_id" != sh.paseo.desktop && "$bundle_id" != sh.paseo.pi.bundle ]]; then
    print -u2 "安装位置已有其他应用：$destination"
    exit 1
  fi
fi

mkdir -p "${destination:h}"
staging=$(mktemp -d "${destination:h}/.paseo-pi-install.XXXXXXXX")
trap '/usr/bin/find "$staging" -depth -delete' EXIT
app="$staging/Paseo Pi.app"
/usr/bin/ditto "$source_app" "$app"
/usr/bin/codesign --verify --deep --strict "$app"
helper="$app/Contents/Frameworks/Paseo Helper (Plugin).app/Contents/MacOS/Paseo Helper (Plugin)"
ELECTRON_RUN_AS_NODE=1 "$helper" "$payload/package-paseo-pi-configure.cjs" "$payload/Pi"

backup=
if [[ -e "$destination" ]]; then
  backup=$(mktemp -d "${destination:h}/.paseo-pi-app-backup.XXXXXXXX")
  mv "$destination" "$backup/Paseo Pi.app"
fi
if ! mv "$app" "$destination"; then
  if [[ -n "$backup" ]]; then mv "$backup/Paseo Pi.app" "$destination"; fi
  exit 1
fi

print "Paseo Pi 已安装到 $destination"
if [[ "${1:-}" != --no-launch ]]; then
  /usr/bin/open "$destination"
fi
