#!/usr/bin/env node
/**
 * Interactive first-time setup for local-mcp-server.
 * Works on macOS, Linux, WSL and native Windows. Uses only Node built-ins,
 * so it runs before `npm install`. Normally started by ./setup.sh (macOS/Linux/WSL)
 * or setup.cmd / setup.ps1 (Windows), which make sure Node.js >= 20.12 exists first.
 *
 *   node scripts/setup.mjs            interactive wizard
 *   node scripts/setup.mjs --yes      accept every default (non-interactive)
 *   node scripts/setup.mjs --no-start configure only, do not start the server
 *
 * Steps: detect OS -> install npm deps + build -> check optional tools (offer to install
 * the ones that need no admin rights, print commands for the rest) -> allowed / denied
 * folders (prefilled) -> API keys (enter or auto-generate) -> write .env -> start server.
 */
import { spawnSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync, readFileSync, writeFileSync, copyFileSync, chmodSync, mkdirSync, readdirSync, statSync,
} from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_FILE = path.join(ROOT, '.env');
const argv = new Set(process.argv.slice(2));
const AUTO = argv.has('--yes') || argv.has('-y') || !process.stdin.isTTY;
const NO_START = argv.has('--no-start');
const IS_WIN = process.platform === 'win32';

// ─── Output helpers ───────────────────────────────────────────────────────────
const color = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code) => (s) => (color ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const bold = c('1'), dim = c('2'), red = c('31'), green = c('32'), yellow = c('33'), cyan = c('36');
const ok = (m) => console.log(`  ${green('✔')} ${m}`);
const warn = (m) => console.log(`  ${yellow('!')} ${m}`);
const bad = (m) => console.log(`  ${red('✘')} ${m}`);
const info = (m) => console.log(`  ${dim('·')} ${m}`);
let stepNo = 0;
const step = (title) => console.log(`\n${bold(cyan(`[${++stepNo}] ${title}`))}`);

// ─── Prompt helpers (prefilled, editable answers) ─────────────────────────────
let rl;
function readline() {
  rl ??= createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  return rl;
}
/** Ask with an editable prefilled value. Returns the default in --yes mode. */
async function ask(question, prefill = '') {
  if (AUTO) {
    console.log(`  ${question} ${dim(prefill || '(empty)')}`);
    return prefill;
  }
  const r = readline();
  const p = r.question(`  ${question} `);
  if (prefill) r.write(prefill);
  return (await p).trim();
}
async function confirm(question, def = true) {
  if (AUTO) {
    console.log(`  ${question} ${dim(def ? 'yes' : 'no')}`);
    return def;
  }
  const ans = (await readline().question(`  ${question} ${dim(def ? '[Y/n]' : '[y/N]')} `)).trim().toLowerCase();
  return ans ? ans.startsWith('y') : def;
}
async function choose(question, options, def = 0) {
  console.log(`  ${question}`);
  options.forEach((o, i) => console.log(`    ${i + 1}) ${o}${i === def ? dim('  (default)') : ''}`));
  if (AUTO) return def;
  for (;;) {
    const ans = (await readline().question(`  Choose 1-${options.length}: `)).trim();
    if (!ans) return def;
    const n = Number(ans);
    if (Number.isInteger(n) && n >= 1 && n <= options.length) return n - 1;
  }
}

// ─── Process helpers ──────────────────────────────────────────────────────────
function has(cmd) {
  const r = IS_WIN
    ? spawnSync('where', [cmd], { stdio: 'ignore', windowsHide: true })
    : spawnSync('sh', ['-c', `command -v "${cmd}"`], { stdio: 'ignore' });
  return r.status === 0;
}
function capture(cmd, args, timeout = 8000) {
  try {
    const r = spawnSync(cmd, args, { encoding: 'utf-8', timeout, windowsHide: true });
    return r.status === 0 ? r.stdout.trim() : '';
  } catch {
    return '';
  }
}
/** Run a command with inherited stdio. Returns true on success. */
function run(cmd, args, opts = {}) {
  console.log(dim(`    $ ${[cmd, ...args].join(' ')}`));
  // .cmd shims (npm.cmd) need a shell on Windows; real executables must not get one (paths with spaces).
  const r = spawnSync(cmd, args, { stdio: 'inherit', cwd: ROOT, shell: IS_WIN && /\.cmd$/i.test(cmd), ...opts });
  return r.status === 0;
}

// ─── 1. Detect platform ───────────────────────────────────────────────────────
function detectPlatform() {
  const p = process.platform;
  if (p === 'darwin') return { kind: 'macos', label: `macOS ${capture('sw_vers', ['-productVersion'])}`.trim() };
  if (p === 'win32') return { kind: 'windows', label: `Windows ${os.release()}` };
  if (p === 'linux') {
    let distro = 'Linux';
    let like = '';
    try {
      const osr = readFileSync('/etc/os-release', 'utf-8');
      distro = /^PRETTY_NAME="?([^"\n]+)/m.exec(osr)?.[1] ?? distro;
      like = `${/^ID="?([^"\n]+)/m.exec(osr)?.[1] ?? ''} ${/^ID_LIKE="?([^"\n]+)/m.exec(osr)?.[1] ?? ''}`;
    } catch { /* not fatal */ }
    const wsl = !!process.env.WSL_DISTRO_NAME || /microsoft/i.test(os.release());
    return { kind: wsl ? 'wsl' : 'linux', label: wsl ? `WSL (${distro})` : distro, like };
  }
  return { kind: 'unknown', label: p };
}

