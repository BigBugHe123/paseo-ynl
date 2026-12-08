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
ELECTRON_RUN_AS_NODE=1 "$helper" - "$payload/Pi" <<'JS'
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const payload = process.argv[2];
const home = os.homedir();

function expand(value) {
  return path.resolve(value === '~' ? home : value.replace(/^~\//, home + '/'));
}

const piHome = path.join(home, '.pi');
const configDir = expand(process.env.PASEO_HOME || '~/.paseo');
const configFile = path.join(configDir, 'config.json');
const config = fs.existsSync(configFile)
  ? JSON.parse(fs.readFileSync(configFile, 'utf8'))
  : { version: 1 };

const existingProvider = config.agents?.providers?.pi ?? {};
const agentDir = expand(existingProvider.env?.PI_CODING_AGENT_DIR ??
  process.env.PI_CODING_AGENT_DIR ?? path.join(piHome, 'agent'));
const manifest = JSON.parse(fs.readFileSync(path.join(payload, 'versions.json'), 'utf8'));
const runtimeParent = path.join(piHome, 'paseo-runtime');
const runtimeId = [manifest.pi, manifest.extensions, manifest.plugin, manifest.build].join('-');
const runtime = path.join(runtimeParent, runtimeId);

function stagedCopy(source, destination, finish) {
  const parent = path.dirname(destination);
  fs.mkdirSync(parent, { recursive: true });
  const temp = fs.mkdtempSync(path.join(parent, '.paseo-pi-install-'));
  try {
    const copy = path.join(temp, 'payload');
    fs.cpSync(source, copy, { recursive: true, verbatimSymlinks: true });
    finish(copy);
    fs.renameSync(copy, destination);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

if (!fs.existsSync(runtime)) stagedCopy(payload, runtime, () => {});

function previousBundledExtension(target, name) {
  const previousSupport = path.join(home, 'Library', 'Application Support', 'Paseo Pi');
  return path.basename(target) === name &&
    (target.startsWith(path.join(configDir, 'paseo-pi-runtime') + path.sep) ||
     target.startsWith(previousSupport + path.sep));
}

const extensions = path.join(agentDir, 'extensions');
const sourceExtensions = path.join(runtime, 'extensions');
fs.mkdirSync(extensions, { recursive: true });
for (const entry of fs.readdirSync(sourceExtensions, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const destination = path.join(extensions, entry.name);
  const existing = fs.lstatSync(destination, { throwIfNoEntry: false });
  const legacyLink = existing?.isSymbolicLink() &&
    previousBundledExtension(path.resolve(extensions, fs.readlinkSync(destination)), entry.name);
  const marker = path.join(destination, '.paseo-pi-installed');
  if (existing && !legacyLink && !fs.existsSync(marker)) continue;
  const backup = existing ? fs.mkdtempSync(path.join(extensions, '.paseo-pi-backup-')) : null;
  const saved = backup && path.join(backup, entry.name);
  if (saved) fs.renameSync(destination, saved);
  try {
    stagedCopy(path.join(sourceExtensions, entry.name), destination, copy => {
      fs.writeFileSync(path.join(copy, '.paseo-pi-installed'), runtimeId + '\n');
    });
  } catch (error) {
    if (saved) fs.renameSync(saved, destination);
    throw error;
  } finally {
    if (backup) fs.rmSync(backup, { recursive: true, force: true });
  }
}

fs.mkdirSync(configDir, { recursive: true });
if (fs.existsSync(configFile)) {
  const backupDir = fs.mkdtempSync(path.join(configDir, '.paseo-pi-config-backup-'));
  fs.copyFileSync(configFile, path.join(backupDir, 'config.json'));
}
config.agents ??= {};
config.agents.providers ??= {};
config.agents.providers.pi = {
  ...existingProvider,
  command: [path.join(runtime, 'bin', 'pi')],
  env: { ...existingProvider.env, PI_CODING_AGENT_DIR: agentDir },
};
config.pluginsEnabled = true;
config.plugins ??= {};
config.plugins['pi-rust'] = {
  source: 'directory',
  path: path.join(runtime, 'pi-rust-paseo'),
  enabled: true,
};
const temp = fs.mkdtempSync(path.join(configDir, '.paseo-pi-config-'));
try {
  const next = path.join(temp, 'config.json');
  fs.writeFileSync(next, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(next, configFile);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
JS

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
