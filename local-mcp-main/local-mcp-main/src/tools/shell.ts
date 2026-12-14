import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { stat } from 'node:fs/promises';
import { errorResponse, textResponse } from '../safety.js';
import { ToolError } from '../errors.js';
import { SHELL_KINDS } from '../platform/types.js';
import { runOptions, type ToolContext } from '../context.js';

export function registerShellTools(server: McpServer, ctx: ToolContext): void {
  const { resolveExistingPath } = ctx.sandbox;

  // ─── run_command ─────────────────────────────────────────
  // Always registered with the same schema; when disabled it returns a DISABLED error.
  const { info } = ctx.adapter;
  const shellStatus = ctx.config.shellEnabled ? '' : ' (currently disabled on this server)';
  server.tool(
    'run_command',
    `Execute a shell command on the server host (${info.kind}: ${info.label}) and return stdout/stderr. Default shell here: '${info.defaultShell}'${shellStatus}; default cwd: ${info.homeDir}. Pick another with \`shell\`; unavailable shells fail with UNSUPPORTED_ON_PLATFORM or DEPENDENCY_MISSING. Commands run with the server process privileges and have a configurable timeout (default 30s). Returns a DISABLED error if the server was started with shell execution off.`,
    {
      command: z.string().describe('Command line to execute in the selected shell'),
      cwd: z.string().optional().describe('Working directory (defaults to the home directory)'),
      timeout: z.number().int().min(1000).max(120000).optional().describe('Timeout in ms (default 30000, max 120000)'),
      shell: z
        .enum(SHELL_KINDS)
        .optional()
        .default('default')
        .describe("Shell to use: 'default' (bash on macOS/Linux/WSL, powershell on Windows), bash, sh, zsh, powershell, pwsh, cmd"),
    },
    { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    async ({ command, cwd, timeout, shell }) => {
      try {
        if (!ctx.config.shellEnabled) {
          throw new ToolError(
            'DISABLED',
            'Shell command execution is disabled. Set MCP_ENABLE_SHELL=true (or pass --enable-shell) to enable.',
            { platform: ctx.adapter.kind }
          );
        }

        const workDir = cwd ? await resolveExistingPath(cwd) : ctx.adapter.info.homeDir;
        if (cwd && !(await stat(workDir)).isDirectory()) {
          throw new ToolError('INVALID_ARGUMENT', `cwd is not a directory: ${workDir}`);
        }
        const spec = ctx.adapter.buildShellCommand(command, shell, workDir);
        const limits = runOptions(ctx, timeout);
        const result = await ctx.adapter.run(spec, { ...limits, cwd: workDir });
        const streams = (labelStdout: boolean) =>
          [
            result.stdout ? (labelStdout ? `\n--- stdout ---\n${result.stdout}` : result.stdout) : '',
            result.stderr ? `${result.stdout || labelStdout ? '\n' : ''}--- stderr ---\n${result.stderr}` : '',
          ].join('');

        if (result.truncated) {
          // Not a failure of the command itself: return what fits, clearly marked
          return textResponse(
            `${streams(false)}\n[output truncated: exceeded the ${limits.maxBuffer} byte limit (--max-output); the command was stopped]`
          );
        }

        if (result.exitCode === 0) {
          return textResponse(streams(false) || '(no output)');
        }

        const status = result.timedOut
          ? `Command timed out after ${limits.timeout}ms`
          : result.exitCode !== null
            ? `Command exited with code ${result.exitCode}`
            : `Command failed${result.signal ? ` (signal ${result.signal})` : ''}${result.error ? `: ${result.error}` : ''}`;
        return {
          content: [{ type: 'text' as const, text: `Error [COMMAND_FAILED]: ${status}${streams(true)}` }],
          structuredContent: {
            error: {
              code: 'COMMAND_FAILED',
              message: status,
              platform: ctx.adapter.kind,
              exitCode: result.exitCode,
              signal: result.signal,
              timedOut: result.timedOut,
            },
          },
          isError: true,
        };
      } catch (err) {
        return errorResponse(err);
      }
    }
  );
}
