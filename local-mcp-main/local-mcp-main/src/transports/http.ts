import express from 'express';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer as createHttpServer, type Server } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createMcpServer } from '../server.js';
import { createAuthMiddleware } from '../auth.js';
import { log } from '../logger.js';
import { SERVER_NAME, SERVER_VERSION } from '../version.js';
import type { ToolContext } from '../context.js';

/**
 * Keep idle connections open longer than the proxies/tunnels in front of us
 * (ngrok, Cloudflare Tunnel, load balancers typically 60 s), so every tool call
 * reuses the TCP/TLS connection instead of paying a new handshake.
 */
const KEEP_ALIVE_TIMEOUT = 65_000;
/** How often idle Streamable HTTP sessions are looked for. */
const SWEEP_INTERVAL = 60_000;

interface StreamableSession {
  transport: StreamableHTTPServerTransport;
  server: McpServer;
  lastSeen: number;
  inFlight: number;
}

/**
 * Build the Express app serving Streamable HTTP (/mcp) and legacy SSE (/sse)
 * transports, used by ChatGPT connectors and other remote MCP clients.
 */
export function createHttpApp(ctx: ToolContext): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false); // JSON-RPC responses are never cached; skip hashing every body

  // ─── Access log: one line per request, written when it finishes or is aborted ──
  app.use((req, res, next) => {
    const start = performance.now();
    let finished = false;
    const agent = req.headers['user-agent'] || req.headers.origin || 'unknown';
    const url = req.originalUrl.replace(/([?&]key=)[^&]*/g, '$1***');
    const rawSid = req.headers['mcp-session-id'];
    const sidTag = typeof rawSid === 'string' && rawSid.trim() ? ` [${rawSid.trim().slice(0, 8)}]` : '';
    res.on('finish', () => {
      finished = true;
      log(`📡 ${req.method} ${url}${sidTag} → ${res.statusCode} ${(performance.now() - start).toFixed(1)}ms (${agent})`);
    });
    res.on('close', () => {
      if (finished || res.writableEnded) return;
      const contentType = String(res.getHeader('content-type') ?? '');
      // Long-lived GET SSE streams are normally closed by the client when a tab/client disconnects.
      if (req.method === 'GET' && contentType.includes('text/event-stream')) return;
      log(`⚠️ 📡 ${req.method} ${url}${sidTag} ABORTED by client after ${(performance.now() - start).toFixed(1)}ms (${agent})`);
    });
    next();
  });

  // ─── CORS ───────────────────────────────────────────────────
  app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS, HEAD');
    res.header(
      'Access-Control-Allow-Headers',
      'Origin, X-Requested-With, Content-Type, Accept, Authorization, mcp-session-id, mcp-protocol-version, last-event-id'
    );
    res.header('Access-Control-Expose-Headers', 'mcp-session-id');
    // Let browsers reuse the preflight for a day instead of one OPTIONS per call
    res.header('Access-Control-Max-Age', '86400');

    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  // ─── Health check (no auth) ─────────────────────────────────
  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      server: SERVER_NAME,
      version: SERVER_VERSION,
    });
  });

  // ─── Auth, before any request body is read ──────────────────
  // Unauthenticated requests are rejected without parsing up to 64 MB of JSON.
  app.use(createAuthMiddleware(ctx.config.apiKey, ctx.config.urlApiKey));

  // ─── Accept Header Normalization ───────────────────────────
  // StreamableHTTPServerTransport strictly requires both application/json AND text/event-stream
  app.use((req, _res, next) => {
    if (req.method === 'POST') {
      const accept = req.headers['accept'] || '';
      if (!accept.includes('application/json') || !accept.includes('text/event-stream')) {
        req.headers['accept'] = 'application/json, text/event-stream';
      }
    }
    next();
  });

  // Large enough for write_file payloads (the default 100kb rejects ordinary files)
  app.use(express.json({ limit: '64mb' }));

  // ─── Session storage ───────────────────────────────────────
  const streamableSessions = new Map<string, StreamableSession>();
  const sseTransports = new Map<string, SSEServerTransport>();

  function closeSession(id: string, reason: string): void {
    const session = streamableSessions.get(id);
    if (!session) return;
    streamableSessions.delete(id);
    log(`🔌 [StreamableHTTP] Session closed (${reason}): ${id}`);
    session.server.close().catch(() => {});
  }

  // Clients that never send DELETE (browser tabs, Gemini web) would otherwise
  // leave one McpServer per session behind forever.
  const idleTimeout = ctx.config.sessionIdleTimeout;
  if (idleTimeout > 0) {
    setInterval(() => {
      const cutoff = Date.now() - idleTimeout;
      for (const [id, session] of streamableSessions) {
        if (session.inFlight === 0 && session.lastSeen < cutoff) closeSession(id, 'idle');
      }
    }, Math.min(SWEEP_INTERVAL, idleTimeout)).unref();
  }

  const notFound = (res: express.Response, id: unknown = null, sessionId?: string) => {
    if (sessionId) log(`⚠️ [StreamableHTTP] Unknown or expired session: ${sessionId.slice(0, 8)}`);
    return res.status(404).json({
      jsonrpc: '2.0',
      error: { code: -32001, message: 'Session not found or expired' },
      id,
    });
  };

  // ─── Streamable HTTP Handler (Handles /mcp, /sse, /) ───────
  async function handleStreamablePost(req: express.Request, res: express.Response) {
    try {
      // If request has query parameter sessionId, it is an SSE message
      const sseSessionId = (req.query.sessionId as string) || (req.headers['mcp-session-id'] as string);
      const sse = sseSessionId ? sseTransports.get(sseSessionId) : undefined;
      if (sse) {
        await sse.handlePostMessage(req, res, req.body);
        return;
      }

      const sessionId = req.headers['mcp-session-id'] as string | undefined;
      if (sessionId) {
        const session = streamableSessions.get(sessionId);
        if (!session) {
          // e.g. after a server restart: 404 tells the client to re-initialize cleanly
          notFound(res, req.body?.id ?? null, sessionId);
          return;
        }
        session.inFlight++;
        session.lastSeen = Date.now();
        try {
          await session.transport.handleRequest(req, res, req.body);
        } finally {
          session.inFlight = Math.max(0, session.inFlight - 1);
          session.lastSeen = Date.now();
        }
        return;
      }

      // New Streamable HTTP session
      const server = createMcpServer(ctx);
      const dropSession = (sid: string | undefined) => {
        if (sid && streamableSessions.has(sid)) {
          streamableSessions.delete(sid);
          log(`🔌 [StreamableHTTP] Session closed: ${sid}`);
        }
      };
      const transport: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        enableJsonResponse: ctx.config.jsonResponse,
        onsessioninitialized: (id) => {
          streamableSessions.set(id, { transport, server, lastSeen: Date.now(), inFlight: 0 });
          log(`🔌 [StreamableHTTP] Session active: ${id}`);
        },
        onsessionclosed: (id) => dropSession(id),
      });
      transport.onclose = () => dropSession(transport.sessionId);
      try {
        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
      } finally {
        if (!transport.sessionId || !streamableSessions.has(transport.sessionId)) {
          server.close().catch(() => {});
        }
      }
    } catch (err) {
      log('Error handling Streamable POST:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Internal server error' });
      }
    }
  }

  // ─── SSE Connect Handler ───────────────────────────────────
  async function handleSseConnect(endpointPath: string, _req: express.Request, res: express.Response) {
    try {
      const transport = new SSEServerTransport(endpointPath, res);
      const server = createMcpServer(ctx);
      // Set onclose before server.connect so Protocol chains it instead of being overwritten
      transport.onclose = () => {
        log(`🔌 [SSE via ${endpointPath}] Session closed: ${transport.sessionId}`);
        sseTransports.delete(transport.sessionId);
      };
      await server.connect(transport);
      sseTransports.set(transport.sessionId, transport);
      log(`🔌 [SSE via ${endpointPath}] Session started: ${transport.sessionId}`);
    } catch (err) {
      log(`Error starting SSE transport on ${endpointPath}:`, err);
      if (!res.headersSent) res.status(500).send('Internal Server Error');
    }
  }

  const serverInfo = () => ({
    status: 'ok',
    name: SERVER_NAME,
    version: SERVER_VERSION,
    platform: ctx.adapter.kind,
    description: 'MCP Local Filesystem Server',
    endpoints: {
      mcp: '/mcp',
      sse: '/sse',
      health: '/health',
    },
  });

  // ─── Route registrations ───────────────────────────────────

  // Handle POST to /mcp, /sse, /messages, /
  app.post(['/mcp', '/sse', '/messages', '/'], handleStreamablePost);

  // Handle GET /sse
  app.get('/sse', (req, res) => handleSseConnect('/messages', req, res));

  // Shared GET handler for Streamable HTTP (/mcp and /): honour mcp-session-id
  // before falling back to a legacy SSE session.
  async function handleStreamableGet(sseEndpoint: string, req: express.Request, res: express.Response) {
    const sessionId = req.headers['mcp-session-id'] as string | undefined;
    if (sessionId) {
      const session = streamableSessions.get(sessionId);
      if (!session) {
        notFound(res, null, sessionId);
        return;
      }
      session.lastSeen = Date.now();
      try {
        await session.transport.handleRequest(req, res);
      } finally {
        session.lastSeen = Date.now();
      }
      return;
    }
    // If no session ID on GET and Accept is SSE, start legacy SSE connection
    if (req.headers.accept?.includes('text/event-stream')) {
      await handleSseConnect(sseEndpoint, req, res);
      return;
    }
    res.json(serverInfo());
  }

  // Handle GET /mcp and GET /
  app.get('/mcp', (req, res) => handleStreamableGet('/mcp', req, res));
  app.get('/', (req, res) => handleStreamableGet('/messages', req, res));

  // Handle DELETE for session termination (/mcp, /sse and /)
  app.delete(['/mcp', '/sse', '/'], async (req, res) => {
    const sessionId = req.headers['mcp-session-id'] as string | undefined;
    const session = sessionId ? streamableSessions.get(sessionId) : undefined;
    if (session && sessionId) {
      await session.transport.handleRequest(req, res);
      closeSession(sessionId, 'client');
      if (!res.headersSent) res.status(200).json({ status: 'closed' });
    } else {
      notFound(res, null, sessionId);
    }
  });

  return app;
}