/** Which system package manager is usable, and whether it needs sudo. */
function detectPackageManager(plat) {
  if (plat.kind === 'macos') return has('brew') ? { name: 'brew', install: (p) => ['brew', 'install', ...p] } : null;
  if (plat.kind === 'windows') {
    return has('winget')
      ? { name: 'winget', install: (p) => ['winget', 'install', '-e', '--accept-package-agreements', '--accept-source-agreements', '--id', ...p] }
      : null;
  }
  const sudo = process.getuid?.() === 0 ? [] : ['sudo'];
  if (has('apt-get')) return { name: 'apt', sudo: !!sudo.length, install: (p) => [...sudo, 'apt-get', 'install', '-y', ...p] };
  if (has('dnf')) return { name: 'dnf', sudo: !!sudo.length, install: (p) => [...sudo, 'dnf', 'install', '-y', ...p] };
  if (has('pacman')) return { name: 'pacman', sudo: !!sudo.length, install: (p) => [...sudo, 'pacman', '-S', '--noconfirm', ...p] };
  if (has('zypper')) return { name: 'zypper', sudo: !!sudo.length, install: (p) => [...sudo, 'zypper', 'install', '-y', ...p] };
  return null;
}

// ─── 3. Optional dependency checks ────────────────────────────────────────────
/**
 * Each check returns { name, present, detail, pkgs?: {pm: [pkg]}, manual: string, selfInstall?: () => bool }
 * pkgs   -> can be installed with the system package manager (may need sudo/admin)
 * selfInstall -> can be installed without admin rights by this script
 */
