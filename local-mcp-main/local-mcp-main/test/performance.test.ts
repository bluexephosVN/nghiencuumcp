import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { countLines, forEachLine, splitText } from '../src/text.js';
import { configureShellPrewarm, idleShellCount, prewarmShell, runCommand, shutdownShellPrewarm } from '../src/platform/exec.js';
import { createPlatformAdapter } from '../src/platform/index.js';
import { loadConfig, parseCliArgs } from '../src/config.js';
import { buildHostSummary, buildInstructions } from '../src/server.js';
import { connect, fakeAdapter, makeContext } from './helpers.js';

let root: string;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'mcp-perf-'));
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const BOM = '﻿';
const SAMPLES: Record<string, string> = {
  empty: '',
  bomOnly: BOM,
  bomLine: `${BOM}first\nsecond\n`,
  noTrailing: 'a\nb\nc',
  trailing: 'a\nb\nc\n',
  crlf: 'a\r\nb\r\n\r\nc\r\n',
  loneCr: 'a\n\r',
  blankLines: '\n\n\n',
  unicode: 'tiếng việt ✓\n🙂\nend',
  // Spans several 64 KB stream chunks, with multi-byte chars on chunk edges
  big: Array.from({ length: 30_000 }, (_, i) => `${i} ✓ ${'é'.repeat(i % 7)}`).join('\r\n') + '\r\n',
};

describe('line helpers agree with splitText', () => {
  for (const [name, text] of Object.entries(SAMPLES)) {
    it(name, async () => {
      const file = join(root, `${name}.txt`);
      writeFileSync(file, text);
      const expected = splitText(text).lines;

      const all: string[] = [];
      expect(await forEachLine(file, (l) => all.push(l))).toBe(expected.length);
      expect(all).toEqual(expected);
      expect(await countLines(file)).toBe(expected.length);

      // Partial decoding (head / ranged reads) still reports the full total
      for (const wanted of [1, 2, 5, 1000]) {
        const some: string[] = [];
        const total = await forEachLine(file, (l, i) => i < wanted && some.push(l), wanted);
        expect(total).toBe(expected.length);
        expect(some).toEqual(expected.slice(0, wanted));
      }
    });
  }
});

