#!/bin/zsh
set -euo pipefail

if (( $# != 2 )); then
  print -u2 "Usage: $0 <payload-directory> <dmg-staging-directory>"
  exit 2
fi
payload=${1:A}
stage=${2:A}
scripts=${0:A:h}
contents="$stage/Paseo Pi.app/Contents"
mkdir -p "$contents"/{MacOS,Helpers,Resources}

for architecture in arm64 x64; do
  /usr/bin/ditto "$payload/$architecture/Paseo.app" "$contents/Helpers/Paseo-$architecture.app"
done
/usr/bin/ditto "$payload/Pi" "$contents/Resources/Pi"
cp "$scripts/package-paseo-pi-configure.cjs" "$contents/Resources/"
cp "$contents/Helpers/Paseo-arm64.app/Contents/Resources/icon.icns" "$contents/Resources/"

cat > "$contents/Resources/launch.sh" <<'LAUNCH'
#!/bin/sh
set -eu
resources=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
contents=$(dirname "$resources")
if [ "$(/usr/sbin/sysctl -n hw.optional.arm64 2>/dev/null || true)" = 1 ]; then
  architecture=arm64
else
  architecture=x64
fi
desktop="$contents/Helpers/Paseo-$architecture.app/Contents"
helper="$desktop/Frameworks/Paseo Helper (Plugin).app/Contents/MacOS/Paseo Helper (Plugin)"
if ! ELECTRON_RUN_AS_NODE=1 "$helper" "$resources/package-paseo-pi-configure.cjs" "$resources/Pi"; then
  /usr/bin/osascript -e 'display alert "Paseo Pi 初始化失败" message "请检查当前用户目录和 Paseo 配置的写入权限，然后重新打开。"' >/dev/null 2>&1 || true
  exit 1
fi
exec "$desktop/MacOS/Paseo" "$@"
LAUNCH

temporary=$(mktemp -d)
trap '/usr/bin/find "$temporary" -depth -delete' EXIT
cat > "$temporary/main.c" <<'C'
#include <limits.h>
#include <mach-o/dyld.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

int main(int argc, char *argv[]) {
    char executable[PATH_MAX], absolute[PATH_MAX], script[PATH_MAX];
    uint32_t size = sizeof(executable);
    if (_NSGetExecutablePath(executable, &size) != 0 || !realpath(executable, absolute)) return 1;
    char *slash = strrchr(absolute, '/');
    if (!slash) return 1;
    *slash = '\0';
    int length = snprintf(script, sizeof(script), "%s/../Resources/launch.sh", absolute);
    if (length < 0 || (size_t)length >= sizeof(script)) return 1;
    char **arguments = calloc((size_t)argc + 2, sizeof(char *));
    if (!arguments) return 1;
    arguments[0] = "/bin/sh";
    arguments[1] = script;
    for (int index = 1; index < argc; index++) arguments[index + 1] = argv[index];
    execv(arguments[0], arguments);
    perror("Paseo Pi");
    return 1;
}
C
version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$contents/Helpers/Paseo-arm64.app/Contents/Info.plist")
minimum=$(/usr/libexec/PlistBuddy -c 'Print :LSMinimumSystemVersion' "$contents/Helpers/Paseo-arm64.app/Contents/Info.plist")
xcrun clang -Wall -Wextra -Werror -arch arm64 -arch x86_64 "-mmacosx-version-min=$minimum" "$temporary/main.c" -o "$contents/MacOS/Paseo Pi"
cat > "$contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Paseo Pi</string>
<key>CFBundleDisplayName</key><string>Paseo Pi</string>
<key>CFBundleIdentifier</key><string>sh.paseo.pi.bundle</string>
<key>CFBundleExecutable</key><string>Paseo Pi</string>
<key>CFBundleIconFile</key><string>icon.icns</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$version</string>
<key>CFBundleVersion</key><string>$version</string>
<key>LSMinimumSystemVersion</key><string>$minimum</string>
</dict></plist>
PLIST
/usr/bin/codesign --sign - "$contents:h"
/usr/bin/codesign --verify --deep --strict "$contents:h"
ln -s /Applications "$stage/Applications"
