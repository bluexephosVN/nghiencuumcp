import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // Keep request logging out of test output (request-log.test.ts exercises it directly)
    env: { MCP_LOG_REQUESTS: 'false' },
  },
});
