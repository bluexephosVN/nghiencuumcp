import { parseArgs } from 'node:util';
import type { PlatformAdapter } from './platform/types.js';

export type TransportKind = 'stdio' | 'http';

export interface ServerConfig {
  transport: TransportKind;
  /** HTTP only */
  port: number;
  /** HTTP only; defaults to loopback. Use 0.0.0.0 / :: to listen on all interfaces. */
  host: string;
  /** HTTP only; Bearer token. undefined = auth disabled */
  apiKey?: string;
  /** HTTP only; key accepted as `?key=` query param (MCP_URL_API_KEY). undefined = not accepted */
  urlApiKey?: string;
  /** HTTP only; explicitly disable all auth (for testing/development) */
  noAuth?: boolean;
  /** HTTP only; serve HTTPS directly when both are set */
  tlsCert?: string;
  tlsKey?: string;
  allowedRoots: string[];
  /** Paths that are explicitly denied/blocked even if within allowed roots */
  deniedPaths: string[];
  shellEnabled: boolean;
  /** `screenshot` tool; when false it stays listed but returns DISABLED */
  screenshotEnabled: boolean;
  commandTimeout: number;
  maxOutput: number;
  /** Idle PowerShell processes kept ready for run_command (Windows only; 0 = off) */
  shellPrewarm: number;
  /** HTTP only; Streamable HTTP sessions idle longer than this (ms) are closed. 0 = never */
  sessionIdleTimeout: number;
  /** HTTP only; answer POSTs with a single JSON body instead of an SSE stream */
  jsonResponse: boolean;
}

export const DEFAULT_PORT = 8123;
export const DEFAULT_COMMAND_TIMEOUT = 30_000;
export const DEFAULT_MAX_OUTPUT = 1024 * 1024;
export const DEFAULT_SHELL_PREWARM = 1;
export const DEFAULT_SESSION_IDLE_TIMEOUT = 4 * 60 * 60_000;

export const HELP_TEXT = `local-mcp-server — local filesystem / shell / system MCP server

Usage:
  local-mcp-server [options] [allowed-root ...]

Transport:
  --transport <stdio|http>   Transport to serve (env MCP_TRANSPORT, default: http)
  --stdio                    Shorthand for --transport stdio (Claude Desktop, Cursor, Gemini CLI...)
  --http                     Shorthand for --transport http (ChatGPT connectors, remote clients)

HTTP options:
  --port <n>                 Port (env PORT or MCP_PORT, default ${DEFAULT_PORT}; 0 = random)
  --host <addr>              Bind address (env MCP_HOST, default: 127.0.0.1)
  --api-key <token>          Require "Authorization: Bearer <token>" (env MCP_API_KEY)
                             MCP_URL_API_KEY additionally accepts "?key=<token>" in the URL (for Gemini web)
  --no-auth                  Disable all authentication (env MCP_NO_AUTH=true, for testing only)
  --tls-cert <file>          Serve HTTPS with this PEM certificate (env MCP_TLS_CERT)
  --tls-key <file>           PEM private key for --tls-cert (env MCP_TLS_KEY)
  --json-response            Reply to POST /mcp with plain JSON instead of an SSE stream
                             (env MCP_JSON_RESPONSE=true; for proxies that buffer SSE; no progress notifications)
  --session-idle-timeout <ms> Close Streamable HTTP sessions idle this long
                             (env MCP_SESSION_IDLE_TIMEOUT, default ${DEFAULT_SESSION_IDLE_TIMEOUT}; 0 = never)

Sandbox & limits:
  --allowed-roots <a,b>      Comma/semicolon separated allowed roots (env MCP_ALLOWED_ROOTS, default: home dir)
  --root <dir>               Add an allowed root (repeatable). Positional args are roots too.
  --deny <dir>               Explicitly deny/block a path (repeatable, env MCP_DENY_PATHS)
  --enable-shell             Enable run_command (env MCP_ENABLE_SHELL=true, default)
  --disable-shell            Disable run_command (env MCP_ENABLE_SHELL=false)
  --enable-screenshot        Enable the screenshot tool (env MCP_ENABLE_SCREENSHOT=true, default)
  --disable-screenshot       Disable the screenshot tool (env MCP_ENABLE_SCREENSHOT=false)
  --command-timeout <ms>     Command timeout (env MCP_COMMAND_TIMEOUT, default ${DEFAULT_COMMAND_TIMEOUT})
  --max-output <bytes>       Max command output (env MCP_MAX_OUTPUT, default ${DEFAULT_MAX_OUTPUT})
  --shell-prewarm <n>        PowerShell processes kept ready for run_command, Windows only
                             (env MCP_SHELL_PREWARM, default ${DEFAULT_SHELL_PREWARM}; 0 = off)

Other:
  --env-file <file>          Load environment variables from a file (HTTP mode also auto-loads ./.env)
  -h, --help                 Show this help
  -v, --version              Show version
`;

