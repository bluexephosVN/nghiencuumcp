import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createToolContext, type ToolContext, type ToolContextOptions } from './context.js';
import { SERVER_NAME, SERVER_VERSION } from './version.js';
import { instrumentTransport, isRequestLoggingEnabled } from './request-log.js';
import { registerDirectoryTools } from './tools/directory.js';
import { registerFileReadTools } from './tools/file-read.js';
import { registerFileWriteTools } from './tools/file-write.js';
import { registerFileOpsTools } from './tools/file-ops.js';
import { registerSearchTools } from './tools/search.js';
import { registerPermissionsTools } from './tools/permissions.js';
import { registerArchiveTools } from './tools/archive.js';
import { registerSystemTools } from './tools/system.js';
import { registerShellTools } from './tools/shell.js';
import { registerPlatformTools } from './tools/platform.js';
import { registerScreenshotTools } from './tools/screenshot.js';

const instructionsCache = new WeakMap<ToolContext, string>();
const hostSummaryCache = new WeakMap<ToolContext, string>();

/**
 * Compact one-line host summary embedded into core tool descriptions (tools/list)
 * so web clients that ignore initialize.instructions still know the host OS,
 * default shell, path conventions and allowed roots without an extra round trip.
 */
export function buildHostSummary(ctx: ToolContext): string {
  const cached = hostSummaryCache.get(ctx);
  if (cached) return cached;
  const { info } = ctx.adapter;
  const shell = ctx.config.shellEnabled ? info.defaultShell : `${info.defaultShell} (disabled)`;
  const summary =
    `Host: ${info.kind} (${info.label}) | sep: "${info.pathSeparator}" | defaultShell: ${shell} | ` +
    `home: ${info.homeDir} | roots: ${ctx.config.allowedRoots.join(', ')}`;
  hostSummaryCache.set(ctx, summary);
  return summary;
}

/** Server instructions sent in the initialize result, describing the host. */
export function buildInstructions(ctx: ToolContext): string {
  const cached = instructionsCache.get(ctx);
  if (cached) return cached;
  const { info } = ctx.adapter;
  const pathHints: Record<string, string> = {
    macos: 'POSIX paths (/Users/...). "~" expands to the home directory.',
    linux: 'POSIX paths (/home/...). "~" expands to the home directory.',
    wsl: `POSIX paths; Windows paths like C:\\Users\\me are accepted and mapped to ${info.wsl?.mountRoot ?? '/mnt/'}c/Users/me. "~" expands to the Linux home directory.`,
    windows: 'Windows paths (C:\\Users\\...); forward slashes and /c/... or /mnt/c/... style drive paths are accepted. Paths are case-insensitive. "~" expands to the user profile.',
  };
  const built = [
    `This server exposes the local filesystem, shell and system tools of the machine it runs on.`,
    `Host platform: ${info.kind} — ${info.label}.`,
    `Paths: ${pathHints[info.kind]} Path separator: "${info.pathSeparator}".`,
    `Allowed roots (all paths must be inside one): ${ctx.config.allowedRoots.join(', ')}.`,
    ctx.config.shellEnabled
      ? `run_command default shell: ${info.defaultShell}.`
      : 'run_command is disabled on this server.',
    `The tool list is identical on every platform; operations the host cannot perform fail with a structured error code (e.g. UNSUPPORTED_ON_PLATFORM, DEPENDENCY_MISSING). Call get_platform_info for full details.`,
  ].join('\n');
  instructionsCache.set(ctx, built);
  return built;
}

/**
 * Create and configure a new MCP server with all tools registered.
 * Pass `adapter` / `config` to override platform detection or configuration.
 */
export function createMcpServer(options: ToolContextOptions | ToolContext = {}): McpServer {
  const ctx: ToolContext =
    'sandbox' in options && options.sandbox ? (options as ToolContext) : createToolContext(options);

  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { instructions: buildInstructions(ctx) }
  );

  // Register all tool groups (same names & schemas on every platform)
  registerDirectoryTools(server, ctx);
  registerFileReadTools(server, ctx);
  registerFileWriteTools(server, ctx);
  registerFileOpsTools(server, ctx);
  registerSearchTools(server, ctx);
  registerPermissionsTools(server, ctx);
  registerArchiveTools(server, ctx);
  registerSystemTools(server, ctx);
  registerShellTools(server, ctx);
  registerScreenshotTools(server, ctx);
  registerPlatformTools(server, ctx);

  // Log every JSON-RPC request (tool name, arguments, duration, result) once a transport
  // is attached. MCP_LOG_REQUESTS=false turns it off.
  if (isRequestLoggingEnabled()) {
    const connect = server.connect.bind(server);
    server.connect = async (transport) => {
      await connect(transport);
      instrumentTransport(transport);
    };
  }

  return server;
}