function checkOptional(plat) {
  const checks = [];
  const k = plat.kind;

  // Archives: built-in Node fallback exists, so this is purely nice-to-have.
  if (k !== 'windows') {
    const zipOk = has('zip') && has('unzip');
    checks.push({
      name: 'zip / unzip',
      present: zipOk || has('python3') || has('bsdtar'),
      detail: zipOk ? 'zip + unzip' : has('python3') ? 'python3 (fallback)' : 'built-in Node fallback will be used',
      optional: true,
      pkgs: { apt: ['zip', 'unzip'], dnf: ['zip', 'unzip'], pacman: ['zip', 'unzip'], zypper: ['zip', 'unzip'], brew: ['zip', 'unzip'] },
      manual: 'Not required: the server has a built-in zip/tar.gz implementation.',
    });
  }

  // Screenshot backends
  if (k === 'macos') {
    checks.push({
      name: 'screenshot',
      present: has('screencapture'),
      detail: 'screencapture (grant Screen Recording permission to your terminal in System Settings → Privacy & Security)',
      manual: 'System Settings → Privacy & Security → Screen Recording → enable the app that runs the server.',
    });
  } else if (k === 'linux') {
    const wayland = !!process.env.WAYLAND_DISPLAY;
    const display = !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
    const tools = wayland ? ['grim', 'gnome-screenshot', 'spectacle'] : ['maim', 'scrot', 'import', 'gnome-screenshot', 'spectacle'];
    const found = tools.find(has);
    checks.push({
      name: 'screenshot',
      present: !!found && display,
      detail: !display ? 'no DISPLAY / WAYLAND_DISPLAY (headless): the screenshot tool will be unavailable'
        : found ? found : `none of ${tools.join(', ')} installed`,
      pkgs: display && !found ? (wayland ? { apt: ['grim'], dnf: ['grim'], pacman: ['grim'], zypper: ['grim'] } : { apt: ['maim'], dnf: ['maim'], pacman: ['maim'], zypper: ['maim'] }) : undefined,
      manual: !display ? 'Run the server from a desktop session if you need screenshots.' : `Install one of: ${tools.join(', ')}`,
    });
  } else if (k === 'wsl') {
    const ps = has('powershell.exe');
    checks.push({
      name: 'screenshot',
      present: ps,
      detail: ps ? 'Windows desktop via powershell.exe interop' : 'powershell.exe not reachable (Windows interop disabled?)',
      manual: 'Enable interop in /etc/wsl.conf: [interop] enabled=true appendWindowsPath=true, then `wsl --shutdown`.',
    });
  } else if (k === 'windows') {
    checks.push({ name: 'screenshot', present: true, detail: 'PowerShell + System.Drawing', manual: '' });
  }

  // Tunnel tools for exposing the server
  const tunnels = ['cloudflared', 'ngrok', 'tailscale'].filter(has);
  const cfArch = { x64: 'amd64', arm64: 'arm64', arm: 'arm' }[process.arch];
  checks.push({
    name: 'tunnel (public HTTPS)',
    present: tunnels.length > 0,
    detail: tunnels.length ? tunnels.join(', ') : 'none of cloudflared / ngrok / tailscale',
    optional: true,
    pkgs: { brew: ['cloudflared'], winget: ['Cloudflare.cloudflared'] },
    manual: 'Needed only for web AI (gemini.google.com, ChatGPT...). See docs/EXPOSE.md.',
    selfInstall: (k === 'linux' || k === 'wsl') && cfArch && (has('curl') || has('wget'))
      ? () => installCloudflaredUserLocal(cfArch)
      : undefined,
  });

  return checks;
}

/** Download the cloudflared binary to ~/.local/bin (no sudo needed). */
function installCloudflaredUserLocal(arch) {
  const dir = path.join(os.homedir(), '.local', 'bin');
  mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, 'cloudflared');
  const url = `https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${arch}`;
  const okDl = has('curl') ? run('curl', ['-fL', '--progress-bar', '-o', dest, url]) : run('wget', ['-q', '-O', dest, url]);
  if (!okDl) return false;
  chmodSync(dest, 0o755);
  if (!(process.env.PATH ?? '').split(':').includes(dir)) {
    warn(`${dir} is not on your PATH. Add this to ~/.bashrc or ~/.zshrc:  export PATH="$HOME/.local/bin:$PATH"`);
  }
  return true;
}

// ─── 4. Folder detection ──────────────────────────────────────────────────────
const isDir = (p) => { try { return statSync(p).isDirectory(); } catch { return false; } };
const exists = (p) => existsSync(p);

function windowsUserProfileFromWsl() {
  const raw = capture('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Environment]::GetFolderPath("UserProfile")'], 10000)
    .replace(/\r/g, '');
  if (!raw) return '';
  const mapped = capture('wslpath', ['-u', raw]);
  return mapped && isDir(mapped) ? mapped : '';
}

