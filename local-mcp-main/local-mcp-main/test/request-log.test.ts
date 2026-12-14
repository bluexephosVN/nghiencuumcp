import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from '../src/server.js';
import {
  instrumentTransport,
  isRequestLoggingEnabled,
  summarizeArgs,
  summarizeToolResult,
} from '../src/request-log.js';
import { fakeAdapter, makeContext } from './helpers.js';

describe('summarizeArgs', () => {
  it('keeps null and wrong types exactly as sent', () => {
    expect(summarizeArgs({ path: '.', show_hidden: null, max_depth: '3' })).toBe('{"path":".","show_hidden":null,"max_depth":"3"}');
  });

  it('treats missing arguments as an empty object', () => {
    expect(summarizeArgs(undefined)).toBe('{}');
  });

  it('masks secret-looking keys but not their absence', () => {
    const out = summarizeArgs({ api_key: 'abc123', Authorization: 'Bearer x', token: null, name: 'ok' });
    expect(out).not.toContain('abc123');
    expect(out).not.toContain('Bearer x');
    expect(out).toContain('"api_key":"***"');
    expect(out).toContain('"token":null');
    expect(out).toContain('"name":"ok"');
  });

  it('shortens long strings and the whole line', () => {
    const out = summarizeArgs({ content: 'x'.repeat(5000) });
    expect(out).toContain('…(+4800 chars)');
    expect(out.length).toBeLessThan(400);
    const many = summarizeArgs({ paths: Array.from({ length: 200 }, (_, i) => `/some/long/path/number/${i}`) });
    expect(many.length).toBeLessThan(1100);
    expect(many).toContain('chars)');
  });

  it('never throws on unserializable input', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(summarizeArgs(cyclic)).toBe('<unserializable>');
    expect(summarizeArgs({ n: 10n })).toBe('<unserializable>');
  });
});

describe('summarizeToolResult', () => {
  it('describes successful payloads', () => {
    expect(summarizeToolResult({ content: [{ type: 'text', text: 'hello' }] })).toEqual({ failed: false, detail: 'text(5 B)' });
    const img = summarizeToolResult({ content: [{ type: 'text', text: 'x' }, { type: 'image', mimeType: 'image/png', data: 'AAAA'.repeat(1000) }] });
    expect(img.failed).toBe(false);
    expect(img.detail).toContain('image(image/png, 2.9 KB)');
  });

  it('returns the error text on one line', () => {
    const r = summarizeToolResult({ isError: true, content: [{ type: 'text', text: 'Error [NOT_FOUND]: no such file\nHint: check path' }] });
    expect(r.failed).toBe(true);
    expect(r.detail).toBe('Error [NOT_FOUND]: no such file ⏎ Hint: check path');
  });
});

describe('isRequestLoggingEnabled', () => {
  it('is on by default and off for false/0/no/off', () => {
    expect(isRequestLoggingEnabled({})).toBe(true);
    expect(isRequestLoggingEnabled({ MCP_LOG_REQUESTS: '' })).toBe(true);
    expect(isRequestLoggingEnabled({ MCP_LOG_REQUESTS: 'true' })).toBe(true);
    for (const v of ['false', '0', 'No', 'OFF']) expect(isRequestLoggingEnabled({ MCP_LOG_REQUESTS: v })).toBe(false);
  });
});

