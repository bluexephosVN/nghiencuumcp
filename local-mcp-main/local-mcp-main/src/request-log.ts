import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { log } from './logger.js';

/**
 * JSON-RPC level request logging.
 *
 * The HTTP access log only shows `POST /mcp -> 200`; a tool call that fails
 * argument validation (or returns `isError`) is still HTTP 200, so it never
 * shows which tool or which parameter was wrong. This hooks the transport
 * (stdio, Streamable HTTP and SSE all go through `server.connect`) and logs
 * every JSON-RPC request with its tool name, arguments, duration and result.
 *
 * It sits below the SDK's argument validation on purpose: validation errors
 * are reported for the raw arguments the client sent (e.g. `"cwd": null`).
 */

/** Argument values longer than this are shortened (file contents, long commands). */
const MAX_STRING = 200;
/** Cap for the whole serialized argument object. */
const MAX_ARGS = 1000;
/** Cap for an error message in the log. */
const MAX_ERROR = 500;
/** A call without a response after this long gets a "still running" line. */
const SLOW_MS = 10_000;
/** Pending entries older than this are dropped (the client went away without cancelling). */
const STALE_MS = 10 * 60_000;

const SENSITIVE_KEY = /key|token|secret|passw|authorization|credential/i;

export type LogSink = (line: string) => void;

export function isRequestLoggingEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const raw = env.MCP_LOG_REQUESTS;
  if (raw === undefined || raw.trim() === '') return true;
  return !['false', '0', 'no', 'off'].includes(raw.trim().toLowerCase());
}