function detectFolders(plat) {
  const home = os.homedir();
  const names = [
    'Projects', 'projects', 'Code', 'code', 'src', 'dev', 'Dev', 'Developer', 'repos', 'Repos',
    'workspace', 'Workspace', 'work', 'git', 'GitHub', 'Documents', 'Desktop', 'Downloads', 'Pictures',
    'antigravity',
  ];
  const seen = new Set();
  const allow = [];
  const add = (p) => {
    const key = IS_WIN ? p.toLowerCase() : p;
    if (isDir(p) && !seen.has(key)) { seen.add(key); allow.push(p); }
  };
  names.forEach((n) => add(path.join(home, n)));
  // Windows: OneDrive-redirected Documents/Desktop
  if (IS_WIN && process.env.OneDrive) ['Documents', 'Desktop'].forEach((n) => add(path.join(process.env.OneDrive, n)));

  let winProfile = '';
  if (plat.kind === 'wsl') {
    winProfile = windowsUserProfileFromWsl();
    if (winProfile) ['Documents', 'Desktop', 'Downloads', 'Projects', 'source/repos'].forEach((n) => add(path.join(winProfile, n)));
  }

  // Sensitive locations to block even if a parent folder is allowed (only those that exist).
  const sensitive = [
    '.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker', '.config/gcloud', '.config/gh', '.cloudflared',
    '.password-store', '.local/share/keyrings', '.npmrc', '.pypirc', '.netrc', '.git-credentials',
    '.mozilla', '.config/google-chrome', '.config/chromium', '.config/BraveSoftware',
    'Library/Keychains', 'Library/Application Support/Google/Chrome', 'Library/Cookies',
    'AppData/Roaming/Microsoft/Credentials', 'AppData/Roaming/Microsoft/Protect',
    'AppData/Local/Google/Chrome/User Data', 'AppData/Local/Microsoft/Edge/User Data',
  ];
  const deny = [];
  const addDeny = (p) => { if (exists(p) && !deny.includes(p)) deny.push(p); };
  for (const base of [home, winProfile].filter(Boolean)) sensitive.forEach((s) => addDeny(path.join(base, ...s.split('/'))));
  // The server's own .env holds the API keys: never let the AI read it.
  deny.push(ENV_FILE);

  return { allow, deny, home };
}

