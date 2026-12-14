#!/usr/bin/env node
/**
 * Latency benchmark for the built server (dist/). Measures what an agent
 * feels: cold start → initialize, tools/list, and repeated tools/call
 * round trips over both stdio and Streamable HTTP.
 *
 *   npm run build && node scripts/bench.mjs [--iterations 30] [--transport stdio|http|both]
 */
import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const entry = join(root, 'dist', 'index.js');
const { values } = parseArgs({
  options: {
    iterations: { type: 'string', default: '30' },
    transport: { type: 'string', default: 'both' },
    // Pause between run_command calls, like an agent thinking between tool calls
    'shell-gap': { type: 'string', default: '400' },
  },
});
const N = Number(values.iterations);

const CALLS = [
  ['read_file', { path: join(root, 'package.json') }],
  ['head_file', { path: join(root, 'package-lock.json'), lines: 20 }],
  ['file_info', { path: join(root, 'package-lock.json') }],
  ['list_directory', { path: join(root, 'src') }],
  ['directory_tree', { path: join(root, 'src'), max_depth: 3 }],
  ['read_multiple_files', { paths: ['config.ts', 'safety.ts', 'server.ts', 'text.ts'].map((f) => join(root, 'src', f)) }],
  ['find_files', { directory: root, pattern: '*.ts', max_results: 500 }],
  ['grep', { directory: root, pattern: 'registerTool|server\\.tool', is_regex: true, max_results: 500 }],
  ['grep', { directory: root, pattern: 'no-such-string-anywhere-xyz', max_results: 500 }],
  ['run_command', { command: 'echo hi' }],
];

function stats(samples) {
  const s = [...samples].sort((a, b) => a - b);
  const pick = (q) => s[Math.min(s.length - 1, Math.floor(q * s.length))];
  return { p50: pick(0.5).toFixed(2), p95: pick(0.95).toFixed(2), min: s[0].toFixed(2) };
}

async function time(fn) {
  const t = performance.now();
  const r = await fn();
  return [performance.now() - t, r];
}

async function runSuite(label, client, coldStartMs) {
  const rows = [{ op: 'cold start → initialize', p50: coldStartMs.toFixed(2), p95: '', min: '', bytes: '' }];
  const lists = [];
  for (let i = 0; i < N; i++) lists.push((await time(() => client.listTools()))[0]);
  rows.push({ op: 'tools/list', ...stats(lists), bytes: '' });

  for (const [name, args] of CALLS) {
    const samples = [];
    let bytes = 0;
    for (let i = 0; i < N; i++) {
      if (name === 'run_command') await new Promise((r) => setTimeout(r, Number(values['shell-gap'])));
      const [ms, res] = await time(() => client.callTool({ name, arguments: args }));
      if (res.isError) throw new Error(`${name} failed: ${res.content?.[0]?.text}`);
      bytes = JSON.stringify(res.content).length;
      samples.push(ms);
    }
    const tag = name === 'grep' ? `grep(${args.pattern.slice(0, 14)})` : name;
    rows.push({ op: tag, ...stats(samples), bytes });
  }
  console.log(`\n=== ${label} (ms, ${N} iterations) ===`);
  console.table(rows);
}

async function benchStdio() {
  const t0 = performance.now();
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry, '--stdio', root],
    stderr: 'ignore',
  });
  const client = new Client({ name: 'bench', version: '1.0.0' });
  await client.connect(transport);
  const cold = performance.now() - t0;
  try {
    await runSuite('stdio', client, cold);
  } finally {
    await client.close();
  }
}

async function benchHttp() {
  const t0 = performance.now();
  const child = spawn(process.execPath, [entry, '--http', '--port', '0', '--no-auth', root], {
    stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, MCP_API_KEY: '', MCP_URL_API_KEY: '' },
  });
  const port = await new Promise((res, rej) => {
    let buf = '';
    child.stderr.on('data', (d) => {
      buf += d;
      const m = /MCP_HTTP_LISTENING port=(\d+)/.exec(buf);
      if (m) res(Number(m[1]));
    });
    child.on('exit', (c) => rej(new Error(`server exited ${c}: ${buf}`)));
  });
  child.stderr.resume();
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`));
  const client = new Client({ name: 'bench', version: '1.0.0' });
  await client.connect(transport);
  const cold = performance.now() - t0;
  try {
    await runSuite('http', client, cold);
  } finally {
    await client.close();
    child.kill();
  }
}

if (values.transport !== 'http') await benchStdio();
if (values.transport !== 'stdio') await benchHttp();
