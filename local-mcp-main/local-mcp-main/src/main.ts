import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { HELP_TEXT, loadConfig, parseCliArgs, resolveTransport } from './config.js';
import { log } from './logger.js';
import { SERVER_VERSION } from './version.js';

function loadEnvFile(file: string): void {
  // process.loadEnvFile: Node >= 20.12. Existing variables are not overridden.
  const loader = (process as unknown as { loadEnvFile?: (path: string) => void }).loadEnvFile;
  if (!loader) {
    log(`⚠️  --env-file requires Node.js >= 20.12; ignoring ${file}`);
    return;
  }
  loader(file);
}

const PREWARM_DELAY_MS = 1_500;

export async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));

  // --help / --version answer before anything heavy (MCP SDK, express) is loaded
  if (args.values.help) {
    process.stdout.write(HELP_TEXT);
    return;
  }
  if (args.values.version) {
    process.stdout.write(SERVER_VERSION + '\n');
    return;
  }

  if (args.values['env-file']) {
    loadEnvFile(resolve(args.values['env-file']));
  } else if (resolveTransport(args, process.env) === 'http' && existsSync('.env')) {
    // HTTP mode is usually started from the project directory; stdio clients
    // launch us from arbitrary directories, so ./.env is only auto-loaded here.
    loadEnvFile(resolve('.env'));
  }

  const [{ createPlatformAdapter }, { createSandbox }, { configureShellPrewarm, prewarmShell }] = await Promise.all([
    import('./platform/index.js'),
    import('./safety.js'),
    import('./platform/exec.js'),
  ]);
  const adapter = createPlatformAdapter();
  const config = loadConfig(args, process.env, adapter);
  const ctx = { adapter, config, sandbox: createSandbox(adapter, config.allowedRoots, config.deniedPaths) };

  configureShellPrewarm(config.shellEnabled ? config.shellPrewarm : 0);

  // Only the selected transport is loaded (stdio never pays for express)
  if (config.transport === 'stdio') {
    const { startStdioServer } = await import('./transports/stdio.js');
    await startStdioServer(ctx);
  } else {
    const { startHttpServer } = await import('./transports/http.js');
    await startHttpServer(ctx);
  }

  // In HTTP mode, warm capability probes in the background after startup so
  // even the first get_platform_info call hits the in-memory cache (~0.2 ms vs ~22 ms).
  if (config.transport === 'http') {
    setTimeout(() => {
      try {
        adapter.capabilities();
      } catch {
        // ignore probe failures during background warm-up
      }
    }, 200).unref();
  }

  // Start a PowerShell ahead of the first run_command (Windows; see
  // platform/exec.ts). Delayed: spawning blocks the event loop for a moment,
  // which must not land on the client's initialize / tools/list round trips.
  if (config.shellEnabled && config.shellPrewarm > 0) {
    setTimeout(() => {
      try {
        prewarmShell(adapter.buildShellCommand('', 'default'));
      } catch {
        // default shell missing: run_command reports it when called
      }
    }, PREWARM_DELAY_MS).unref();
  }
}