/**
 * Start the HTTP(S) server. Resolves once listening.
 */
export function startHttpServer(ctx: ToolContext): Promise<Server> {
  const { config } = ctx;
  const app = createHttpApp(ctx);
  const tls = Boolean(config.tlsCert && config.tlsKey);
  const server: Server = tls
    ? createHttpsServer({ cert: readFileSync(config.tlsCert!), key: readFileSync(config.tlsKey!) }, app)
    : createHttpServer(app);
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT;
  server.headersTimeout = KEEP_ALIVE_TIMEOUT + 1_000;

  return new Promise((resolve, reject) => {
    server.once('error', (err: NodeJS.ErrnoException) => {
      log(`\n❌ Failed to start server on port ${config.port}:`, err.message);
      reject(err);
    });
    server.listen(config.port, config.host, () => {
      const port = (server.address() as AddressInfo).port;
      const scheme = tls ? 'https' : 'http';
      const host = config.host === '0.0.0.0' || config.host === '::' ? 'localhost' : config.host;
      log('┌──────────────────────────────────────────────┐');
      log('│   🗂️  Local Filesystem MCP Server            │');
      log('├──────────────────────────────────────────────┤');
      log(`│  Platform     : ${ctx.adapter.info.kind} (${ctx.adapter.info.label})`);
      log(`│  Port         : ${port}`);
      log(`│  Bind address : ${config.host}`);
      log(`│  Streamable   : ${scheme}://${host}:${port}/mcp`);
      log(`│  SSE Endpoint : ${scheme}://${host}:${port}/sse`);
      log(`│  Health Check : ${scheme}://${host}:${port}/health`);
      const authMode = config.noAuth
        ? 'DISABLED (--no-auth)'
        : [config.apiKey ? 'Bearer' : '', config.urlApiKey ? '?key=' : ''].filter(Boolean).join(' + ') || 'DISABLED (open)';
      log(`│  Auth         : ${authMode}`);
      log(`│  Shell        : ${config.shellEnabled ? 'ENABLED' : 'DISABLED'}`);
      log(`│  Responses    : ${config.jsonResponse ? 'JSON' : 'SSE stream'}`);
      log(`│  Allowed Roots:`);
      for (const root of config.allowedRoots) {
        log(`│    • ${root}`);
      }
      if (config.deniedPaths.length) {
        log(`│  Denied Paths:`);
        for (const denied of config.deniedPaths) {
          log(`│    ✗ ${denied}`);
        }
      }
      log('└──────────────────────────────────────────────┘');
      if (!config.noAuth && !config.apiKey && !config.urlApiKey && !['127.0.0.1', 'localhost', '::1'].includes(config.host)) {
        log(`⚠️  Auth is disabled and the server listens on ${config.host}, not loopback. Set MCP_API_KEY or --host 127.0.0.1.`);
      }
      log(`MCP_HTTP_LISTENING port=${port}`);
      resolve(server);
    });
  });
}
