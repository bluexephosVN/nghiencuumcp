import { chmod, lstat, mkdir, readdir, rm, stat, statfs, symlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, type PlatformPath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ToolError } from '../errors.js';
import { runCommand, findExecutableOnPath } from './exec.js';
import {
  ARCHIVE_FORMATS,
  SHELL_KINDS,
  type AdapterOptions,
  type ArchiveCreateRequest,
  type ArchiveExtractRequest,
  type ArchiveFormat,
  type ArchiveListRequest,
  type ArchiveOperation,
  type ArchivePlan,
  type ArchivePlanParams,
  type CommandRunner,
  type CommandSpec,
  type DiskUsage,
  type ExecutableResolver,
  type PermissionModel,
  type PermissionResult,
  type PlatformAdapter,
  type PlatformCapabilities,
  type PlatformInfo,
  type PlatformKind,
  type RunOptions,
  type RunResult,
  type ScreenshotFormat,
  type ScreenshotPlan,
  type ShellChoice,
  type ShellKind,
} from './types.js';

/** One way of capturing the screen (e.g. "screencapture", "grim", "PowerShell CopyFromScreen"). */
export interface ScreenshotBackend {
  name: string;
  /** Return the command writing `output`, or null if the backend is unavailable or cannot write `format`. */
  plan(format: ScreenshotFormat, output: string): CommandSpec | null;
  /** Optional step after a successful run (e.g. move a file the command wrote elsewhere to `output`). */
  finish?(output: string, result: RunResult): Promise<void>;
}

/**
 * PowerShell that captures the whole virtual screen (every monitor) at native
 * resolution. SetProcessDPIAware keeps scaled (125%/150%) displays from being
 * captured at the scaled-down size. With a `windowsPath` the image is written
 * there; without one it goes to a new file in the Windows temp folder and the
 * script prints that file's Windows path.
 */
export function powershellScreenshotScript(windowsPath: string | undefined, format: ScreenshotFormat): string {
  const imageFormat = format === 'jpeg' ? 'Jpeg' : 'Png';
  const out = windowsPath
    ? `$out = ${psQuote(windowsPath)}`
    : `$out = Join-Path ([System.IO.Path]::GetTempPath()) ('mcp-screenshot-' + [guid]::NewGuid().ToString('N') + '.${format === 'jpeg' ? 'jpg' : 'png'}')`;
  return [
    out,
    'Add-Type -AssemblyName System.Windows.Forms, System.Drawing',
    `Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();' -Name Dpi -Namespace McpShot`,
    '[void][McpShot.Dpi]::SetProcessDPIAware()',
    '$s = [System.Windows.Forms.SystemInformation]::VirtualScreen',
    '$bmp = New-Object System.Drawing.Bitmap($s.Width, $s.Height)',
    'try {',
    '  $g = [System.Drawing.Graphics]::FromImage($bmp)',
    '  try { $g.CopyFromScreen($s.Left, $s.Top, 0, 0, $bmp.Size) } finally { $g.Dispose() }',
    // Encode to memory and write with .NET file APIs: GDI+ Bitmap.Save(path) fails on
    // UNC paths such as \\wsl.localhost\... ("A generic error occurred in GDI+")
    '  $ms = New-Object System.IO.MemoryStream',
    `  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::${imageFormat})`,
    '  [System.IO.File]::WriteAllBytes($out, $ms.ToArray())',
    '} finally { $bmp.Dispose() }',
    ...(windowsPath ? [] : ['Write-Output $out']),
  ].join('\n');
}

/**
 * powershell.exe reports errors as CLIXML ("#< CLIXML <Objs>...") when started with
 * -EncodedCommand; turn that into the plain error text.
 */
