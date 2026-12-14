import { spawn, type ChildProcess } from 'node:child_process';
import { statSync } from 'node:fs';
import { posix, win32 } from 'node:path';
import type { CommandSpec, RunOptions, RunResult } from './types.js';

const DEFAULT_MAX_BUFFER = 10 * 1024 * 1024;

/**
 * Kill a process and everything it started. On POSIX the child leads its own
 * process group (spawned detached), so background/pipeline members die too;
 * on Windows `taskkill /T` walks the process tree.
 */
function killTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  try {
    if (process.platform === 'win32') {
      const root = process.env.SystemRoot ?? 'C:\\Windows';
      spawn(win32.join(root, 'System32', 'taskkill.exe'), ['/pid', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      }).on('error', () => child.kill());
    } else {
      process.kill(-child.pid, 'SIGKILL');
    }
  } catch {
    child.kill('SIGKILL');
  }
}

/**
 * Run a process without a shell. Never throws: failures are reported in the
 * result so tools can format them consistently. stdin is closed (commands that
 * read it see EOF instead of hanging), the whole process tree is killed on
 * timeout, and output beyond `maxBuffer` bytes per stream stops the command
 * and is reported as `truncated`.
 */
export function runCommand(spec: CommandSpec, options: RunOptions = {}): Promise<RunResult> {
  return new Promise<RunResult>((resolvePromise) => {
    const warm = takeWarmPowerShell(spec, options);
    if (warm) {
      supervise(warm, options, resolvePromise);
      return;
    }
    let child: ChildProcess;
    try {
      child = spawn(spec.file, spec.args, {
        cwd: spec.cwd ?? options.cwd,
        env: spec.env ? { ...(options.env ?? process.env), ...spec.env } : options.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        windowsVerbatimArguments: spec.windowsVerbatimArguments,
        detached: process.platform !== 'win32',
      });
    } catch (err) {
      resolvePromise({ stdout: '', stderr: '', exitCode: null, signal: null, timedOut: false, error: (err as Error).message });
      return;
    }
    supervise(child, options, resolvePromise);
  }).finally(() => {
    // Refill the warm pool once the command is done, so spawning the next
    // PowerShell (CreateProcess blocks the event loop) never delays this result
    if (warmKey(spec, options)) setImmediate(() => prewarmShell(spec));
  });
}

/** Collect output, enforce the timeout and output limit, resolve once the process is done. */
function supervise(child: ChildProcess, options: RunOptions, resolvePromise: (r: RunResult) => void): void {
  const maxBuffer = options.maxBuffer ?? DEFAULT_MAX_BUFFER;
  const out: Buffer[] = [];
  const errOut: Buffer[] = [];
  const size = { out: 0, err: 0 };
  let timedOut = false;
  let truncated = false;
  let spawnError: string | undefined;
  let settled = false;

  const collect = (chunks: Buffer[], key: 'out' | 'err') => (data: Buffer) => {
    const room = maxBuffer - size[key];
    if (room > 0) chunks.push(room >= data.length ? data : data.subarray(0, room));
    size[key] += data.length;
    if (size[key] > maxBuffer && !truncated) {
      truncated = true;
      killTree(child);
    }
  };
  child.stdout!.on('data', collect(out, 'out'));
  child.stderr!.on('data', collect(errOut, 'err'));

  const timer =
    options.timeout && options.timeout > 0
      ? setTimeout(() => {
          timedOut = true;
          killTree(child);
        }, options.timeout)
      : undefined;

  const finish = (code: number | null, signal: NodeJS.Signals | null) => {
    if (settled) return;
    settled = true;
    if (timer) clearTimeout(timer);
    const killed = timedOut || truncated;
    resolvePromise({
      stdout: Buffer.concat(out).toString('utf-8'),
      stderr: Buffer.concat(errOut).toString('utf-8'),
      exitCode: spawnError || killed ? null : code,
      signal: signal ?? null,
      timedOut,
      truncated: truncated || undefined,
      error: spawnError ?? (truncated ? `output exceeded ${maxBuffer} bytes` : undefined),
    });
  };

  child.on('error', (err) => {
    spawnError = err.message;
    finish(null, null);
  });
  child.on('close', finish);
  // If a killed process leaves descendants holding the pipes open, don't wait for them
  child.on('exit', (code, signal) => {
    if (timedOut || truncated) {
      setTimeout(() => {
        child.stdout?.destroy();
        child.stderr?.destroy();
        finish(code, signal);
      }, 1000).unref();
    }
  });
}