describe('optimized tools keep their results', () => {
  const adapter = () => createPlatformAdapter();

  it('grep: pre-check never hides a line match', async () => {
    const dir = join(root, 'grep');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'bom.txt'), `${BOM}start here\nother\n`);
    writeFileSync(join(dir, 'crlf.txt'), 'line X\r\nnext\r\n');
    writeFileSync(join(dir, 'look.txt'), 'foo\nbar\n');
    writeFileSync(join(dir, 'bin.dat'), Buffer.from([0x66, 0x6f, 0x6f, 0x00, 0x01]));
    const conn = await connect(makeContext(adapter(), { allowedRoots: [root] }));
    try {
      const grep = async (args: Record<string, unknown>) =>
        JSON.parse((await conn.call('grep', { directory: dir, ...args })).text);
      expect((await grep({ pattern: '^start', is_regex: true })).matches).toMatchObject([{ file: 'bom.txt', line: 1 }]);
      expect((await grep({ pattern: 'X$', is_regex: true })).matches).toMatchObject([{ file: 'crlf.txt', line: 1 }]);
      // In the full text "foo" is followed by "\n" (\s); on its own line it is not
      expect((await grep({ pattern: 'foo(?!\\s)', is_regex: true })).matches).toMatchObject([{ file: 'look.txt', line: 1 }]);
      expect((await grep({ pattern: 'START', case_sensitive: false })).count).toBe(1);
      // Binary files are skipped
      expect((await grep({ pattern: 'foo', file_pattern: '*.dat' })).count).toBe(0);
    } finally {
      await conn.close();
    }
  });

  it('grep: concurrent reads keep walk order and truncation', async () => {
    const dir = join(root, 'many');
    mkdirSync(dir, { recursive: true });
    for (let i = 0; i < 100; i++) writeFileSync(join(dir, `f${String(i).padStart(3, '0')}.txt`), `hit ${i}\nmiss\nhit again ${i}\n`);
    const conn = await connect(makeContext(adapter(), { allowedRoots: [root] }));
    try {
      const all = JSON.parse((await conn.call('grep', { directory: dir, pattern: 'hit', max_results: 500 })).text);
      expect(all.count).toBe(200);
      const files = [...new Set(all.matches.map((m: { file: string }) => m.file))];
      expect(files).toEqual([...files].sort()); // readdir order on the test platforms
      const some = JSON.parse((await conn.call('grep', { directory: dir, pattern: 'hit', max_results: 75 })).text);
      expect(some.truncated).toBe(true);
      expect(some.matches).toEqual(all.matches.slice(0, 75));
    } finally {
      await conn.close();
    }
  });

  it('tail_file, head_file, file_info and read_multiple_files', async () => {
    const file = join(root, 'lines.txt');
    writeFileSync(file, Array.from({ length: 50 }, (_, i) => `L${i + 1}`).join('\n') + '\n');
    const conn = await connect(makeContext(adapter(), { allowedRoots: [root] }));
    try {
      expect((await conn.call('tail_file', { path: file, lines: 3 })).text).toMatch(/^Last 3 of 50 lines:\n\s+48 \| L48\n\s+49 \| L49\n\s+50 \| L50$/);
      expect((await conn.call('tail_file', { path: file, lines: 80 })).text).toMatch(/^Last 50 of 50 lines:\n\s+1 \| L1\n/);
      expect((await conn.call('head_file', { path: file, lines: 2 })).text).toMatch(/^First 2 of 50 lines:\n\s+1 \| L1\n\s+2 \| L2$/);
      expect((await conn.call('read_file', { path: file, line_start: 49 })).text).toMatch(/^Lines 49-50 of 50:/);
      expect(JSON.parse((await conn.call('file_info', { path: file })).text).lineCount).toBe(50);
      const multi = JSON.parse((await conn.call('read_multiple_files', { paths: [file, join(root, 'nope'), join(root, 'trailing.txt')] })).text);
      expect(Object.keys(multi)).toEqual([file, join(root, 'nope'), join(root, 'trailing.txt')]);
      expect(multi[join(root, 'nope')].code).toBe('NOT_FOUND');
    } finally {
      await conn.close();
    }
  });
});

describe('OS detection caching (Layer 1 & Layer 2)', () => {
  it('memoizes capabilities() and re-probes when refresh=true or clearCapabilityCache() is called', async () => {
    let lookups = 0;
    let hasPwsh = false;
    const adapter = fakeAdapter('linux', {
      findExecutable: (name) => {
        lookups++;
        if (name === 'bash') return '/bin/bash';
        if (name === 'pwsh' && hasPwsh) return '/usr/bin/pwsh';
        return undefined;
      },
    });

    const first = adapter.capabilities();
    const afterFirst = lookups;
    expect(afterFirst).toBeGreaterThan(0);
    expect(first.shells.pwsh).toBeUndefined();

    // Cached hit: same object, zero additional executable lookups
    const second = adapter.capabilities();
    expect(second).toBe(first);
    expect(lookups).toBe(afterFirst);

    // Refresh via tool call re-probes PATH and picks up newly installed tools
    hasPwsh = true;
    const conn = await connect(makeContext(adapter));
    try {
      const cached = JSON.parse((await conn.call('get_platform_info', {})).text);
      expect(cached.capabilities.shells.pwsh).toBeUndefined();
      expect(lookups).toBe(afterFirst);

      const refreshed = JSON.parse((await conn.call('get_platform_info', { refresh: true })).text);
      expect(refreshed.capabilities.shells.pwsh).toBe('/usr/bin/pwsh');
      expect(lookups).toBeGreaterThan(afterFirst);

      // Static host summary is embedded in tools/list for web clients
      const { tools } = await conn.client.listTools();
      const platformTool = tools.find((t) => t.name === 'get_platform_info');
      const shellTool = tools.find((t) => t.name === 'run_command');
      expect(platformTool?.description).toContain(buildHostSummary(makeContext(adapter)));
      expect(shellTool?.description).toContain("Default shell here: 'bash'");

      // system_info stays consistent across repeated calls with static fields cached
      const sys1 = JSON.parse((await conn.call('system_info')).text);
      const sys2 = JSON.parse((await conn.call('system_info')).text);
      expect(sys1.hostname).toBe(sys2.hostname);
      expect(sys1.cpus).toBe(sys2.cpus);
      expect(sys2.freeMemory).toBeTruthy();
    } finally {
      await conn.close();
    }
  });

  it('memoizes buildInstructions and buildHostSummary per ToolContext', () => {
    const ctx = makeContext(fakeAdapter('windows'));
    expect(buildInstructions(ctx)).toBe(buildInstructions(ctx));
    expect(buildHostSummary(ctx)).toBe(buildHostSummary(ctx));
    expect(buildHostSummary(ctx)).toContain('Host: windows');
    expect(buildHostSummary(ctx)).toContain('defaultShell: powershell');
  });
});