export function cleanPowerShellStderr(stderr: string): string {
  if (!stderr.includes('#< CLIXML')) return stderr.trim();
  const messages = [...stderr.matchAll(/<S S="Error">([\s\S]*?)<\/S>/g)].map((m) =>
    m[1]
      .replace(/_x([0-9A-Fa-f]{4})_/g, (_all, hex: string) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&')
  );
  return (messages.join('').replace(/\r/g, '').trim() || stderr).trim();
}

/** One way of performing archive operations (e.g. "tar", "zip/unzip", "python3 zipfile"). */
export interface ArchiveBackend {
  name: string;
  /** Return the command for `op`, or null if the backend's executable is unavailable. */
  plan(op: ArchiveOperation, params: Required<ArchivePlanParams>): CommandSpec | null;
}

/**
 * The built-in archiver script (dist/platform/archive-cli.js). When running
 * from TypeScript sources (tests), the built copy in dist/ is used.
 */
export function builtinArchiverScript(): string | undefined {
  const here = dirname(fileURLToPath(import.meta.url));
  return [join(here, 'archive-cli.js'), join(here, '..', '..', 'dist', 'platform', 'archive-cli.js')].find((f) =>
    existsSync(f)
  );
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

/** Encode a PowerShell script for -EncodedCommand (base64 of UTF-16LE). */
export function encodePowerShell(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

export function decodePowerShell(encoded: string): string {
  return Buffer.from(encoded, 'base64').toString('utf16le');
}

/** Quote a value as a PowerShell single-quoted string literal. */
export function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

const PS_PRELUDE =
  "$ProgressPreference = 'SilentlyContinue'; [Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n";
const PS_EPILOGUE = '\nif (-not $?) { if ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 } }';

/**
 * Shared adapter behaviour. Subclasses customise path conversion, shells,
 * archive backends and filesystem description.
 */
export abstract class BaseAdapter implements PlatformAdapter {
  abstract readonly kind: PlatformKind;
  abstract readonly permissionModel: PermissionModel;
  readonly info: PlatformInfo;
  readonly path: PlatformPath;
  readonly run: CommandRunner;
  protected readonly env: Record<string, string | undefined>;
  private readonly resolver: ExecutableResolver;
  private readonly exeCache = new Map<string, string | undefined>();
  private capabilitiesCache?: PlatformCapabilities;

  constructor(info: PlatformInfo, path: PlatformPath, options: AdapterOptions = {}) {
    this.info = info;
    this.path = path;
    this.run = options.run ?? runCommand;
    this.env = options.env ?? process.env;
    this.resolver =
      options.findExecutable ??
      ((name) => findExecutableOnPath(name, { env: this.env, windows: path.sep === '\\' }));
  }

  // ─── Paths ────────────────────────────────────────────────

  normalizeInputPath(input: string): string {
    let p = input.trim();
    if (p === '~') {
      p = this.info.homeDir;
    } else if (p.startsWith('~/') || p.startsWith('~\\')) {
      p = this.path.join(this.info.homeDir, p.slice(2));
    }
    return this.convertForeignPath(p);
  }

  /** Convert paths written in another platform's style into native form. */
  protected convertForeignPath(p: string): string {
    return p;
  }

  pathKey(p: string): string {
    return this.info.caseSensitivePaths ? p : p.toLowerCase();
  }

  // ─── Executables & shells ─────────────────────────────────

  findExecutable(name: string): string | undefined {
    if (!this.exeCache.has(name)) {
      this.exeCache.set(name, this.resolver(name));
    }
    return this.exeCache.get(name);
  }

  /** Shell kinds this platform can run at all (others → UNSUPPORTED_ON_PLATFORM). */
  protected abstract supportedShellKinds(): ShellKind[];

  /** Locate the executable for a shell kind, or undefined if not installed. */
  protected abstract shellExecutable(kind: ShellKind): string | undefined;

  /** Whether a PowerShell executable runs as a Windows process. */
  protected isWindowsPowerShell(kind: ShellKind): boolean {
    return kind === 'powershell' || this.kind === 'windows';
  }

  protected buildCmdSpec(exe: string, command: string, _cwd?: string): CommandSpec {
    return { file: exe, args: ['/d', '/s', '/c', `"${command}"`], windowsVerbatimArguments: true };
  }

  buildShellCommand(command: string, choice: ShellChoice = 'default', cwd?: string): CommandSpec {
    const kind: ShellKind = choice === 'default' ? this.info.defaultShell : choice;
    if (!(SHELL_KINDS as readonly string[]).includes(kind)) {
      throw new ToolError('INVALID_ARGUMENT', `Unknown shell '${choice}'`);
    }
    if (!this.supportedShellKinds().includes(kind)) {
      throw new ToolError(
        'UNSUPPORTED_ON_PLATFORM',
        `Shell '${kind}' is not available on ${this.kind}. Supported here: ${this.supportedShellKinds().join(', ')}`,
        { platform: this.kind, shell: kind, hint: "Use shell='default' or call get_platform_info" }
      );
    }
    const exe = this.shellExecutable(kind);
    if (!exe) {
      throw new ToolError('DEPENDENCY_MISSING', `Shell '${kind}' is not installed or not on PATH`, {
        platform: this.kind,
        shell: kind,
      });
    }

    switch (kind) {
      case 'bash':
      case 'sh':
      case 'zsh':
        return { file: exe, args: ['-c', command] };
      case 'powershell':
      case 'pwsh': {
        const args = ['-NoLogo', '-NoProfile', '-NonInteractive'];
        if (this.isWindowsPowerShell(kind)) args.push('-ExecutionPolicy', 'Bypass');
        args.push('-EncodedCommand', encodePowerShell(PS_PRELUDE + command + PS_EPILOGUE));
        return { file: exe, args };
      }
      case 'cmd':
        return this.buildCmdSpec(exe, command, cwd);
    }
  }

  // ─── Archives ─────────────────────────────────────────────

  /** Backends to try, in order, for `op` on `format`. */
  protected abstract archiveBackends(format: ArchiveFormat, op: ArchiveOperation): ArchiveBackend[];

  planArchive(op: ArchiveOperation, format: ArchiveFormat, params: ArchivePlanParams): ArchivePlan {
    const full: Required<ArchivePlanParams> = {
      source: params.source ?? '',
      archive: params.archive ?? '',
      destination: params.destination ?? '',
    };
    const backends = this.archiveBackends(format, op);
    for (const backend of backends) {
      const spec = backend.plan(op, full);
      if (spec) return { backend: backend.name, spec };
    }
    throw new ToolError(
      'DEPENDENCY_MISSING',
      `No tool available to ${op} ${format} archives on ${this.kind}. Tried: ${backends.map((b) => b.name).join(', ') || 'none'}`,
      { platform: this.kind, format, operation: op, hint: this.archiveInstallHint(format) }
    );
  }

  /**
   * Pure Node.js zip/tar.gz (archive-cli.js) run with this server's own node
   * executable: Unicode-safe everywhere, no external tools needed.
   */
  protected builtinArchiveBackend(format: ArchiveFormat): ArchiveBackend {
    return {
      name: 'node (built-in)',
      plan: (op, p) => {
        const node = this.findExecutable(process.execPath);
        const script = builtinArchiverScript();
        if (!node || !script) return null;
        const target = op === 'create' ? p.source : op === 'extract' ? p.destination : undefined;
        return { file: node, args: [script, op, format, p.archive, ...(target ? [target] : [])] };
      },
    };
  }

  protected archiveInstallHint(format: ArchiveFormat): string {
    return format === 'zip' ? 'Install zip/unzip or python3' : 'Install tar';
  }

  private async runArchive(plan: ArchivePlan, runOptions?: RunOptions) {
    const result = await this.run(plan.spec, runOptions);
    if (result.exitCode !== 0) {
      const reason = result.timedOut
        ? 'timed out'
        : result.exitCode === null
          ? result.error ?? 'failed to start'
          : `exit code ${result.exitCode}`;
      throw new ToolError(
        'COMMAND_FAILED',
        `${plan.backend} failed (${reason})${result.stderr ? ': ' + result.stderr.trim() : ''}`,
        { platform: this.kind, backend: plan.backend }
      );
    }
    return result;
  }

  async createArchive(req: ArchiveCreateRequest, runOptions?: RunOptions) {
    const plan = this.planArchive('create', req.format, { source: req.source, archive: req.output });
    await mkdir(this.path.dirname(req.output), { recursive: true });
    // "create" always produces a fresh archive (zip would otherwise update in place)
    await rm(req.output, { force: true });
    await this.runArchive(plan, runOptions);
    return { backend: plan.backend };
  }

  async extractArchive(req: ArchiveExtractRequest, runOptions?: RunOptions) {
    const plan = this.planArchive('extract', req.format, {
      archive: req.archive,
      destination: req.destination,
    });
    await mkdir(req.destination, { recursive: true });
    await this.runArchive(plan, runOptions);
    return { backend: plan.backend };
  }

  private static parseEntries(stdout: string): string[] {
    return stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => l.replace(/\\/g, '/'));
  }

  async listArchive(req: ArchiveListRequest, runOptions?: RunOptions) {
    const plan = this.planArchive('list', req.format, { archive: req.archive });
    const result = await this.runArchive(plan, runOptions);
    return { backend: plan.backend, entries: BaseAdapter.parseEntries(result.stdout) };
  }

  async archiveEntryNames(req: ArchiveListRequest, runOptions?: RunOptions): Promise<string[]> {
    // Prefer the built-in lister: it reports names exactly as stored, whereas
    // e.g. BusyBox tar strips "../" when listing (but not consistently when extracting)
    const builtin = this.builtinArchiveBackend(req.format);
    const spec = builtin.plan('list', { source: '', archive: req.archive, destination: '' });
    if (!spec) return (await this.listArchive(req, runOptions)).entries;
    const result = await this.runArchive({ backend: builtin.name, spec }, runOptions);
    return BaseAdapter.parseEntries(result.stdout);
  }

  // ─── Screenshots ──────────────────────────────────────────

  /** Backends to try, in order. Empty = screen capture is not possible right now. */
  protected abstract screenshotBackends(): ScreenshotBackend[];

  /** Shown when no backend is usable. */
  protected screenshotInstallHint(): string {
    return 'No screen capture tool is available on this host';
  }

  /** Shown when the capture command ran but failed. */
  protected screenshotFailureHint(): string {
    return 'The server must run inside a logged-in desktop session to capture the screen';
  }

  planScreenshot(format: ScreenshotFormat, outputPath: string): ScreenshotPlan {
    const backends = this.screenshotBackends();
    for (const backend of backends) {
      const spec = backend.plan(format, outputPath);
      if (spec) {
        return {
          backend: backend.name,
          spec,
          finish: backend.finish && ((result) => backend.finish!(outputPath, result)),
        };
      }
    }
    throw new ToolError(
      'DEPENDENCY_MISSING',
      `No tool available to take a ${format} screenshot on ${this.kind}.${backends.length ? ` Tried: ${backends.map((b) => b.name).join(', ')}` : ''}`,
      { platform: this.kind, format, hint: this.screenshotInstallHint() }
    );
  }

  async captureScreen(format: ScreenshotFormat, outputPath: string, runOptions?: RunOptions) {
    const plan = this.planScreenshot(format, outputPath);
    await mkdir(this.path.dirname(outputPath), { recursive: true });
    await rm(outputPath, { force: true });
    const result = await this.run(plan.spec, runOptions);
    if (result.exitCode !== 0) {
      const reason = result.timedOut
        ? 'timed out'
        : result.exitCode === null
          ? result.error ?? 'failed to start'
          : `exit code ${result.exitCode}`;
      throw new ToolError(
        'COMMAND_FAILED',
        `${plan.backend} failed (${reason})${result.stderr ? ': ' + cleanPowerShellStderr(result.stderr) : ''}`,
        { platform: this.kind, backend: plan.backend, hint: this.screenshotFailureHint() }
      );
    }
    await plan.finish?.(result);
    let size = 0;
    try {
      size = (await stat(outputPath)).size;
    } catch {
      // handled below
    }
    if (size === 0) {
      throw new ToolError('COMMAND_FAILED', `${plan.backend} finished but did not produce a screenshot file`, {
        platform: this.kind,
        backend: plan.backend,
        hint: this.screenshotFailureHint(),
      });
    }
    return { backend: plan.backend };
  }

  // ─── Permissions & links ──────────────────────────────────

  async setPermissions(target: string, mode: string): Promise<PermissionResult> {
    await chmod(target, parseInt(mode, 8));
    const info = await stat(target);
    return {
      path: target,
      requestedMode: mode,
      effectiveMode: '0' + (info.mode & 0o7777).toString(8),
      model: this.permissionModel,
    };
  }

  async createSymlink(target: string, linkPath: string): Promise<{ type: string }> {
    await symlink(target, linkPath);
    return { type: 'symlink' };
  }

  // ─── Disk usage ───────────────────────────────────────────

  /** Device name and mount point containing `target`. */
  protected abstract describeFilesystem(
    target: string,
    runOptions?: RunOptions
  ): Promise<{ device: string; mountPoint: string }>;

  /** Total size in bytes of a file or directory tree, or null if not measurable in time. */
  protected async measurePathSize(target: string, runOptions?: RunOptions): Promise<number | null> {
    return walkSize(target, Date.now() + (runOptions?.timeout ?? 30_000));
  }

  async diskUsage(target: string, runOptions?: RunOptions): Promise<DiskUsage> {
    const fs = await statfs(target);
    const total = Number(fs.blocks) * Number(fs.bsize);
    const available = Number(fs.bavail) * Number(fs.bsize);
    const used = (Number(fs.blocks) - Number(fs.bfree)) * Number(fs.bsize);
    const pct = used + available > 0 ? Math.ceil((used / (used + available)) * 100) : 0;
    const [{ device, mountPoint }, sizeBytes] = await Promise.all([
      this.describeFilesystem(target, runOptions),
      this.measurePathSize(target, runOptions),
    ]);
    return {
      path: target,
      pathSize: sizeBytes === null ? 'unknown (timed out)' : formatBytes(sizeBytes),
      pathSizeBytes: sizeBytes,
      filesystem: {
        device,
        total: formatBytes(total),
        used: formatBytes(used),
        available: formatBytes(available),
        usePercent: `${pct}%`,
        mountPoint,
        totalBytes: total,
        usedBytes: used,
        availableBytes: available,
      },
    };
  }

  // ─── Capabilities ─────────────────────────────────────────

  protected symlinkSupport(): PlatformCapabilities['symlinks'] {
    return 'supported';
  }

  extraInfo(): Record<string, unknown> {
    return {};
  }

  clearCapabilityCache(): void {
    this.exeCache.clear();
    this.capabilitiesCache = undefined;
  }

  capabilities(options?: { refresh?: boolean }): PlatformCapabilities {
    if (options?.refresh) {
      this.clearCapabilityCache();
    } else if (this.capabilitiesCache) {
      return this.capabilitiesCache;
    }
    const shells: PlatformCapabilities['shells'] = {};
    for (const kind of this.supportedShellKinds()) {
      const exe = this.shellExecutable(kind);
      if (exe) shells[kind] = exe;
    }
    const archive = {} as PlatformCapabilities['archive'];
    for (const format of ARCHIVE_FORMATS) {
      archive[format] = { create: null, extract: null, list: null };
      for (const op of ['create', 'extract', 'list'] as const) {
        try {
          archive[format][op] = this.planArchive(op, format, {}).backend;
        } catch {
          archive[format][op] = null;
        }
      }
    }
    let screenshot: string | null = null;
    try {
      screenshot = this.planScreenshot('png', this.path.join(this.info.tmpDir, 'capability-probe.png')).backend;
    } catch {
      // no usable screen capture tool
    }
    const caps: PlatformCapabilities = {
      shells,
      archive,
      symlinks: this.symlinkSupport(),
      permissionModel: this.permissionModel,
      screenshot,
    };
    this.capabilitiesCache = caps;
    return caps;
  }
}

/** Recursively sum file sizes without following symlinks. Returns null past the deadline. */
export async function walkSize(target: string, deadline: number): Promise<number | null> {
  let total = 0;
  const stack = [target];
  while (stack.length) {
    if (Date.now() > deadline) return null;
    const current = stack.pop()!;
    let info;
    try {
      info = await lstat(current);
    } catch {
      continue;
    }
    if (info.isDirectory()) {
      try {
        for (const name of await readdir(current)) {
          stack.push(join(current, name));
        }
      } catch {
        // unreadable directory: skip
      }
    } else {
      total += info.size;
    }
  }
  return total;
}
