import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { errorResponse, jsonResponse, MAX_READ_SIZE } from '../safety.js';
import { splitText } from '../text.js';
import { requireDirectory } from './directory.js';
import type { ToolContext } from '../context.js';

/**
 * Glob-like name pattern → anchored, case-insensitive regex.
 * `*` any characters, `?` one character, `{a,b}` alternatives.
 */
export function globToRegExp(pattern: string): RegExp {
  let out = '';
  let depth = 0;
  for (const ch of pattern) {
    if (ch === '*') out += '.*';
    else if (ch === '?') out += '.';
    else if (ch === '{') {
      depth++;
      out += '(?:';
    } else if (ch === '}' && depth) {
      depth--;
      out += ')';
    } else if (ch === ',' && depth) out += '|';
    else out += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  out += ')'.repeat(depth);
  return new RegExp(`^${out}$`, 'i');
}

/** Files read at once by grep (I/O overlaps; results still come out in walk order). */
const GREP_CONCURRENCY = 32;

export function registerSearchTools(server: McpServer, ctx: ToolContext): void {
  const { resolveExistingPath } = ctx.sandbox;

  // ─── find_files ──────────────────────────────────────────
  server.tool(
    'find_files',
    'Search for files by name pattern (glob-like). Recursively walks the directory tree and returns matching paths. Supports wildcards: * matches any characters, ? matches single character.',
    {
      directory: z.string().describe('Absolute path of directory to search in'),
      pattern: z.string().describe('File name pattern to match (e.g. "*.ts", "test_*", "*.{js,ts}")'),
      max_depth: z.number().int().min(1).max(20).optional().default(10).describe('Maximum recursion depth'),
      max_results: z.number().int().min(1).max(500).optional().default(100).describe('Maximum number of results'),
      type: z.enum(['all', 'file', 'directory']).optional().default('all').describe('Filter by entry type'),
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async ({ directory, pattern, max_depth, max_results, type }) => {
      try {
        const resolved = await resolveExistingPath(directory);
        await requireDirectory(resolved);
        const results: string[] = [];
        const regex = globToRegExp(pattern);

        async function walk(dir: string, depth: number): Promise<void> {
          if (depth <= 0 || results.length >= max_results) return;

          let entries;
          try {
            entries = await readdir(dir, { withFileTypes: true });
          } catch {
            return;
          }

          for (const entry of entries) {
            if (results.length >= max_results) break;

            const fullPath = join(dir, entry.name);
            const isDir = entry.isDirectory();

            if (regex.test(entry.name)) {
              if (type === 'all' || (type === 'file' && !isDir) || (type === 'directory' && isDir)) {
                results.push(fullPath);
              }
            }

            if (isDir && !entry.name.startsWith('.')) {
              await walk(fullPath, depth - 1);
            }
          }
        }

        await walk(resolved, max_depth);

        return jsonResponse({
          directory: resolved,
          pattern,
          count: results.length,
          truncated: results.length >= max_results,
          // Always report forward slashes so results look the same on every platform
          matches: results.map((p) => relative(resolved, p).split(sep).join('/')),
        });
      } catch (err) {
        return errorResponse(err);
      }
    }
  );

  // ─── grep ────────────────────────────────────────────────
  server.tool(
    'grep',
    'Search for text or regex patterns in file contents within a directory. Returns matching lines with file paths and line numbers (like grep -rn).',
    {
      directory: z.string().describe('Absolute path of directory to search in'),
      pattern: z.string().describe('Text or regex pattern to search for in file contents'),
      is_regex: z.boolean().optional().default(false).describe('Treat pattern as regex'),
      case_sensitive: z.boolean().optional().default(true).describe('Case-sensitive search'),
      file_pattern: z.string().optional().describe('Only search files matching this name pattern (e.g. "*.ts")'),
      max_results: z.number().int().min(1).max(500).optional().default(100).describe('Maximum number of matching lines to return'),
      max_depth: z.number().int().min(1).max(20).optional().default(10).describe('Maximum recursion depth'),
      context_lines: z.number().int().min(0).max(5).optional().default(0).describe('Number of context lines before/after each match'),
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async ({ directory, pattern, is_regex, case_sensitive, file_pattern, max_results, max_depth, context_lines }) => {
      try {
        const resolved = await resolveExistingPath(directory);
        await requireDirectory(resolved);

        const flags = case_sensitive ? 'g' : 'gi';
        const searchRegex = is_regex
          ? new RegExp(pattern, flags)
          : new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);

        const fileRegex = file_pattern ? globToRegExp(file_pattern) : null;

        interface Match {
          file: string;
          line: number;
          content: string;
          context_before?: string[];
          context_after?: string[];
        }

        const matches: Match[] = [];

        // Whole-file pre-check: most files do not match, and one regex scan of the
        // content is far cheaper than splitting it into lines and testing each.
        // With the m flag ^/$ match at line breaks (also before the \r of CRLF) and
        // \b sees a line break as a non-word char, so any line match is also a
        // match in the full text. Lookarounds can see the neighbouring line and
        // could reject a file whose line matches on its own: no pre-check for those.
        const precheck = /\(\?<?[=!]/.test(searchRegex.source)
          ? null
          : new RegExp(searchRegex.source, case_sensitive ? 'm' : 'mi');

        /** Matching lines of one file, or none for unreadable/binary/too large files. */
        async function searchFile(fullPath: string): Promise<Match[]> {
          try {
            const info = await stat(fullPath);
            if (info.size > MAX_READ_SIZE || info.size === 0) return [];
            const data = await readFile(fullPath);
            // NUL byte in the first 8 KB: binary (images, archives, UTF-16) → skip, like grep -I
            if (data.subarray(0, 8192).includes(0)) return [];
            const content = data.toString('utf-8');
            // The BOM is not part of line 1 (it would hide a match for "^...")
            if (precheck && !precheck.test(content.charCodeAt(0) === 0xfeff ? content.slice(1) : content)) return [];
            const { lines } = splitText(content);
            const found: Match[] = [];
            const file = relative(resolved, fullPath).split(sep).join('/');
            for (let i = 0; i < lines.length && found.length < max_results; i++) {
              searchRegex.lastIndex = 0;
              if (searchRegex.test(lines[i])) {
                const match: Match = { file, line: i + 1, content: lines[i] };
                if (context_lines > 0) {
                  match.context_before = lines.slice(Math.max(0, i - context_lines), i);
                  match.context_after = lines.slice(i + 1, Math.min(lines.length, i + 1 + context_lines));
                }
                found.push(match);
              }
            }
            return found;
          } catch {
            return []; // unreadable
          }
        }

        // Files are searched GREP_CONCURRENCY at a time but their results are
        // appended in walk order, so output and truncation match a sequential scan.
        let batch: string[] = [];
        async function flush(): Promise<void> {
          const files = batch;
          batch = [];
          const results = await Promise.all(files.map(searchFile));
          for (const found of results) {
            for (const m of found) {
              if (matches.length >= max_results) return;
              matches.push(m);
            }
          }
        }

        async function walk(dir: string, depth: number): Promise<void> {
          if (depth <= 0 || matches.length >= max_results) return;

          let entries;
          try {
            entries = await readdir(dir, { withFileTypes: true });
          } catch {
            return;
          }

          for (const entry of entries) {
            if (matches.length >= max_results) break;
            const fullPath = join(dir, entry.name);

            if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules') {
              await walk(fullPath, depth - 1);
            } else if (entry.isFile()) {
              if (fileRegex && !fileRegex.test(entry.name)) continue;
              batch.push(fullPath);
              if (batch.length >= GREP_CONCURRENCY) await flush();
            }
          }
        }

        await walk(resolved, max_depth);
        if (matches.length < max_results) await flush();

        return jsonResponse({
          directory: resolved,
          pattern,
          count: matches.length,
          truncated: matches.length >= max_results,
          matches,
        });
      } catch (err) {
        return errorResponse(err);
      }
    }
  );
}