describe('performance configuration', () => {
  const linux = fakeAdapter('linux');
  it('has defaults and parses flags / env', () => {
    const d = loadConfig(parseCliArgs([]), {}, linux);
    expect(d).toMatchObject({ shellPrewarm: 1, sessionIdleTimeout: 4 * 60 * 60_000, jsonResponse: false });
    const c = loadConfig(parseCliArgs(['--shell-prewarm', '0', '--session-idle-timeout', '5000', '--json-response']), {}, linux);
    expect(c).toMatchObject({ shellPrewarm: 0, sessionIdleTimeout: 5000, jsonResponse: true });
    const e = loadConfig(parseCliArgs([]), { MCP_SHELL_PREWARM: '2', MCP_SESSION_IDLE_TIMEOUT: '0', MCP_JSON_RESPONSE: 'true' }, linux);
    expect(e).toMatchObject({ shellPrewarm: 2, sessionIdleTimeout: 0, jsonResponse: true });
    expect(() => loadConfig(parseCliArgs([]), { MCP_SHELL_PREWARM: '-1' }, linux)).toThrow(/shell prewarm/);
  });
});

describe.skipIf(process.platform !== 'win32')('pre-warmed PowerShell (Windows)', () => {
  const adapter = createPlatformAdapter();
  const ps = (command: string) => adapter.buildShellCommand(command, 'powershell');
  const waitForIdle = async () => {
    for (let i = 0; i < 100 && idleShellCount() === 0; i++) await new Promise((r) => setTimeout(r, 50));
    expect(idleShellCount()).toBeGreaterThan(0);
  };

  beforeAll(() => configureShellPrewarm(1));
  afterAll(() => shutdownShellPrewarm());

  it('runs commands with the same results as a cold PowerShell', async () => {
    prewarmShell(ps(''));
    const cases: Array<[string, (r: Awaited<ReturnType<typeof runCommand>>) => void]> = [
      ['Write-Output "tiếng việt ✓"', (r) => expect(r).toMatchObject({ exitCode: 0, stdout: expect.stringContaining('tiếng việt ✓') })],
      ['exit 7', (r) => expect(r.exitCode).toBe(7)],
      ['cmd /c exit 3', (r) => expect(r.exitCode).toBe(3)],
      ['(Get-Location).Path; [Environment]::CurrentDirectory', (r) => expect(r.stdout.trim().split(/\r?\n/)).toEqual([root, root])],
      ['Get-Item nope-not-here', (r) => expect(r).toMatchObject({ exitCode: 1, stderr: expect.stringContaining('nope-not-here') })],
      ['if (', (r) => expect(r.exitCode).toBe(1)],
      ['@($input).Count', (r) => expect(r.stdout.trim()).toBe('0')],
    ];
    for (const [command, check] of cases) {
      await waitForIdle(); // the previous command's replacement is ready → warm path
      const before = idleShellCount();
      const result = await runCommand(ps(command), { cwd: root, timeout: 20_000 });
      expect(idleShellCount()).toBe(before - 1); // it was taken from the pool
      check(result);
    }
  });

  it('still times out and kills the process tree', async () => {
    await waitForIdle();
    const result = await runCommand(ps('Start-Sleep -Seconds 30'), { cwd: root, timeout: 1_000 });
    expect(result).toMatchObject({ timedOut: true, exitCode: null });
  });

  it('falls back to a cold start when disabled', async () => {
    configureShellPrewarm(0);
    expect(idleShellCount()).toBe(0);
    const result = await runCommand(ps('Write-Output cold'), { cwd: root, timeout: 20_000 });
    expect(result.stdout.trim()).toBe('cold');
    configureShellPrewarm(1);
  });
});