function oneLine(text: string, max: number): string {
  const flat = text.replace(/\s*\r?\n\s*/g, ' ⏎ ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…(+${flat.length - max} chars)` : flat;
}

/**
 * Arguments as one JSON line: secrets masked, long strings shortened.
 * `null` and wrong types are kept as sent, since that is exactly what you want to see.
 */
export function summarizeArgs(args: unknown): string {
  if (args === undefined) return '{}';
  let json: string | undefined;
  try {
    json = JSON.stringify(args, (key, value) => {
      if (key && SENSITIVE_KEY.test(key) && value !== null && value !== undefined && typeof value !== 'object') return '***';
      if (typeof value === 'string' && value.length > MAX_STRING) {
        return `${value.slice(0, MAX_STRING)}…(+${value.length - MAX_STRING} chars)`;
      }
      return value;
    });
  } catch {
    return '<unserializable>';
  }
  if (json === undefined) return '{}';
  json = json.replace(/\r?\n/g, ' ');
  return json.length > MAX_ARGS ? `${json.slice(0, MAX_ARGS)}…(+${json.length - MAX_ARGS} chars)` : json;
}

interface ToolResultLike {
  isError?: boolean;
  content?: Array<{ type?: string; text?: string; data?: string; mimeType?: string }>;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** `{ failed, detail }` for a tools/call result: the error text, or a short description of the payload. */
export function summarizeToolResult(result: unknown): { failed: boolean; detail: string } {
  const r = (result ?? {}) as ToolResultLike;
  const content = Array.isArray(r.content) ? r.content : [];
  if (r.isError) {
    const text = content
      .filter((c) => typeof c.text === 'string')
      .map((c) => c.text as string)
      .join(' ');
    return { failed: true, detail: oneLine(text || '(no error text)', MAX_ERROR) };
  }
  const parts = content.map((c) => {
    if (c.type === 'image') return `image(${c.mimeType ?? '?'}, ${formatSize(Math.floor(((c.data ?? '').length * 3) / 4))})`;
    if (typeof c.text === 'string') return `text(${formatSize(Buffer.byteLength(c.text))})`;
    return c.type ?? 'unknown';
  });
  return { failed: false, detail: parts.join(' + ') || 'empty' };
}

interface Pending {
  method: string;
  tool?: string;
  start: number;
  slowTimer?: NodeJS.Timeout;
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null;

/**
 * Wrap an already-connected transport so every JSON-RPC request/response is logged.
 * Call it after `server.connect(transport)` (that is when the SDK installs its handlers).
 */
export function instrumentTransport(transport: Transport, write: LogSink = log): void {
  const pending = new Map<string | number, Pending>();
  const sid = () => {
    const id = (transport as { sessionId?: string }).sessionId;
    return id ? id.slice(0, 8) : '-';
  };
  const label = (p: Pending) => (p.tool ? `${p.method} ${p.tool}` : p.method);
  const finish = (id: string | number): Pending | undefined => {
    const p = pending.get(id);
    if (p?.slowTimer) clearTimeout(p.slowTimer);
    pending.delete(id);
    return p;
  };

  const prune = () => {
    const now = Date.now();
    for (const [id, p] of pending) {
      if (now - p.start > STALE_MS) finish(id);
    }
  };

  const onIncoming = (message: unknown) => {
    if (!isObject(message) || typeof message.method !== 'string') return;
    const method = message.method;
    const params = isObject(message.params) ? message.params : undefined;
    const id = message.id;

    if (id === undefined || id === null) {
      // Notification. `cancelled` means the client gave up on a request (e.g. its own timeout).
      if (method === 'notifications/cancelled') {
        const rid = params?.requestId as string | number | undefined;
        const p = rid !== undefined ? finish(rid) : undefined;
        write(
          `🚫 [${sid()}] client cancelled request ${String(rid)}` +
            (p ? ` (${label(p)}) after ${Date.now() - p.start}ms` : '') +
            (typeof params?.reason === 'string' ? `: ${params.reason}` : '')
        );
      } else {
        write(`📨 [${sid()}] notify ${method}`);
      }
      return;
    }

    prune();
    const tool = method === 'tools/call' && typeof params?.name === 'string' ? params.name : undefined;
    const entry: Pending = { method, tool, start: Date.now() };
    entry.slowTimer = setTimeout(() => {
      write(`⏳ [${sid()}] ${label(entry)} still running after ${SLOW_MS / 1000}s`);
    }, SLOW_MS);
    entry.slowTimer.unref();
    pending.set(id as string | number, entry);

    if (tool !== undefined) {
      write(`🔧 [${sid()}] ${tool} ${summarizeArgs(params?.arguments)}`);
    } else if (method === 'initialize') {
      const client = isObject(params?.clientInfo) ? params.clientInfo : {};
      write(`🤝 [${sid()}] initialize client=${String(client.name ?? '?')}/${String(client.version ?? '?')} protocol=${String(params?.protocolVersion ?? '?')}`);
    }
  };

  const onOutgoing = (message: unknown) => {
    if (!isObject(message) || (message.id === undefined || message.id === null)) return;
    if (!('result' in message) && !('error' in message)) return;
    const p = finish(message.id as string | number);
    if (!p) return;
    const ms = Date.now() - p.start;

    if (isObject(message.error)) {
      write(`❌ [${sid()}] ${label(p)} JSON-RPC error ${String(message.error.code)}: ${oneLine(String(message.error.message ?? ''), MAX_ERROR)} (${ms}ms)`);
      return;
    }
    if (p.method === 'tools/call') {
      const { failed, detail } = summarizeToolResult(message.result);
      write(failed ? `❌ [${sid()}] ${p.tool} FAILED ${ms}ms: ${detail}` : `✅ [${sid()}] ${p.tool} ok ${ms}ms ${detail}`);
    } else if (p.method === 'tools/list' && isObject(message.result) && Array.isArray(message.result.tools)) {
      write(`✅ [${sid()}] tools/list ${message.result.tools.length} tools ${ms}ms`);
    } else {
      write(`✅ [${sid()}] ${p.method} ok ${ms}ms`);
    }
  };

  // Never let logging break message handling.
  const origOnMessage = transport.onmessage;
  transport.onmessage = (message, extra) => {
    try {
      onIncoming(message);
    } catch {
      // ignore
    }
    origOnMessage?.(message, extra);
  };

  const origSend = transport.send.bind(transport);
  transport.send = (message, options) => {
    try {
      onOutgoing(message);
    } catch {
      // ignore
    }
    return origSend(message, options);
  };

  const origOnError = transport.onerror;
  transport.onerror = (error) => {
    try {
      write(`⚠️ [${sid()}] transport error: ${oneLine(error?.message ?? String(error), MAX_ERROR)}`);
    } catch {
      // ignore
    }
    origOnError?.(error);
  };
}
