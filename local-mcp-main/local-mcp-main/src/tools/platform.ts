import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { errorResponse, jsonResponse } from '../safety.js';
import { SERVER_NAME, SERVER_VERSION } from '../version.js';
import { buildHostSummary } from '../server.js';
import type { ToolContext } from '../context.js';

export function registerPlatformTools(server: McpServer, ctx: ToolContext): void {
  // --- get_platform_info ---
  server.tool(
    'get_platform_info',
    `Describe the environment this server runs on: platform kind (macos | linux | wsl | windows), OS/distro version, architecture, path conventions, default shell, available shells and archive tools, permission model, allowed roots and server settings. [${buildHostSummary(ctx)}]. Basic host details are already summarized above; call this only if you need full capabilities/limits or pass refresh=true after installing new tools.`,
    {
      refresh: z
        .boolean()
        .optional()
        .describe('Re-probe PATH and host capabilities instead of returning the cached result (default false)'),
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async ({ refresh }) => {
      try {
        const { adapter, config } = ctx;
        return jsonResponse({
          platform: adapter.info,
          capabilities: adapter.capabilities({ refresh }),
          ...adapter.extraInfo(),
          server: {
            name: SERVER_NAME,
            version: SERVER_VERSION,
            transport: config.transport,
            allowedRoots: config.allowedRoots,
            shellEnabled: config.shellEnabled,
            screenshotEnabled: config.screenshotEnabled,
            commandTimeoutMs: config.commandTimeout,
            maxOutputBytes: config.maxOutput,
          },
        });
      } catch (err) {
        return errorResponse(err);
      }
    }
  );
}