describe('instrumentTransport with a stub transport', () => {
  function stub() {
    const lines: string[] = [];
    const sent: unknown[] = [];
    const transport: any = {
      sessionId: '1f7eb166-c0d8-4f4c-a5fa-63c46a74be2a',
      onmessage: () => undefined,
      send: async (m: unknown) => void sent.push(m),
    };
    instrumentTransport(transport, (l) => lines.push(l));
    return { transport, lines, sent };
  }
  const call = (id: number, name: string, args: unknown) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });

  it('reports a client cancelling a pending request, with how long it waited', () => {
    vi.useFakeTimers();
    try {
      const { transport, lines } = stub();
      transport.onmessage(call(7, 'grep', { directory: '/x', pattern: 'a' }));
      vi.advanceTimersByTime(3000);
      transport.onmessage({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 7, reason: 'timeout' } });
      expect(lines).toContain('🔧 [1f7eb166] grep {"directory":"/x","pattern":"a"}');
      expect(lines).toContain('🚫 [1f7eb166] client cancelled request 7 (tools/call grep) after 3000ms: timeout');
    } finally {
      vi.useRealTimers();
    }
  });

  it('warns when a call is still running after 10s, and stays quiet once it answered', async () => {
    vi.useFakeTimers();
    try {
      const { transport, lines } = stub();
      transport.onmessage(call(1, 'find_files', {}));
      transport.onmessage(call(2, 'list_directory', {}));
      await transport.send({ jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text: 'ok' }] } });
      vi.advanceTimersByTime(10_000);
      expect(lines.filter((l) => l.startsWith('⏳'))).toEqual(['⏳ [1f7eb166] tools/call find_files still running after 10s']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('logs JSON-RPC errors and passes every message through unchanged', async () => {
    const { transport, lines, sent } = stub();
    const reply = { jsonrpc: '2.0', id: 3, error: { code: -32602, message: 'Tool nope not found' } };
    transport.onmessage(call(3, 'nope', {}));
    await transport.send(reply);
    expect(sent).toEqual([reply]);
    expect(lines.some((l) => l.includes('tools/call nope JSON-RPC error -32602: Tool nope not found'))).toBe(true);
  });
});

describe('instrumentTransport (end to end over an in-memory transport)', () => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (closers.length) await closers.pop()!();
  });

  async function setup() {
    const lines: string[] = [];
    const ctx = makeContext(fakeAdapter('linux'), { allowedRoots: ['/home/alice'] });
    const server = createMcpServer(ctx);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    instrumentTransport(serverTransport, (l) => lines.push(l));
    const client = new Client({ name: 'gemini-like', version: '9.9' });
    await client.connect(clientTransport);
    closers.push(async () => {
      await client.close();
      await server.close();
    });
    return { client, lines };
  }

  it('logs initialize, tools/list and a successful tool call', async () => {
    const { client, lines } = await setup();
    await client.listTools();
    await client.callTool({ name: 'get_platform_info', arguments: {} });
    const log = lines.join('\n');
    expect(log).toContain('notify notifications/initialized');
    expect(log).toMatch(/tools\/list \d+ tools \d+ms/);
    expect(log).toContain('🔧 [-] get_platform_info {}');
    expect(log).toMatch(/✅ \[-\] get_platform_info ok \d+ms text\(/);
  });

  it('names the tool and the parameter when argument validation fails', async () => {
    const { client, lines } = await setup();
    const res = (await client.callTool({ name: 'list_directory', arguments: { path: '/home/alice', show_hidden: null } })) as any;
    expect(res.isError).toBe(true);
    expect(lines).toContain('🔧 [-] list_directory {"path":"/home/alice","show_hidden":null}');
    const failed = lines.find((l) => l.includes('list_directory FAILED'));
    expect(failed).toBeDefined();
    expect(failed).toContain('Invalid arguments for tool list_directory');
    expect(failed).toContain('show_hidden');
  });

  it('logs tool-level errors (e.g. ACCESS_DENIED) as failures', async () => {
    const { client, lines } = await setup();
    await client.callTool({ name: 'read_file', arguments: { path: '/etc/passwd' } });
    expect(lines.some((l) => l.includes('read_file FAILED') && l.includes('ACCESS_DENIED'))).toBe(true);
  });

  it('logs unknown tools', async () => {
    const { client, lines } = await setup();
    await client.callTool({ name: 'no_such_tool', arguments: {} }).catch(() => undefined);
    expect(lines.some((l) => l.includes('no_such_tool') && (l.includes('FAILED') || l.includes('JSON-RPC error')))).toBe(true);
  });

  it('does not leak secrets from arguments', async () => {
    const { client, lines } = await setup();
    await client.callTool({ name: 'get_env_var', arguments: { name: 'HOME', api_key: 'topsecret' } }).catch(() => undefined);
    expect(lines.join('\n')).not.toContain('topsecret');
  });
});