// ─── Pre-warmed PowerShell ──────────────────────────────────────────
//
// powershell.exe needs ~200 ms just to start, which dominated every
// run_command on Windows. We keep a PowerShell process started ahead of time
// (runtime loaded, pipeline JIT-compiled) that blocks reading its script from
// stdin. A command is handed over as base64 UTF-16LE (plain ASCII on the pipe,
// so the console code page cannot mangle it), prefixed with Set-Location for
// the requested cwd. Script text, exit codes, CLIXML error output and $input
// (empty: stdin is at EOF) behave as with -EncodedCommand. A replacement is
// started as soon as one is taken; when none is ready the command is spawned
// cold as before. Idle processes never keep the server alive, and exit by
// themselves when the server goes away (their stdin closes → empty script).

const WARM_BOOTSTRAP = [
  "$ProgressPreference = 'SilentlyContinue'",
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  // JIT-compile the pipeline and provider code paths while idle
  "$null = [scriptblock]::Create('Write-Output 1').Invoke() | Out-String",
  '$null = Get-Location',
  'try { $__mcpScript = [scriptblock]::Create([System.Text.Encoding]::Unicode.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd()))) } ' +
    'catch { [Console]::Error.WriteLine($(if ($_.Exception.InnerException) { $_.Exception.InnerException.Message } else { $_.Exception.Message })); exit 1 }',
  '. $__mcpScript',
].join('; ');
const WARM_BOOTSTRAP_ENCODED = Buffer.from(WARM_BOOTSTRAP, 'utf16le').toString('base64');

interface WarmPool {
  file: string;
  args: string[];
  idle: ChildProcess[];
}

let warmPoolSize = process.platform === 'win32' ? 1 : 0;
const warmPools = new Map<string, WarmPool>();

/** Idle PowerShell processes kept ready per shell executable (0 disables; Windows only). */
export function configureShellPrewarm(size: number): void {
  warmPoolSize = process.platform === 'win32' ? Math.max(0, Math.floor(size)) : 0;
  if (!warmPoolSize) shutdownShellPrewarm();
}

/** Kill every idle pre-warmed process. */
export function shutdownShellPrewarm(): void {
  for (const pool of warmPools.values()) {
    for (const child of pool.idle.splice(0)) child.kill();
  }
}

/** ref/unref the process and its pipes (all are handles that keep the event loop alive). */
function setRef(child: ChildProcess, ref: boolean): void {
  for (const target of [child, child.stdin, child.stdout, child.stderr]) {
    const t = target as unknown as { ref?: () => void; unref?: () => void } | null;
    if (ref) t?.ref?.();
    else t?.unref?.();
  }
}

function isAlive(child: ChildProcess): boolean {
  return child.exitCode === null && child.signalCode === null && !child.killed;
}

