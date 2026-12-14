import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { readFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { hostname, platform, arch, release, cpus, totalmem, freemem, userInfo } from 'node:os';
import { errorResponse, textResponse, jsonResponse, MAX_READ_SIZE } from '../safety.js';
import { formatBytes } from '../platform/base.js';
import { unifiedDiff } from '../diff.js';
import { runOptions, type ToolContext } from '../context.js';

interface StaticSystemInfo {
  hostname: string;
  platform: NodeJS.Platform;
  arch: string;
  release: string;
  cpus: number;
  cpuModel: string | undefined;
  totalMemory: string;
  user: string | undefined;
  userShell: string | null | undefined;
  nodeVersion: string;
}

let cachedStaticSystemInfo: StaticSystemInfo | undefined;

function getStaticSystemInfo(): StaticSystemInfo {
  if (cachedStaticSystemInfo) return cachedStaticSystemInfo;
  let username: string | undefined;
  let userShell: string | null | undefined;
  try {
    const user = userInfo();
    username = user.username;
    userShell = user.shell;
  } catch {
    // userInfo() throws when the user has no passwd entry (some containers)
  }
  const cpuList = cpus();
  cachedStaticSystemInfo = {
    hostname: hostname(),
    platform: platform(),
    arch: arch(),
    release: release(),
    cpus: cpuList.length,
    cpuModel: cpuList[0]?.model,
    totalMemory: formatBytes(totalmem()),
    user: username,
    userShell,
    nodeVersion: process.version,
  };
  return cachedStaticSystemInfo;
}

export function registerSystemTools(server: McpServer, ctx: ToolContext): void {
  const { resolveExistingPath } = ctx.sandbox;
  const { info } = ctx.adapter;

  // --- system_info ---
  server.tool(
    'system_info',
    'Get system information: OS, hostname, architecture, CPU, memory, user, home directory. See get_platform_info for platform kind (macos/linux/wsl/windows) and capabilities.',
    {},
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async () => {
      try {
        const s = getStaticSystemInfo();
        return jsonResponse({
          hostname: s.hostname,
          platform: s.platform,
          platformKind: info.kind,
          platformLabel: info.label,
          arch: s.arch,
          release: s.release,
          osVersion: info.osVersion,
          cpus: s.cpus,
          cpuModel: s.cpuModel,
          totalMemory: s.totalMemory,
          freeMemory: formatBytes(freemem()),
          user: s.user,
          homeDir: info.homeDir,
          shell: s.userShell ?? info.userShell ?? null,
          defaultCommandShell: info.defaultShell,
          nodeVersion: s.nodeVersion,
        });
      } catch (err) {
        return errorResponse(err);
      }
    }
  );

  // ─── disk_usage ──────────────────────────────────────────
  server.tool(
    'disk_usage',
    'Get disk space usage for a path: filesystem totals plus the size of the file/directory (like `df` and `du`).',
    {
      path: z.string().describe('Absolute path to check disk usage for'),
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async ({ path: targetPath }) => {
      try {
        const resolved = await resolveExistingPath(targetPath);
        return jsonResponse(await ctx.adapter.diskUsage(resolved, runOptions(ctx)));
      } catch (err) {
        return errorResponse(err);
      }
    }
  );

  // ─── file_checksum ───────────────────────────────────────
  server.tool(
    'file_checksum',
    'Calculate a checksum/hash of a file (MD5 or SHA-256).',
    {
      path: z.string().describe('Absolute path of the file'),
      algorithm: z.enum(['md5', 'sha256']).optional().default('sha256').describe('Hash algorithm'),
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async ({ path: filePath, algorithm }) => {
      try {
        const resolved = await resolveExistingPath(filePath);
        const fileInfo = await stat(resolved);

        if (fileInfo.isDirectory()) {
          return errorResponse('Cannot compute checksum of a directory');
        }
        // Streamed: any file size
        const hasher = createHash(algorithm);
        for await (const chunk of createReadStream(resolved)) hasher.update(chunk);
        const hash = hasher.digest('hex');

        return jsonResponse({
          path: resolved,
          algorithm,
          hash,
          size: fileInfo.size,
        });
      } catch (err) {
        return errorResponse(err);
      }
    }
  );

  // ─── diff_files ──────────────────────────────────────────
  server.tool(
    'diff_files',
    'Compare two files and show the differences (unified diff format).',
    {
      file_a: z.string().describe('Absolute path of the first file'),
      file_b: z.string().describe('Absolute path of the second file'),
      context_lines: z.number().int().min(0).max(10).optional().default(3).describe('Number of context lines around each difference'),
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async ({ file_a, file_b, context_lines }) => {
      try {
        const resolvedA = await resolveExistingPath(file_a);
        const resolvedB = await resolveExistingPath(file_b);

        for (const p of [resolvedA, resolvedB]) {
          const s = await stat(p);
          if (s.isDirectory()) return errorResponse(`${p} is a directory`);
          if (s.size > MAX_READ_SIZE) return errorResponse(`File too large to diff: ${p} (${formatBytes(s.size)})`);
        }

        const [a, b] = await Promise.all([readFile(resolvedA, 'utf-8'), readFile(resolvedB, 'utf-8')]);
        if (a !== b && a.replace(/\r\n/g, '\n') === b.replace(/\r\n/g, '\n')) {
          const style = (t: string) => (t.includes('\r\n') ? (/(^|[^\r])\n/.test(t) ? 'mixed' : 'CRLF') : 'LF');
          return textResponse(
            `Files differ only in line endings (${resolvedA}: ${style(a)}, ${resolvedB}: ${style(b)}).`
          );
        }
        const diff = unifiedDiff(a, b, resolvedA, resolvedB, context_lines);
        return textResponse(diff ?? 'Files are identical.');
      } catch (err) {
        return errorResponse(err);
      }
    }
  );

  // ─── get_env_var ─────────────────────────────────────────
  server.tool(
    'get_env_var',
    'Read an environment variable from the server process (names are case-insensitive on Windows).',
    {
      name: z.string().describe('Name of the environment variable'),
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async ({ name }) => {
      try {
        // process.env is case-insensitive on Windows already
        const value = process.env[name];
        if (value === undefined) {
          return jsonResponse({ name, exists: false, value: null });
        }
        return jsonResponse({ name, exists: true, value });
      } catch (err) {
        return errorResponse(err);
      }
    }
  );
}