export interface CliArgs {
  values: {
    transport?: string;
    stdio?: boolean;
    http?: boolean;
    port?: string;
    host?: string;
    'api-key'?: string;
    'no-auth'?: boolean;
    'tls-cert'?: string;
    'tls-key'?: string;
    'allowed-roots'?: string;
    root?: string[];
    deny?: string[];
    'enable-shell'?: boolean;
    'disable-shell'?: boolean;
    'enable-screenshot'?: boolean;
    'disable-screenshot'?: boolean;
    'command-timeout'?: string;
    'max-output'?: string;
    'shell-prewarm'?: string;
    'session-idle-timeout'?: string;
    'json-response'?: boolean;
    'env-file'?: string;
    help?: boolean;
    version?: boolean;
  };
  positionals: string[];
}

export function parseCliArgs(argv: string[]): CliArgs {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      transport: { type: 'string', short: 't' },
      stdio: { type: 'boolean' },
      http: { type: 'boolean' },
      port: { type: 'string', short: 'p' },
      host: { type: 'string' },
      'api-key': { type: 'string' },
      'no-auth': { type: 'boolean' },
      'tls-cert': { type: 'string' },
      'tls-key': { type: 'string' },
      'allowed-roots': { type: 'string' },
      root: { type: 'string', multiple: true },
      deny: { type: 'string', multiple: true },
      'enable-shell': { type: 'boolean' },
      'disable-shell': { type: 'boolean' },
      'enable-screenshot': { type: 'boolean' },
      'disable-screenshot': { type: 'boolean' },
      'command-timeout': { type: 'string' },
      'max-output': { type: 'string' },
      'shell-prewarm': { type: 'string' },
      'session-idle-timeout': { type: 'string' },
      'json-response': { type: 'boolean' },
      'env-file': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });
  return { values: values as CliArgs['values'], positionals };
}

function parseIntStrict(value: string, name: string, min: number): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min) {
    throw new Error(`Invalid ${name}: '${value}' (expected an integer >= ${min})`);
  }
  return n;
}

function parseBool(value: string | undefined): boolean | undefined {
  if (value === undefined || value === '') return undefined;
  return !['false', '0', 'no', 'off'].includes(value.trim().toLowerCase());
}

/** Resolve which transport to use from CLI args + env (before any .env loading). */
export function resolveTransport(args: CliArgs, env: Record<string, string | undefined>): TransportKind {
  if (args.values.stdio && args.values.http) throw new Error('--stdio and --http are mutually exclusive');
  const raw = args.values.stdio
    ? 'stdio'
    : args.values.http
      ? 'http'
      : (args.values.transport ?? env.MCP_TRANSPORT ?? 'http');
  const t = raw.trim().toLowerCase();
  if (t === 'stdio') return 'stdio';
  if (t === 'http' || t === 'sse' || t === 'streamable-http') return 'http';
  throw new Error(`Invalid transport '${raw}' (expected stdio or http)`);
}

/**
 * Build the server configuration. Precedence: CLI flags > environment > defaults.
 */
