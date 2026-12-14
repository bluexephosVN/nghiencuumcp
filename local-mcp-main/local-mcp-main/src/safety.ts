import { realpath, access, lstat, readdir, readlink } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { constants } from 'node:fs';
import { ToolError, isToolError, toToolError } from './errors.js';
import type { PlatformAdapter } from './platform/types.js';

/** Max file size for reading (10MB) */
export const MAX_READ_SIZE = 10 * 1024 * 1024;

/**
 * Path sandbox: every tool path goes through here. Paths are normalized by the
 * platform adapter (~ expansion, C:\ ↔ /mnt/c on WSL, /c/ → C:\ on Windows),
 * resolved, and checked against the allowed roots (case-insensitively on Windows).
 */
export interface Sandbox {
  readonly roots: string[];
  readonly deniedPaths: string[];
  isWithinRoots(absPath: string): boolean;
  /** Check if a path is explicitly denied (blocked even if within roots). */
  isDenied(absPath: string): boolean;
  /** Resolve and validate; the path need not exist. */
  resolvePath(inputPath: string): string;
  /** Resolve, validate, require existence and re-check the symlink-resolved real path. */
  resolveExistingPath(inputPath: string): Promise<string>;
  /**
   * Resolve for writing: the nearest existing ancestor's real path must be inside
   * the roots, and dangling symlinks on the way must not point outside them.
   */
  resolveWritePath(inputPath: string): Promise<string>;
  /**
   * Resolve a path whose last component is operated on itself (delete, move,
   * lstat, readlink): symlinks in the parent are resolved and checked, the leaf
   * is not followed. The leaf need not exist.
   */
  resolveLinkPath(inputPath: string): Promise<string>;
  /** True if the path is one of the allowed roots itself. */
  isRoot(absPath: string): boolean;
  /** Reject a directory tree containing symlinks/junctions that lead outside the roots. */
  assertTreeWithinRoots(absPath: string): Promise<void>;
}

