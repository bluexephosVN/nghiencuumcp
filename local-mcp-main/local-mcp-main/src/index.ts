#!/usr/bin/env node
import module from 'node:module';

// Cache V8 bytecode for this server and its dependencies (Node >= 22.1): stdio
// clients start a fresh process per session, so cold start is on the critical
// path. Disable with NODE_DISABLE_COMPILE_CACHE=1. Must run before the rest of
// the server is imported, hence the dynamic import below.
try {
  (module as unknown as { enableCompileCache?: () => unknown }).enableCompileCache?.();
} catch {
  // cache directory not writable: run uncached
}

const { main } = await import('./main.js');
const { log } = await import('./logger.js');

main().catch((err) => {
  log(`❌ ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