export function loadConfig(
  args: CliArgs,
  env: Record<string, string | undefined>,
  adapter: PlatformAdapter
): ServerConfig {
  const v = args.values;
  const transport = resolveTransport(args, env);

  const portRaw = v.port ?? env.MCP_PORT ?? env.PORT;
  const port = portRaw ? parseIntStrict(portRaw, 'port', 0) : DEFAULT_PORT;

  const rootInputs: string[] = [...(v.root ?? []), ...args.positionals];
  const rootsList = v['allowed-roots'] ?? (rootInputs.length ? undefined : env.MCP_ALLOWED_ROOTS);
  if (rootsList) rootInputs.unshift(...rootsList.split(/[,;]/));
  const cleaned = rootInputs.map((r) => r.trim()).filter(Boolean);
  const allowedRoots = (cleaned.length ? cleaned : [adapter.info.homeDir]).map((r) =>
    adapter.path.resolve(adapter.normalizeInputPath(r))
  );

  if (v['enable-shell'] && v['disable-shell']) {
    throw new Error('--enable-shell and --disable-shell are mutually exclusive');
  }
  const shellEnabled = v['disable-shell']
    ? false
    : v['enable-shell']
      ? true
      : (parseBool(env.MCP_ENABLE_SHELL) ?? true);

  if (v['enable-screenshot'] && v['disable-screenshot']) {
    throw new Error('--enable-screenshot and --disable-screenshot are mutually exclusive');
  }
  const screenshotEnabled = v['disable-screenshot']
    ? false
    : v['enable-screenshot']
      ? true
      : (parseBool(env.MCP_ENABLE_SCREENSHOT) ?? true);

  const timeoutRaw = v['command-timeout'] ?? env.MCP_COMMAND_TIMEOUT;
  const prewarmRaw = v['shell-prewarm'] ?? (env.MCP_SHELL_PREWARM || undefined);
  const idleRaw = v['session-idle-timeout'] ?? (env.MCP_SESSION_IDLE_TIMEOUT || undefined);
  const maxOutputRaw = v['max-output'] ?? env.MCP_MAX_OUTPUT;

  const tlsCert = v['tls-cert'] ?? (env.MCP_TLS_CERT || undefined);
  const tlsKey = v['tls-key'] ?? (env.MCP_TLS_KEY || undefined);
  if (Boolean(tlsCert) !== Boolean(tlsKey)) {
    throw new Error('Both --tls-cert and --tls-key (MCP_TLS_CERT / MCP_TLS_KEY) must be set for HTTPS');
  }

  const noAuth = v['no-auth'] ?? (parseBool(env.MCP_NO_AUTH) ?? false);

  // Parse denied paths from CLI and env
  const denyInputs: string[] = [...(v.deny ?? [])];
  const denyListEnv = env.MCP_DENY_PATHS;
  if (denyListEnv) denyInputs.unshift(...denyListEnv.split(/[,;]/));
  const deniedPaths = denyInputs.map((d) => d.trim()).filter(Boolean).map((d) =>
    adapter.path.resolve(adapter.normalizeInputPath(d))
  );

  return {
    transport,
    port,
    host: v.host ?? (env.MCP_HOST || '127.0.0.1'),
    apiKey: noAuth ? undefined : (v['api-key'] ?? (env.MCP_API_KEY || undefined)),
    urlApiKey: noAuth ? undefined : (env.MCP_URL_API_KEY || undefined),
    noAuth,
    tlsCert,
    tlsKey,
    allowedRoots: [...new Set(allowedRoots)],
    deniedPaths: [...new Set(deniedPaths)],
    shellEnabled,
    screenshotEnabled,
    commandTimeout: timeoutRaw ? parseIntStrict(timeoutRaw, 'command timeout', 1) : DEFAULT_COMMAND_TIMEOUT,
    maxOutput: maxOutputRaw ? parseIntStrict(maxOutputRaw, 'max output', 1) : DEFAULT_MAX_OUTPUT,
    shellPrewarm: prewarmRaw ? parseIntStrict(prewarmRaw, 'shell prewarm', 0) : DEFAULT_SHELL_PREWARM,
    sessionIdleTimeout: idleRaw ? parseIntStrict(idleRaw, 'session idle timeout', 0) : DEFAULT_SESSION_IDLE_TIMEOUT,
    jsonResponse: v['json-response'] ?? (parseBool(env.MCP_JSON_RESPONSE) ?? false),
  };
}