// ─── .env handling ────────────────────────────────────────────────────────────
function readEnv() {
  if (!existsSync(ENV_FILE)) return {};
  const out = {};
  for (const line of readFileSync(ENV_FILE, 'utf-8').split(/\r?\n/)) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

function writeEnv(values) {
  if (existsSync(ENV_FILE)) {
    const backup = `${ENV_FILE}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    copyFileSync(ENV_FILE, backup);
    info(`Previous .env backed up to ${path.basename(backup)}`);
  }
  const lines = [
    '# Generated by scripts/setup.mjs — edit freely, or re-run the setup.',
    `# ${new Date().toISOString()}`,
    '',
    'MCP_TRANSPORT=http',
    `PORT=${values.PORT}`,
    `MCP_HOST=${values.MCP_HOST}`,
    '',
    '# Bearer token: header "Authorization: Bearer <MCP_API_KEY>" (Claude Code, Cursor, Gemini CLI...)',
    `MCP_API_KEY=${values.MCP_API_KEY}`,
    '# URL key: https://<host>/mcp?key=<MCP_URL_API_KEY> (gemini.google.com and other URL-only web clients)',
    `MCP_URL_API_KEY=${values.MCP_URL_API_KEY}`,
    'MCP_NO_AUTH=false',
    '',
    `MCP_ALLOWED_ROOTS=${values.MCP_ALLOWED_ROOTS}`,
    `MCP_DENY_PATHS=${values.MCP_DENY_PATHS}`,
    '',
    `MCP_ENABLE_SHELL=${values.MCP_ENABLE_SHELL}`,
    `MCP_ENABLE_SCREENSHOT=${values.MCP_ENABLE_SCREENSHOT}`,
    `MCP_COMMAND_TIMEOUT=${values.MCP_COMMAND_TIMEOUT ?? 30000}`,
    `MCP_MAX_OUTPUT=${values.MCP_MAX_OUTPUT ?? 1048576}`,
    '',
  ];
  writeFileSync(ENV_FILE, lines.join('\n'), { mode: 0o600 });
  if (!IS_WIN) chmodSync(ENV_FILE, 0o600);
}

const genKey = () => randomBytes(32).toString('base64url');
const splitList = (s) => s.split(/[,;]/).map((x) => x.trim()).filter(Boolean);
const portFree = (port, host) => new Promise((resolve) => {
  const srv = createServer().once('error', () => resolve(false)).once('listening', () => srv.close(() => resolve(true)));
  srv.listen(port, host);
});

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  console.log(bold('\nlocal-mcp-server setup'));
  console.log(dim(`project: ${ROOT}${AUTO ? '   (non-interactive: using defaults)' : ''}`));

  // 1. Platform
  step('Detecting your system');
  const plat = detectPlatform();
  const pm = detectPackageManager(plat);
  ok(`OS: ${plat.label} (${plat.kind}, ${process.arch})`);
  const [maj, min] = process.versions.node.split('.').map(Number);
  if (maj < 20 || (maj === 20 && min < 12)) {
    bad(`Node.js ${process.versions.node} is too old (need >= 20.12). Re-run ./setup.sh or setup.cmd, or install Node LTS from https://nodejs.org`);
    process.exit(1);
  }
  ok(`Node.js ${process.versions.node}`);
  pm ? ok(`Package manager: ${pm.name}${pm.sudo ? ' (needs sudo)' : ''}`) : info('No supported package manager found (optional installs will be shown as manual steps)');

  // 2. npm install + build
  step('Installing dependencies and building');
  const npm = IS_WIN ? 'npm.cmd' : 'npm';
  const needInstall = !existsSync(path.join(ROOT, 'node_modules', '@modelcontextprotocol'));
  if (needInstall) {
    if (!run(npm, ['install', '--no-fund', '--no-audit'])) { bad('npm install failed — fix the error above and re-run setup.'); process.exit(1); }
  } else {
    ok('node_modules present');
  }
  if (!run(npm, ['run', 'build', '--silent'])) { bad('Build failed — fix the error above and re-run setup.'); process.exit(1); }
  ok('Built dist/index.js');

  // 3. Optional tools
  step('Checking optional tools');
  const manual = [];
  for (const chk of checkOptional(plat)) {
    if (chk.present) { ok(`${chk.name}: ${chk.detail}`); continue; }
    warn(`${chk.name}: ${chk.detail}`);
    const pkgs = pm && chk.pkgs?.[pm.name];
    if (chk.selfInstall && await confirm('Download cloudflared to ~/.local/bin (no admin rights needed)?', false)) {
      chk.selfInstall() ? ok('installed') : manual.push(`${chk.name}: ${chk.manual}`);
    } else if (pkgs) {
      const cmd = pm.install(pkgs);
      const needsAdmin = pm.sudo || pm.name === 'winget';
      if (!AUTO && await confirm(`Install with \`${cmd.join(' ')}\`${needsAdmin ? ' (may ask for your password / admin approval)' : ''}?`, false)) {
        run(cmd[0], cmd.slice(1)) ? ok('installed') : manual.push(`${chk.name}: ${cmd.join(' ')}`);
      } else {
        manual.push(`${chk.name}: ${cmd.join(' ')}   ${dim(chk.manual)}`);
      }
    } else if (chk.manual) {
      manual.push(`${chk.name}: ${chk.manual}`);
    }
  }

  // 4. Folders
  const prev = readEnv();
  step('Choose which folders the AI may access');
  const det = detectFolders(plat);
  info('Allowed folders: the AI can read/write/delete inside these (and their subfolders).');
  info('Separate with commas. Keep this as narrow as you can.');
  const allowDefault = prev.MCP_ALLOWED_ROOTS || (det.allow.length ? det.allow.join(',') : det.home);
  let allowed;
  for (;;) {
    allowed = splitList(await ask('Allowed folders:', allowDefault));
    const missing = allowed.filter((p) => !isDir(p) && !/^[a-zA-Z]:[\\/]/.test(p));
    if (!allowed.length) { warn('At least one folder is required.'); if (AUTO) process.exit(1); continue; }
    if (missing.length) {
      warn(`Not found: ${missing.join(', ')}`);
      if (AUTO || await confirm('Keep them anyway?', false)) break;
      continue;
    }
    break;
  }
  info('Denied paths: blocked even inside an allowed folder (keys, credentials, browser profiles).');
  const denyDefault = prev.MCP_DENY_PATHS
    ? [...new Set([...splitList(prev.MCP_DENY_PATHS), ENV_FILE])].join(',')
    : det.deny.join(',');
  const denied = splitList(await ask('Denied paths:', denyDefault));
  if (!denied.includes(ENV_FILE)) warn('.env (with your API keys) is not in the deny list — the AI could read it if the project folder is allowed.');

  // 5. Keys
  step('API keys');
  info('MCP_URL_API_KEY goes into the URL (?key=...) for gemini.google.com and other web AIs that only take a URL.');
  const urlChoice = await choose('MCP_URL_API_KEY:', [
    prev.MCP_URL_API_KEY ? 'Keep the existing key from .env' : 'Auto-generate a strong random key',
    'Auto-generate a new strong random key',
    'Enter my own key',
  ].filter((_, i) => prev.MCP_URL_API_KEY || i !== 1), 0);
  let urlKey;
  const labels = prev.MCP_URL_API_KEY ? ['keep', 'gen', 'own'] : ['gen', 'own'];
  switch (labels[urlChoice]) {
    case 'keep': urlKey = prev.MCP_URL_API_KEY; break;
    case 'gen': urlKey = genKey(); break;
    case 'own':
      for (;;) {
        urlKey = await ask('Enter key (min 16 chars, letters/digits/-/_ only):');
        if (/^[A-Za-z0-9_-]{16,}$/.test(urlKey)) break;
        warn('Too short or contains characters that would need URL-escaping.');
      }
  }
  const bearer = prev.MCP_API_KEY || genKey();
  ok(`MCP_URL_API_KEY ${labels[urlChoice] === 'keep' ? 'kept' : 'set'} (shown at the end)`);
  ok(`MCP_API_KEY (Bearer, for header-capable clients) ${prev.MCP_API_KEY ? 'kept' : 'generated'}`);

  // 6. Other settings
  step('Server settings');
  let port;
  for (;;) {
    port = Number(await ask('Port:', prev.PORT || prev.MCP_PORT || '8123'));
    if (Number.isInteger(port) && port > 0 && port < 65536) break;
    warn('Enter a number between 1 and 65535.');
  }
  const host = '127.0.0.1';
  info(`Listening on ${host} only (a tunnel exposes it publicly; see docs/EXPOSE.md).`);
  const shell = await confirm('Allow the AI to run shell commands (run_command)?', (prev.MCP_ENABLE_SHELL ?? 'true') !== 'false');
  const screenshot = await confirm('Allow the AI to take screenshots?', (prev.MCP_ENABLE_SCREENSHOT ?? 'true') !== 'false');

  writeEnv({
    PORT: port, MCP_HOST: host, MCP_API_KEY: bearer, MCP_URL_API_KEY: urlKey,
    MCP_ALLOWED_ROOTS: allowed.join(','), MCP_DENY_PATHS: denied.join(','),
    MCP_ENABLE_SHELL: shell, MCP_ENABLE_SCREENSHOT: screenshot,
    MCP_COMMAND_TIMEOUT: prev.MCP_COMMAND_TIMEOUT, MCP_MAX_OUTPUT: prev.MCP_MAX_OUTPUT,
  });
  ok(`Wrote ${ENV_FILE} (owner-only permissions)`);

  // 7. Start
  step('Start the server');
  let started = false;
  const ctl = path.join(ROOT, 'scripts', 'server-control.mjs');
  if (NO_START) {
    info('Skipped (--no-start).');
  } else {
    const mode = await choose('How do you want to run it?', [
      'In the background (keeps running after this window closes; npm stop to stop)',
      'In this terminal (Ctrl+C to stop)',
      'Do not start now',
    ], 0);
    if (mode !== 2) {
      // Stop a previous background instance so it picks up the new .env
      spawnSync(process.execPath, [ctl, 'stop'], { cwd: ROOT, stdio: 'ignore' });
      if (!(await portFree(port, host))) {
        bad(`Port ${port} is already in use by another program. Change PORT in .env or stop that program, then run: npm run start:bg`);
      } else if (mode === 0) {
        run(process.execPath, [ctl, 'start']);
        started = await waitHealthy(port);
        started ? ok(`Server is up: http://localhost:${port}/health`) : bad('Server did not answer — check server.log (npm run logs).');
        if (started) await checkAuth(port, urlKey);
      } else {
        summary({ port, urlKey, bearer, manual, plat, started: true });
        rl?.close();
        console.log(bold('\nStarting server in this terminal (Ctrl+C to stop)...\n'));
        const child = spawn(process.execPath, [path.join(ROOT, 'dist', 'index.js'), '--transport', 'http'], { cwd: ROOT, stdio: 'inherit' });
        child.on('exit', (code) => process.exit(code ?? 0));
        return;
      }
    }
  }
  summary({ port, urlKey, bearer, manual, plat, started });
  rl?.close();
}

