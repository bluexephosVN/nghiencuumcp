import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { readFile, stat, lstat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { errorResponse, textResponse, jsonResponse, MAX_READ_SIZE } from '../safety.js';
import { formatBytes } from '../platform/base.js';
import { ToolError, toToolError } from '../errors.js';
import { countLines, forEachLine, numbered, splitText } from '../text.js';
import { IMAGE_MIME_TYPES, MAX_IMAGE_SIZE, detectImageMime } from '../image.js';
import type { ToolContext } from '../context.js';

/** Require a regular file (directories → INVALID_ARGUMENT instead of a raw EISDIR). */
async function statFile(resolved: string) {
  const info = await stat(resolved);
  if (info.isDirectory()) throw new ToolError('INVALID_ARGUMENT', `${resolved} is a directory, not a file`);
  return info;
}

export function registerFileReadTools(server: McpServer, ctx: ToolContext): void {
  const { resolveExistingPath } = ctx.sandbox;

  // ─── read_file ───────────────────────────────────────────
  server.tool(
    'read_file',
    'Read the text content of a file. Supports reading the entire file or a specific line range. For large files, use line_start/line_end to read a portion.',
    {
      path: z.string().describe('Absolute file path to read'),
      line_start: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe('Start line number (1-indexed, inclusive)'),
      line_end: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe('End line number (1-indexed, inclusive)'),
      encoding: z
        .enum(['utf-8', 'ascii', 'base64', 'hex', 'latin1'])
        .optional()
        .default('utf-8')
        .describe('File encoding'),
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async ({ path: filePath, line_start, line_end, encoding }) => {
      try {
        const resolved = await resolveExistingPath(filePath);
        const info = await statFile(resolved);
        const ranged = line_start !== undefined || line_end !== undefined;
        if (ranged && line_start !== undefined && line_end !== undefined && line_start > line_end) {
          throw new ToolError('INVALID_ARGUMENT', `line_start (${line_start}) must be <= line_end (${line_end})`);
        }

        if (ranged && encoding === 'utf-8') {
          // Streamed, so line ranges also work on files above the size limit
          const start = line_start ?? 1;
          const end = line_end ?? Infinity;
          const selected: string[] = [];
          const total = await forEachLine(
            resolved,
            (line, i) => {
              if (i + 1 >= start && i + 1 <= end) selected.push(line);
            },
            end
          );
          return textResponse(`Lines ${start}-${Math.min(end, total)} of ${total}:\n` + numbered(selected, start));
        }

        if (info.size > MAX_READ_SIZE) {
          throw new ToolError(
            'INVALID_ARGUMENT',
            `File is too large (${(info.size / 1024 / 1024).toFixed(1)}MB). Max: ${MAX_READ_SIZE / 1024 / 1024}MB. Use line_start/line_end to read a portion.`,
            { size: info.size, maxSize: MAX_READ_SIZE }
          );
        }

        const content = await readFile(resolved, encoding as BufferEncoding);

        if (ranged) {
          const { lines } = splitText(content);
          const start = line_start ?? 1;
          const end = Math.min(line_end ?? lines.length, lines.length);
          return textResponse(`Lines ${start}-${end} of ${lines.length}:\n` + numbered(lines.slice(start - 1, end), start));
        }

        return textResponse(content);
      } catch (err) {
        return errorResponse(err);
      }
    }
  );

  // ─── read_image ──────────────────────────────────────────
  server.tool(
    'read_image',
    'Read an image file (PNG, JPEG, GIF or WebP, max 5MB) and return it as an image the model can see, e.g. a screenshot. The format is detected from the file contents, not the extension. Use read_file for text; use this tool for pictures.',
    {
      path: z.string().describe('Absolute path of the image file'),
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async ({ path: filePath }) => {
      try {
        const resolved = await resolveExistingPath(filePath);
        const info = await statFile(resolved);
        if (info.size > MAX_IMAGE_SIZE) {
          throw new ToolError(
            'INVALID_ARGUMENT',
            `Image is too large (${formatBytes(info.size)}). Max: ${formatBytes(MAX_IMAGE_SIZE)}.`,
            { size: info.size, maxSize: MAX_IMAGE_SIZE, hint: 'Resize or compress the image first (e.g. with run_command).' }
          );
        }

        const data = await readFile(resolved);
        const mimeType = detectImageMime(data);
        if (!mimeType) {
          throw new ToolError(
            'INVALID_ARGUMENT',
            `${resolved} is not a supported image (supported: ${IMAGE_MIME_TYPES.join(', ')}).`,
            { hint: 'Use read_file for text files.' }
          );
        }

        return {
          content: [
            // adapter.path: C:\x\shot.png must split on "\" on Windows adapters
            { type: 'text' as const, text: `${ctx.adapter.path.basename(resolved)} (${mimeType}, ${formatBytes(data.length)})` },
            { type: 'image' as const, data: data.toString('base64'), mimeType },
          ],
        };
      } catch (err) {
        return errorResponse(err);
      }
    }
  );

  // ─── file_info ───────────────────────────────────────────
  server.tool(
    'file_info',
    'Get detailed metadata about a file or directory: size, permissions, type, timestamps, MIME type, and line count.',
    {
      path: z.string().describe('Absolute path to inspect'),
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async ({ path: targetPath }) => {
      try {
        const resolved = await resolveExistingPath(targetPath);
        const info = await lstat(resolved).then((l) => (l.isSymbolicLink() ? stat(resolved) : l));

        const result: Record<string, unknown> = {
          path: resolved,
          name: basename(resolved),
          type: info.isDirectory()
            ? 'directory'
            : info.isSymbolicLink()
              ? 'symlink'
              : info.isFile()
                ? 'file'
                : 'other',
          size: info.size,
          sizeHuman: formatBytes(info.size),
          permissions: {
            octal: '0' + (info.mode & 0o777).toString(8),
            readable: info.mode & 0o444 ? true : false,
            writable: info.mode & 0o222 ? true : false,
            executable: info.mode & 0o111 ? true : false,
            model: ctx.adapter.permissionModel,
          },
          created: info.birthtime.toISOString(),
          modified: info.mtime.toISOString(),
          accessed: info.atime.toISOString(),
          changed: info.ctime.toISOString(),
          uid: info.uid,
          gid: info.gid,
          inode: info.ino,
        };

        if (info.isFile()) {
          result.extension = extname(resolved);
          // Try to count lines for text files
          if (info.size < MAX_READ_SIZE && info.size > 0) {
            try {
              result.lineCount = await countLines(resolved);
            } catch {
              // Binary file or encoding issue
            }
          }
        }

        return jsonResponse(result);
      } catch (err) {
        return errorResponse(err);
      }
    }
  );

  // ─── read_multiple_files ─────────────────────────────────
  server.tool(
    'read_multiple_files',
    'Read the content of multiple files at once. Returns a map of file path to content (or error).',
    {
      paths: z
        .array(z.string())
        .min(1)
        .max(20)
        .describe('Array of absolute file paths to read (max 20)'),
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async ({ paths }) => {
      try {
        type Entry = { content?: string; error?: string; code?: string };
        // Read concurrently; the result keeps the order of `paths`
        const entries = await Promise.all(
          paths.map(async (filePath): Promise<Entry> => {
            try {
              const resolved = await resolveExistingPath(filePath);
              const info = await statFile(resolved);
              if (info.size > MAX_READ_SIZE) {
                throw new ToolError('INVALID_ARGUMENT', `File too large: ${formatBytes(info.size)}`);
              }
              return { content: await readFile(resolved, 'utf-8') };
            } catch (err) {
              const toolError = toToolError(err);
              return { error: toolError.message, code: toolError.code };
            }
          })
        );
        const results: Record<string, Entry> = {};
        paths.forEach((filePath, i) => {
          results[filePath] = entries[i];
        });

        return jsonResponse(results);
      } catch (err) {
        return errorResponse(err);
      }
    }
  );

  // ─── head_file ───────────────────────────────────────────
  server.tool(
    'head_file',
    'Read the first N lines of a file (like the `head` command).',
    {
      path: z.string().describe('Absolute file path'),
      lines: z
        .number()
        .int()
        .min(1)
        .max(1000)
        .optional()
        .default(20)
        .describe('Number of lines to read from the beginning (default 20)'),
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async ({ path: filePath, lines }) => {
      try {
        const resolved = await resolveExistingPath(filePath);
        await statFile(resolved);
        const selected: string[] = [];
        const total = await forEachLine(
          resolved,
          (line, i) => {
            if (i < lines) selected.push(line);
          },
          lines
        );
        return textResponse(`First ${selected.length} of ${total} lines:\n` + numbered(selected, 1));
      } catch (err) {
        return errorResponse(err);
      }
    }
  );

  // ─── tail_file ───────────────────────────────────────────
  server.tool(
    'tail_file',
    'Read the last N lines of a file (like the `tail` command).',
    {
      path: z.string().describe('Absolute file path'),
      lines: z
        .number()
        .int()
        .min(1)
        .max(1000)
        .optional()
        .default(20)
        .describe('Number of lines to read from the end (default 20)'),
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async ({ path: filePath, lines }) => {
      try {
        const resolved = await resolveExistingPath(filePath);
        await statFile(resolved);
        // Fixed-size ring buffer: no O(n) shift() per line on big logs
        const ring: string[] = new Array(lines);
        const total = await forEachLine(resolved, (line, i) => {
          ring[i % lines] = line;
        });
        const count = Math.min(total, lines);
        const last = Array.from({ length: count }, (_, k) => ring[(total - count + k) % lines]);
        return textResponse(`Last ${count} of ${total} lines:\n` + numbered(last, total - count + 1));
      } catch (err) {
        return errorResponse(err);
      }
    }
  );
}
