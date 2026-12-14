import { loadConfig, type ServerConfig } from './config.js';
import { createPlatformAdapter } from './platform/index.js';
import type { PlatformAdapter, RunOptions } from './platform/types.js';
import { createSandbox, type Sandbox } from './safety.js';

/** Everything a tool needs: the platform adapter, the path sandbox and config. */
export interface ToolContext {
  adapter: PlatformAdapter;
  sandbox: Sandbox;
  config: ServerConfig;
}

export interface ToolContextOptions {
  adapter?: PlatformAdapter;
  config?: Partial<ServerConfig>;
}

export function createToolContext(options: ToolContextOptions = {}): ToolContext {
  const adapter = options.adapter ?? createPlatformAdapter();
  const config: ServerConfig = {
    ...loadConfig({ values: {}, positionals: [] }, process.env, adapter),
    ...options.config,
  };
  return { adapter, config, sandbox: createSandbox(adapter, config.allowedRoots) };
}

/** Default process limits for commands spawned by tools. */
export function runOptions(ctx: ToolContext, timeout?: number): RunOptions {
  return {
    timeout: Math.min(timeout ?? ctx.config.commandTimeout, 120_000),
    maxBuffer: ctx.config.maxOutput,
  };
}