async function waitHealthy(port) {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/health`);
      if (r.ok) return true;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

/** MCP initialize with ?key= to prove the URL key works end-to-end. */
async function checkAuth(port, urlKey) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/mcp?key=${encodeURIComponent(urlKey)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'initialize',
        params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'setup-check', version: '1' } },
      }),
    });
    const noKey = await fetch(`http://127.0.0.1:${port}/mcp`, { method: 'POST' });
    r.ok ? ok('MCP initialize with ?key= works') : bad(`MCP initialize with ?key= returned HTTP ${r.status}`);
    noKey.status === 401 ? ok('Requests without a key are rejected (401)') : warn(`Request without key returned HTTP ${noKey.status}`);
  } catch (e) {
    warn(`Could not verify auth: ${e.message}`);
  }
}

function summary({ port, urlKey, bearer, manual, plat, started }) {
  const line = '─'.repeat(72);
  console.log(`\n${line}\n${bold(green('Setup complete'))}${started ? '' : dim('  (server not running)')}\n${line}`);
  console.log(`${bold('Local MCP URL (header clients):')}  http://localhost:${port}/mcp`);
  console.log(`${bold('Bearer key (MCP_API_KEY):')}        ${bearer}`);
  console.log(`${bold('URL key (MCP_URL_API_KEY):')}       ${yellow(urlKey)}`);
  console.log(`${bold('Local URL with key:')}              http://localhost:${port}/mcp?key=${urlKey}`);
  console.log(dim('These keys are stored in .env. Treat them like passwords: anyone with them can use files and shell on this machine.'));

  if (manual.length) {
    console.log(`\n${bold(yellow('Please install manually (optional, needs admin rights or a manual step):'))}`);
    manual.forEach((m) => console.log(`  - ${m}`));
  }

  console.log(`\n${bold('Next steps')}`);
  console.log(`  1. Expose it over HTTPS (web AIs cannot reach localhost):`);
  console.log(`       cloudflared tunnel --url http://localhost:${port}`);
  console.log(`     -> use  https://<random>.trycloudflare.com/mcp?key=<URL key>`);
  console.log(`     Full guide (fixed domain, ngrok, Tailscale): ${cyan('docs/EXPOSE.md')} ${dim('(Tiếng Việt: docs/EXPOSE-VI.md)')}`);
  console.log(`  2. Add it to gemini.google.com / ChatGPT / Claude / Perplexity: ${cyan('docs/WEB-AI-CLIENTS.md')} ${dim('(Tiếng Việt: docs/WEB-AI-CLIENTS-VI.md)')}`);
  console.log(`  3. Manage the server: npm run status | npm run logs | npm stop | npm run start:bg`);
  if (plat.kind === 'wsl') console.log(dim('  WSL: localhost:' + port + ' is also reachable from Windows apps.'));
  console.log('');
}

main().catch((e) => {
  rl?.close();
  console.error(red(`\nSetup failed: ${e?.stack ?? e}`));
  process.exit(1);
});
