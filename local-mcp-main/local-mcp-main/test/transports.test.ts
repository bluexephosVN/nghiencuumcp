import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

/**
 * End-to-end tests against the built CLI (dist/index.js). `npm test` builds first.
 */
const CLI = resolve(__dirname, '..', 'dist', 'index.js');
const root = realpathSync(mkdtempSync(join(tmpdir(), 'mcp-e2e-')));
const children: ChildProcess[] = [];

afterAll(async () => {
  // Windows cannot remove a directory that is still a running process's cwd
  await Promise.all(
    children.map((c) => (c.exitCode !== null || c.signalCode ? undefined : new Promise((done) => (c.once('exit', done), c.kill()))))
  );
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe.skipIf(!existsSync(CLI))('packaged CLI', () => {
  it('has a node shebang and is executable', () => {
    expect(readFileSync(CLI, 'utf-8').startsWith('#!/usr/bin/env node\n')).toBe(true);
    const pkg = JSON.parse(readFileSync(resolve(__dirname, '..', 'package.json'), 'utf-8'));
    expect(pkg.bin['local-mcp-server']).toBe('dist/index.js');
    expect(pkg.files).toContain('dist');
    expect(pkg.engines.node).toBeTruthy();
  });

  it('prints help and version', () => {
    expect(execFileSync(process.execPath, [CLI, '--help'], { encoding: 'utf-8' })).toContain('--transport <stdio|http>');
    expect(execFileSync(process.execPath, [CLI, '--version'], { encoding: 'utf-8' }).trim()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('rejects unknown flags', () => {
    expect(() => execFileSync(process.execPath, [CLI, '--bogus'], { stdio: 'pipe' })).toThrow();
  });

  it('serves MCP over stdio', async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [CLI, '--transport', 'stdio', root],
      cwd: root,
      stderr: 'pipe',
    });
    const client = new Client({ name: 'e2e', version: '1.0.0' });
    await client.connect(transport);
    try {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).toContain('get_platform_info');
      expect(client.getInstructions()).toMatch(/Host platform: (macos|linux|wsl|windows)/);
      const res = (await client.callTool({ name: 'get_platform_info', arguments: {} })) as any;
      const info = JSON.parse(res.content[0].text);
      expect(info.server.transport).toBe('stdio');
      expect(info.server.allowedRoots).toEqual([root]);
    } finally {
      await client.close();
    }
  });

  it('writes nothing but JSON-RPC to stdout in stdio mode', async () => {
    const child = spawn(process.execPath, [CLI, '--stdio', root], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] });
    children.push(child);
    let stdout = '';
    let stderr = '';
    child.stdout!.on('data', (d) => (stdout += d));
    child.stderr!.on('data', (d) => (stderr += d));
    const send = (msg: object) => child.stdin!.write(JSON.stringify(msg) + '\n');
    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '1' } },
    });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'system_info', arguments: {} } });
    await new Promise<void>((done, fail) => {
      const t = setTimeout(() => fail(new Error(`timeout; stdout=${stdout} stderr=${stderr}`)), 10_000);
      child.stdout!.on('data', () => {
        if (stdout.split('\n').filter(Boolean).length >= 2) {
          clearTimeout(t);
          done();
        }
      });
    });
    child.stdin!.end();
    const lines = stdout.split('\n').filter(Boolean);
    for (const line of lines) {
      expect(JSON.parse(line).jsonrpc).toBe('2.0');
    }
    expect(stderr).toContain('ready');
  });

  async function startHttp(extraArgs: string[], env: NodeJS.ProcessEnv = {}) {
    const child = spawn(process.execPath, [CLI, '--transport', 'http', '--port', '0', '--host', '127.0.0.1', ...extraArgs], {
      cwd: root,
      env: { ...process.env, MCP_API_KEY: '', MCP_URL_API_KEY: '', MCP_NO_AUTH: '', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.push(child);
    const port = await new Promise<number>((done, fail) => {
      let buf = '';
      const t = setTimeout(() => fail(new Error('server did not start: ' + buf)), 10_000);
      child.stderr!.on('data', (d) => {
        buf += d;
        const m = /MCP_HTTP_LISTENING port=(\d+)/.exec(buf);
        if (m) {
          clearTimeout(t);
          done(Number(m[1]));
        }
      });
    });
    return { child, url: `http://127.0.0.1:${port}` };
  }

  it('serves Streamable HTTP with bearer auth', async () => {
    const { child, url } = await startHttp(['--api-key', 'secret-token', root]);
    try {
      const health = await (await fetch(`${url}/health`)).json();
      expect(health).toMatchObject({ status: 'ok' });
      // Unauthenticated endpoint must not leak configuration.
      expect(health).not.toHaveProperty('allowedRoots');
      expect(health).not.toHaveProperty('shellEnabled');

      expect((await fetch(`${url}/mcp`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })).status).toBe(401);
      expect(
        (await fetch(`${url}/mcp`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json', authorization: 'Bearer nope' } })).status
      ).toBe(403);

      const client = new Client({ name: 'e2e-http', version: '1.0.0' });
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
          requestInit: { headers: { Authorization: 'Bearer secret-token' } },
        })
      );
      const { tools } = await client.listTools();
      expect(tools.length).toBeGreaterThan(30);
      const res = (await client.callTool({ name: 'get_platform_info', arguments: {} })) as any;
      expect(JSON.parse(res.content[0].text).server.transport).toBe('http');
      await client.close();
    } finally {
      child.kill();
    }
  });

  it('ends sessions on DELETE, serves JSON responses, and rejects before reading bodies', async () => {
    const { child, url } = await startHttp(['--api-key', 'k', '--json-response', root]);
    let stderr = '';
    child.stderr!.on('data', (d) => (stderr += d));
    try {
      // 401 without auth, even for a body that is not valid JSON (it is never parsed)
      const bad = await fetch(`${url}/mcp`, { method: 'POST', body: '{not json', headers: { 'content-type': 'application/json' } });
      expect(bad.status).toBe(401);

      const transport = new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
        requestInit: { headers: { Authorization: 'Bearer k' } },
      });
      const client = new Client({ name: 'e2e-http-json', version: '1.0.0' });
      await client.connect(transport);
      const sessionId = transport.sessionId!;
      const listed = await fetch(`${url}/mcp`, {
        method: 'POST',
        body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/list' }),
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: 'Bearer k',
          'mcp-session-id': sessionId,
          'mcp-protocol-version': '2025-06-18',
        },
      });
      expect(listed.headers.get('content-type')).toContain('application/json');
      expect((await listed.json()).result.tools.length).toBeGreaterThan(30);

      await transport.terminateSession();
      const after = await fetch(`${url}/mcp`, {
        method: 'POST',
        body: JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'tools/list' }),
        headers: { 'content-type': 'application/json', authorization: 'Bearer k', 'mcp-session-id': sessionId },
      });
      expect(after.status).toBe(404);
      await client.close();
      expect(stderr).not.toMatch(/ERR_HTTP_HEADERS_SENT|Cannot set headers/);
    } finally {
      child.kill();
    }
  });

  it('handles Streamable HTTP GET and DELETE on / without leaking legacy SSE sessions', async () => {
    const { child, url } = await startHttp([root], { MCP_URL_API_KEY: 'u' });
    let stderr = '';
    child.stderr!.on('data', (d) => (stderr += d));
    try {
      const transport = new StreamableHTTPClientTransport(new URL(`${url}/?key=u`));
      const client = new Client({ name: 'e2e-root-path', version: '1.0.0' });
      await client.connect(transport);
      const sessionId = transport.sessionId!;
      expect(sessionId).toBeTruthy();

      const { tools } = await client.listTools();
      expect(tools.length).toBeGreaterThan(30);

      // GET / with mcp-session-id must attach to the Streamable HTTP session, not spawn a legacy SSE transport
      expect(stderr).not.toContain('[SSE via /messages]');

      // DELETE / must close the session cleanly (200), not 404
      const del = await fetch(`${url}/?key=u`, {
        method: 'DELETE',
        headers: { 'mcp-session-id': sessionId },
      });
      expect(del.status).toBe(200);

      const after = await fetch(`${url}/?key=u`, {
        method: 'POST',
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
        headers: { 'content-type': 'application/json', 'mcp-session-id': sessionId },
      });
      expect(after.status).toBe(404);
      await client.close();
    } finally {
      child.kill();
    }
  });

  it('reads configuration from environment variables', async () => {
    const { child, url } = await startHttp([], { MCP_ALLOWED_ROOTS: root, MCP_ENABLE_SHELL: 'false' });
    try {
      const client = new Client({ name: 'e2e-http-env', version: '1.0.0' });
      await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`)));
      const res = (await client.callTool({ name: 'get_platform_info', arguments: {} })) as any;
      expect(JSON.parse(res.content[0].text).server).toMatchObject({ allowedRoots: [root], shellEnabled: false });
      await client.close();
    } finally {
      child.kill();
    }
  });

  it('logs client-aborted POST requests and keeps in-flight sessions alive past idle timeout', async () => {
    const { child, url } = await startHttp(['--session-idle-timeout', '400', root]);
    let stderr = '';
    child.stderr!.on('data', (d) => (stderr += d));
    try {
      const transport = new StreamableHTTPClientTransport(new URL(`${url}/mcp`));
      const client = new Client({ name: 'e2e-abort', version: '1.0.0' });
      await client.connect(transport);
      const sessionId = transport.sessionId!;

      // 1. Run a command longer than sessionIdleTimeout (400ms): session must NOT be swept mid-flight
      const sleepCmd = process.platform === 'win32' ? 'Start-Sleep -Milliseconds 700' : 'sleep 0.7';
      const longRes = (await client.callTool({ name: 'run_command', arguments: { command: sleepCmd } })) as any;
      expect(longRes.isError).not.toBe(true);

      // Immediately follow up: session must still be active (lastSeen refreshed on completion)
      const followUp = (await client.callTool({ name: 'get_platform_info', arguments: {} })) as any;
      expect(followUp.isError).not.toBe(true);

      // 2. Abort an in-flight POST SSE stream before completion: server must log ABORTED by client
      const abortCmd = process.platform === 'win32' ? 'Start-Sleep -Seconds 3' : 'sleep 3';
      const controller = new AbortController();
      const abortTimer = setTimeout(() => controller.abort(), 150);
      await fetch(`${url}/mcp`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-session-id': sessionId,
          'mcp-protocol-version': '2025-06-18',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 99,
          method: 'tools/call',
          params: { name: 'run_command', arguments: { command: abortCmd } },
        }),
      })
        .then((r) => r.text())
        .catch(() => {});
      clearTimeout(abortTimer);

      await new Promise((r) => setTimeout(r, 200));
      expect(stderr).toContain(`ABORTED by client`);
      expect(stderr).toContain(`[${sessionId.slice(0, 8)}]`);

      await client.close();
    } finally {
      child.kill();
    }
  });
});