function spawnWarm(pool: WarmPool): void {
  let child: ChildProcess;
  try {
    child = spawn(pool.file, [...pool.args, '-EncodedCommand', WARM_BOOTSTRAP_ENCODED], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } catch {
    return;
  }
  const drop = () => {
    const i = pool.idle.indexOf(child);
    if (i >= 0) pool.idle.splice(i, 1);
  };
  child.on('error', drop);
  child.on('exit', drop);
  child.stdin!.on('error', () => {});
  setRef(child, false);
  pool.idle.push(child);
}

/** Recognize `powershell|pwsh <switches> -EncodedCommand <script>` specs a warm process can run. */
function warmKey(spec: CommandSpec, options: RunOptions): { key: string; prefix: string[]; encoded: string } | undefined {
  if (!warmPoolSize || spec.env || options.env || spec.windowsVerbatimArguments) return undefined;
  const exe = win32.basename(spec.file).toLowerCase();
  if (exe !== 'powershell.exe' && exe !== 'pwsh.exe') return undefined;
  const n = spec.args.length;
  if (n < 2 || spec.args[n - 2] !== '-EncodedCommand') return undefined;
  const prefix = spec.args.slice(0, n - 2);
  // Only plain switches (plus the value of -ExecutionPolicy) may precede -EncodedCommand
  const plain = prefix.every((a, i) =>
    a.startsWith('-')
      ? !/^-(?:c|command|f|file|e|ec|encodedcommand)$/i.test(a)
      : /^-ExecutionPolicy$/i.test(prefix[i - 1] ?? '')
  );
  if (!plain) return undefined;
  return { key: [spec.file, ...prefix].join('\0'), prefix, encoded: spec.args[n - 1] };
}

/** Start the warm processes for this kind of PowerShell spec ahead of the first command. */
export function prewarmShell(spec: CommandSpec): void {
  const k = warmKey(spec, {});
  if (!k) return;
  let pool = warmPools.get(k.key);
  if (!pool) warmPools.set(k.key, (pool = { file: spec.file, args: k.prefix, idle: [] }));
  while (pool.idle.length < warmPoolSize) {
    const before = pool.idle.length;
    spawnWarm(pool);
    if (pool.idle.length === before) break; // spawn failed
  }
}

function takeWarmPowerShell(spec: CommandSpec, options: RunOptions): ChildProcess | undefined {
  const k = warmKey(spec, options);
  if (!k) return undefined;
  const pool = warmPools.get(k.key);
  if (!pool) return undefined;
  let child: ChildProcess | undefined;
  while ((child = pool.idle.shift()) && !isAlive(child));
  if (!child) return undefined;

  const cwd = spec.cwd ?? options.cwd ?? process.cwd();
  const lit = `'${cwd.replace(/'/g, "''")}'`;
  // Kept on the prelude's line so error positions ("At line:2") match a cold run
  const script =
    `Set-Location -LiteralPath ${lit}; [Environment]::CurrentDirectory = ${lit}; ` +
    Buffer.from(k.encoded, 'base64').toString('utf16le');
  setRef(child, true);
  child.stdin!.end(Buffer.from(script, 'utf16le').toString('base64'));
  return child;
}

export interface FindExecutableOptions {
  env: Record<string, string | undefined>;
  windows: boolean;
  isFile?: (p: string) => boolean;
}

function defaultIsFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/**
 * Locate an executable on PATH, like `which`/`where`, without spawning anything.
 * On Windows PATHEXT extensions are tried (".exe", ".cmd", ...).
 */
export function findExecutableOnPath(name: string, opts: FindExecutableOptions): string | undefined {
  const isFile = opts.isFile ?? defaultIsFile;
  const p = opts.windows ? win32 : posix;
  const pathVar = opts.env.PATH ?? opts.env.Path ?? opts.env.path ?? '';
  const exts = opts.windows
    ? ['', ...(opts.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean).map((e) => e.toLowerCase())]
    : [''];

  const hasExt = opts.windows && p.extname(name) !== '';
  const withExts = (base: string) => (hasExt ? [''] : exts).map((ext) => base + ext);

  if (p.isAbsolute(name)) {
    return withExts(name).find(isFile);
  }

  const candidates = (dir: string) => withExts(p.join(dir, name));

  for (const dir of pathVar.split(opts.windows ? ';' : ':')) {
    if (!dir) continue;
    const clean = dir.replace(/^"(.*)"$/, '$1');
    for (const candidate of candidates(clean)) {
      if (isFile(candidate)) return candidate;
    }
  }
  return undefined;
}

/** Idle pre-warmed PowerShell processes ready right now (diagnostics/tests). */
export function idleShellCount(): number {
  let n = 0;
  for (const pool of warmPools.values()) n += pool.idle.filter(isAlive).length;
  return n;
}