export function createSandbox(adapter: PlatformAdapter, roots: string[], deniedPaths: string[] = []): Sandbox {
  const p = adapter.path;
  if (!roots.length) throw new Error('At least one allowed root is required');

  // Also accept each root's real path (e.g. macOS /tmp → /private/tmp)
  const allRoots = new Set<string>();
  for (const root of roots) {
    allRoots.add(root);
    try {
      allRoots.add(realpathSync.native(root));
    } catch {
      // root may not exist (yet) or belong to another platform flavour (tests)
    }
  }
  const rootKeys = [...allRoots].map((r) => {
    const key = adapter.pathKey(r);
    return { key, prefix: key.endsWith(p.sep) ? key : key + p.sep };
  });

  // Process denied paths - normalize and resolve them
  const allDenied = new Set<string>();
  for (const denied of deniedPaths) {
    const normalized = adapter.normalizeInputPath(denied);
    const resolved = p.isAbsolute(normalized) ? p.resolve(normalized) : p.resolve(roots[0], normalized);
    allDenied.add(resolved);
    try {
      allDenied.add(realpathSync.native(resolved));
    } catch {
      // denied path may not exist
    }
  }
  const deniedKeys = [...allDenied].map((d) => {
    const key = adapter.pathKey(d);
    return { key, prefix: key.endsWith(p.sep) ? key : key + p.sep };
  });

  function isWithinRoots(absPath: string): boolean {
    const key = adapter.pathKey(absPath);
    return rootKeys.some((r) => key === r.key || key + p.sep === r.prefix || key.startsWith(r.prefix));
  }

  function isDenied(absPath: string): boolean {
    const key = adapter.pathKey(absPath);
    return deniedKeys.some((d) => key === d.key || key + p.sep === d.prefix || key.startsWith(d.prefix));
  }

  function denied(inputPath: string, extra = ''): ToolError {
    return new ToolError(
      'ACCESS_DENIED',
      `Access denied: path '${inputPath}' is outside allowed roots [${roots.join(', ')}]${extra}`,
      { allowedRoots: roots }
    );
  }

  function deniedBlocked(inputPath: string, extra = ''): ToolError {
    return new ToolError(
      'ACCESS_DENIED',
      `Access denied: path '${inputPath}' is explicitly blocked${extra}`,
      { allowedRoots: roots, deniedPaths }
    );
  }

  function resolvePath(inputPath: string): string {
    const normalized = adapter.normalizeInputPath(inputPath);
    // Relative paths are interpreted relative to the first allowed root
    const resolved = p.isAbsolute(normalized) ? p.resolve(normalized) : p.resolve(roots[0], normalized);
    if (!isWithinRoots(resolved)) throw denied(inputPath);
    if (isDenied(resolved)) throw deniedBlocked(inputPath);
    return resolved;
  }

  async function resolveExistingPath(inputPath: string): Promise<string> {
    const resolved = resolvePath(inputPath);
    await access(resolved, constants.F_OK);
    const real = await realpath(resolved);
    if (!isWithinRoots(real)) {
      throw new ToolError(
        'ACCESS_DENIED',
        `Access denied: symlink resolves to '${real}' which is outside allowed roots`,
        { allowedRoots: roots }
      );
    }
    if (isDenied(real)) throw deniedBlocked(inputPath, ` (symlink resolves to blocked path '${real}')`);
    return real;
  }

  function isRoot(absPath: string): boolean {
    const key = adapter.pathKey(absPath);
    return rootKeys.some((r) => key === r.key || key + p.sep === r.prefix);
  }

  /** Real path a symlink points to, or the lexical target if it dangles. */
  async function linkDestination(link: string): Promise<string> {
    try {
      return await realpath(link);
    } catch {
      return p.resolve(p.dirname(link), await readlink(link));
    }
  }

  async function resolveWritePath(inputPath: string): Promise<string> {
    const resolved = resolvePath(inputPath);
    if (isDenied(resolved)) throw deniedBlocked(inputPath);
    let current = resolved;
    let hops = 0;
    while (true) {
      try {
        const real = await realpath(current);
        if (!isWithinRoots(real)) throw denied(inputPath, ` (via symlink '${real}')`);
        if (isDenied(real)) throw deniedBlocked(inputPath, ` (symlink resolves to blocked path '${real}')`);
        return resolved;
      } catch (err) {
        if (isToolError(err)) throw err;
      }
      // `current` does not resolve: either missing, or a dangling symlink whose
      // target would be created by the write — that target must be inside too.
      let target: string | undefined;
      try {
        if ((await lstat(current)).isSymbolicLink()) target = p.resolve(p.dirname(current), await readlink(current));
      } catch {
        // missing: check the parent
      }
      if (target !== undefined) {
        if (!isWithinRoots(target)) throw denied(inputPath, ` (via dangling symlink to '${target}')`);
        if (isDenied(target)) throw deniedBlocked(inputPath, ` (dangling symlink to blocked path '${target}')`);
        if (++hops > 40) throw new ToolError('INVALID_ARGUMENT', `Too many levels of symbolic links: '${inputPath}'`);
        current = target;
        continue;
      }
      const parent = p.dirname(current);
      if (parent === current) return resolved;
      current = parent;
    }
  }

  async function resolveLinkPath(inputPath: string): Promise<string> {
    const resolved = resolvePath(inputPath);
    if (isRoot(resolved)) return resolved;
    if (isDenied(resolved)) throw deniedBlocked(inputPath);
    const parent = await realpath(p.dirname(resolved));
    if (!isWithinRoots(parent)) {
      throw new ToolError(
        'ACCESS_DENIED',
        `Access denied: '${inputPath}' is reached through a symlink to '${parent}' outside allowed roots`,
        { allowedRoots: roots }
      );
    }
    if (isDenied(parent)) throw deniedBlocked(inputPath, ` (parent directory is blocked)`);
    return p.join(parent, p.basename(resolved));
  }

  async function assertTreeWithinRoots(absPath: string): Promise<void> {
    const stack = [absPath];
    while (stack.length) {
      const current = stack.pop()!;
      if (isDenied(current)) throw deniedBlocked(current, ` (blocked path in tree)`);
      const info = await lstat(current);
      if (info.isSymbolicLink()) {
        const dest = await linkDestination(current);
        if (!isWithinRoots(dest)) {
          throw new ToolError(
            'ACCESS_DENIED',
            `Access denied: '${current}' links to '${dest}' which is outside allowed roots`,
            { allowedRoots: roots }
          );
        }
        if (isDenied(dest)) throw deniedBlocked(current, ` (symlink points to blocked path '${dest}')`);
      } else if (info.isDirectory()) {
        for (const name of await readdir(current)) stack.push(p.join(current, name));
      }
    }
  }

  return { roots, deniedPaths: [...allDenied], isWithinRoots, isDenied, resolvePath, resolveExistingPath, resolveWritePath, resolveLinkPath, isRoot, assertTreeWithinRoots };
}

/**
 * Format an error into a consistent MCP error response: `Error [CODE]: message`
 * plus `structuredContent.error` with a stable code (Node errno codes are mapped).
 */
export function errorResponse(err: unknown) {
  const toolError = toToolError(err);
  const hint = typeof toolError.details.hint === 'string' ? `\nHint: ${toolError.details.hint}` : '';
  return {
    content: [{ type: 'text' as const, text: `Error [${toolError.code}]: ${toolError.message}${hint}` }],
    structuredContent: { error: toolError.toJSON() },
    isError: true,
  };
}

/**
 * Format a successful text response.
 */
export function textResponse(text: string) {
  return {
    content: [{ type: 'text' as const, text }],
  };
}

/**
 * Format a successful JSON response. Compact (no indentation): the model reads
 * it just as well, and pretty-printing nested results (directory trees, grep
 * matches) costs 20-40% more bytes and tokens per call.
 */
export function jsonResponse(data: unknown) {
  return textResponse(JSON.stringify(data));
}
