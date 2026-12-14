#!/usr/bin/env node
/**
 * Cross-platform background server control (replaces the old bash/nohup/kill
 * npm scripts). Works on macOS, Linux, WSL and native Windows.
 *
 *   node scripts/server-control.mjs start [-- extra server args]
 *   node scripts/server-control.mjs stop | restart | status | logs
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, openSync, readFileSync, rmSync, writeFileSync, statSync, createReadStream, watchFile, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pidFile = join(root, '.server.pid');
const logFile = join(root, 'server.log');
const entry = join(root, 'dist', 'index.js');

function readPid() {
  if (!existsSync(pidFile)) return undefined;
  const pid = Number(readFileSync(pidFile, 'utf-8').trim());
  return Number.isInteger(pid) && pid > 0 ? pid : undefined;
}

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

function start(extraArgs) {
  const pid = readPid();
  if (pid && isRunning(pid)) {
    console.log(`⚠️ Server already running (PID: ${pid})`);
    return;
  }
  if (!existsSync(entry)) {
    console.error('❌ dist/index.js not found. Run `npm run build` first.');
    process.exitCode = 1;
    return;
  }
  const out = openSync(logFile, 'a');
  const child = spawn(process.execPath, [entry, '--transport', 'http', ...extraArgs], {
    cwd: root,
    detached: true,
    stdio: ['ignore', out, out],
    windowsHide: true,
  });
  child.unref();
  writeFileSync(pidFile, String(child.pid));
  console.log(`🚀 Server started in background (PID: ${child.pid}). Logs: ${logFile}`);
}

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf-8', windowsHide: true, timeout: 15000 });
  return r.status === 0 ? r.stdout : '';
}

/** Port the server is configured for (.env, then environment, then default). */
function configuredPort() {
  let port = process.env.MCP_PORT || process.env.PORT;
  const envFile = join(root, '.env');
  if (existsSync(envFile)) {
    const m = /^\s*(?:MCP_PORT|PORT)\s*=\s*['"]?(\d+)/m.exec(readFileSync(envFile, 'utf-8'));
    if (m) port = m[1];
  }
  return Number(port) || 8123;
}

const ENTRY_RE = /(^|[\s"'\\/])dist[\\/]index\.js(["'\s]|$)/;

/**
 * Server processes started from this project in any way (npm start, npm run start:stdio,
 * setup's "run in this terminal", node dist/index.js ...), not only via start:bg.
 * A process matches when its command line runs this project's dist/index.js: either by
 * absolute path, or by a relative path while its working directory is the project root.
 */
function findProjectServers() {
  const found = new Set();
  const entryNorm = entry.toLowerCase();

  if (process.platform === 'win32') {
    const json = run('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress",
    ]);
    let procs = [];
    try { procs = [].concat(JSON.parse(json || '[]')); } catch { /* none */ }
    // Windows cannot report another process's cwd, so relative launches are
    // matched through the configured port's listener instead.
    const listener = Number(run('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      `(Get-NetTCPConnection -State Listen -LocalPort ${configuredPort()} -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess`,
    ]).trim());
    for (const p of procs) {
      const cl = String(p.CommandLine ?? '');
      if (cl.toLowerCase().includes(entryNorm) || (p.ProcessId === listener && ENTRY_RE.test(cl))) found.add(p.ProcessId);
    }
  } else {
    for (const line of run('ps', ['-eo', 'pid=,args=']).split('\n')) {
      const m = /^\s*(\d+)\s+(.*)$/.exec(line);
      if (!m) continue;
      const pid = Number(m[1]);
      const args = m[2];
      // The executable itself must be node (skips `sh -c node dist/index.js` wrappers).
      if (!/(^|\/)node(\.exe)?$/.test(args.split(/\s+/)[0]) || !ENTRY_RE.test(args)) continue;
      if (args.includes(entry)) { found.add(pid); continue; }
      // Relative path: confirm the process runs from this project directory.
      let cwd = '';
      if (process.platform === 'linux') {
        try { cwd = realpathSync(`/proc/${pid}/cwd`); } catch { /* not ours / gone */ }
      } else {
        cwd = /^n(.+)$/m.exec(run('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn']))?.[1] ?? '';
      }
      if (cwd && cwd === realpathSync(root)) found.add(pid);
    }
  }
  found.delete(process.pid);
  return [...found];
}

async function kill(pid) {
  try {
    process.kill(pid); // SIGTERM on POSIX, TerminateProcess on Windows
  } catch {
    return;
  }
  for (let i = 0; i < 50 && isRunning(pid); i++) {
    await new Promise((r) => setTimeout(r, 100));
  }
  if (isRunning(pid)) {
    try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ }
  }
}

async function stop() {
  const pids = new Set(findProjectServers());
  const tracked = readPid();
  if (tracked && isRunning(tracked)) pids.add(tracked);
  rmSync(pidFile, { force: true });
  if (pids.size === 0) {
    console.log('⚠️ No running server found');
    return;
  }
  for (const pid of pids) await kill(pid);
  console.log(`🛑 Server stopped (PID${pids.size > 1 ? 's' : ''}: ${[...pids].join(', ')})`);
}

function status() {
  const pid = readPid();
  const others = findProjectServers().filter((p) => p !== pid);
  if (pid && isRunning(pid)) {
    console.log(`✅ Server is running in the background (PID: ${pid})`);
  }
  if (others.length) {
    console.log(`✅ Server running outside start:bg (PID${others.length > 1 ? 's' : ''}: ${others.join(', ')}) — npm stop stops it too`);
  }
  if (!(pid && isRunning(pid)) && !others.length) {
    console.log('⭕ Server is stopped');
  }
}

function logs() {
  if (!existsSync(logFile)) writeFileSync(logFile, '');
  let position = 0;
  const pump = () => {
    const size = statSync(logFile).size;
    if (size < position) position = 0; // truncated
    if (size > position) {
      createReadStream(logFile, { start: position, end: size - 1 }).pipe(process.stdout, { end: false });
      position = size;
    }
  };
  pump();
  watchFile(logFile, { interval: 500 }, pump);
}

const [command, ...rest] = process.argv.slice(2);
const extra = rest[0] === '--' ? rest.slice(1) : rest;

switch (command) {
  case 'start':
    start(extra);
    break;
  case 'stop':
    await stop();
    break;
  case 'restart':
    await stop();
    start(extra);
    break;
  case 'status':
    status();
    break;
  case 'logs':
    logs();
    break;
  default:
    console.error('Usage: server-control.mjs <start|stop|restart|status|logs> [-- server args]');
    process.exitCode = 1;
}
