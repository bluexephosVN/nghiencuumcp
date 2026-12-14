# Local Filesystem MCP Server

**English** · [Tiếng Việt](README-VI.md)

A **Model Context Protocol (MCP)** server that lets AI assistants (**Gemini**, **ChatGPT**, **Claude**,
**Cursor**, **VS Code Copilot**, **Gemini CLI** and others) read and write files, search, handle archives,
run commands and take screenshots on your computer, limited to the folders you allow.

Runs on **macOS, Linux, WSL and native Windows**, over **stdio** (desktop apps on the same machine) or
**Streamable HTTP / SSE** (web AI platforms through a tunnel, remote clients).

## One-command setup

The setup wizard detects your OS, installs Node.js if needed (nvm / Homebrew / winget), installs and builds the
server, checks optional tools (and lists what you must install by hand when it needs admin rights), asks which
folders to allow and deny (prefilled with detected folders and sensitive paths), lets you enter or auto-generate
`MCP_URL_API_KEY`, writes `.env` and starts the server.

```bash
./setup.sh              # macOS, Linux, WSL
```

```bat
setup.cmd               :: Windows (double-click, or run from cmd / PowerShell)
```

Flags: `--yes` (accept all defaults), `--no-start` (configure only). Re-run it any time to change settings; the
previous `.env` is backed up. Stop the server with `npm stop`.

## Documentation

| Guide | What it covers |
|---|---|
| [docs/INSTALL.md](docs/INSTALL.md) | Manual install, connecting desktop/CLI apps (Claude Desktop, Claude Code, Cursor, VS Code, Windsurf, Gemini CLI, Antigravity, LM Studio, Perplexity Mac), WSL ↔ Windows, troubleshooting |
| [docs/EXPOSE.md](docs/EXPOSE.md) | Making the local server reachable over HTTPS (Cloudflare Tunnel, ngrok, Tailscale Funnel) |
| [docs/WEB-AI-CLIENTS.md](docs/WEB-AI-CLIENTS.md) | Adding the endpoint + key to gemini.google.com, ChatGPT, Claude.ai, Perplexity and other web platforms |

Every guide has a Vietnamese version next to it (`*-VI.md`).

## Tools

**34 tools** in 11 categories. The tool list (names, descriptions, input schemas) is **identical on every
platform**; only the behaviour behind it changes. When the host cannot do something (e.g. `shell: "cmd"` on
macOS, no zip tool installed) the tool returns a structured error instead of disappearing:

```text
Error [UNSUPPORTED_ON_PLATFORM]: Shell 'cmd' is not available on macos. ...
structuredContent: { "error": { "code": "UNSUPPORTED_ON_PLATFORM", "platform": "macos", ... } }
```

Every error, from every tool, uses this form. Codes: `UNSUPPORTED_ON_PLATFORM`, `DEPENDENCY_MISSING`,
`DISABLED`, `PRIVILEGE_REQUIRED`, `ACCESS_DENIED` (outside the allowed roots or in the deny list),
`INVALID_ARGUMENT` (bad input, file vs directory mix-ups, size limits), `NOT_FOUND`, `ALREADY_EXISTS`,
`PERMISSION_DENIED` (OS permissions / read-only), `IO_ERROR`, `COMMAND_FAILED` (non-zero exit or timeout of
`run_command` — `structuredContent.error` carries `exitCode` and `timedOut` — or a failing archive tool).

### 🧭 Platform
| Tool | Description |
|------|-------------|
| `get_platform_info` | Platform kind (`macos`/`linux`/`wsl`/`windows`), distro/OS version, path conventions, shells, archive backends, permission model, server settings |

### 📁 Directory Operations
| Tool | Description |
|------|-------------|
| `list_directory` | List files/dirs with details (size, type, modified date) |
| `create_directory` | Create directories recursively (mkdir -p) |
| `directory_tree` | Recursive tree view with configurable depth |

### 📖 File Reading
| Tool | Description |
|------|-------------|
| `read_file` | Read file content (full or line range) |
| `read_image` | Read a PNG/JPEG/GIF/WebP (max 5 MB) and return it as an MCP **image** the model can see (e.g. a screenshot). Format detected from file contents. Needs a client that supports image results |
| `file_info` | Detailed metadata (size, permissions, timestamps) |
| `read_multiple_files` | Read up to 20 files at once |
| `head_file` | Read first N lines |
| `tail_file` | Read last N lines |

### ✏️ File Writing
| Tool | Description |
|------|-------------|
| `write_file` | Create or overwrite a file |
| `append_to_file` | Append content to a file |
| `patch_file` | Find and replace (text or regex) |
| `insert_lines` | Insert content at a specific line |
| `replace_lines` | Replace a range of lines |

### 🔀 File Operations
| Tool | Description |
|------|-------------|
| `copy` | Copy file or directory (recursive) |
| `move` | Move or rename |
| `delete` | Delete file or directory |
| `exists` | Check if path exists |

### 🔍 Search
| Tool | Description |
|------|-------------|
| `find_files` | Find files by name pattern (glob) |
| `grep` | Search file contents (regex, with context lines) |

### 🔐 Permissions & Links
| Tool | Description |
|------|-------------|
| `chmod` | Change file permissions |
| `create_symlink` | Create symbolic link |
| `read_symlink` | Read symlink target |

### 📦 Archives
| Tool | Description |
|------|-------------|
| `create_archive` | Create zip or tar.gz |
| `extract_archive` | Extract zip or tar.gz |
| `list_archive` | List archive contents |

### 💻 System
| Tool | Description |
|------|-------------|
| `system_info` | OS, CPU, memory, user info |
| `disk_usage` | Disk space (filesystem totals + path size) |
| `file_checksum` | MD5 or SHA-256 hash |
| `diff_files` | Compare two files (unified diff) |
| `get_env_var` | Read environment variable |
| `run_command` | Execute a command (`shell`: default, bash, sh, zsh, powershell, pwsh, cmd) |

### 📸 Screen
| Tool | Description |
|------|-------------|
| `screenshot` | Capture the whole screen (all monitors) and return it as an MCP **image** the model can see. Captured to a temp file that is deleted right after; pass `path` (.png/.jpg/.jpeg, inside the allowed roots) to also keep a copy, `format: "jpeg"` for a smaller image, `return_image: false` to only save. Needs a logged-in desktop session |

## Platform support

Platform detection (`src/platform/detect.ts`) classifies the host as `macos | linux | wsl | windows`
(WSL via `WSL_DISTRO_NAME`/`WSL_INTEROP` or a "microsoft" kernel string). A factory
(`createPlatformAdapter()`) returns a `MacOSAdapter`, `LinuxAdapter`, `WSLAdapter` (extends Linux) or
`WindowsAdapter`; tools only call the `PlatformAdapter` interface.

| | macOS | Linux | WSL | Windows |
|---|---|---|---|---|
| Default shell | bash (`/bin/bash`) | bash, else sh | bash; `powershell`/`cmd`/`pwsh` via interop | PowerShell 5 (`powershell.exe`) |
| Path input | POSIX, `~` | POSIX, `~` | POSIX, `~`, **`C:\x` → `/mnt/c/x`**, `\\wsl$\Distro\x` | `C:\x`, `C:/x`, `/c/x`, `/mnt/c/x`, `~`; case-insensitive |
| tar.gz | tar → built-in | tar → built-in | tar → built-in | built-in → `System32\tar.exe` |
| zip create | zip → bsdtar → python3 → built-in | zip → python3 → bsdtar → built-in | same as Linux | built-in → tar.exe → PowerShell |
| zip read | bsdtar → unzip → python3 → built-in | python3 → bsdtar → built-in → unzip | same as Linux | built-in → tar.exe → PowerShell |
| chmod | POSIX bits | POSIX bits | POSIX bits (DrvFs needs `metadata` mount option) | read-only attribute only (reported in result) |
| Symlinks | yes | yes | yes | dir → junction fallback; file links need Developer Mode (`PRIVILEGE_REQUIRED`) |
| Disk usage | statfs + df/du | statfs + df/du | statfs + df/du | statfs + JS walk |
| cmd.exe cwd | – | – | Linux dirs via `pushd` (mapped drive) | native |
| Screenshot | `screencapture` | X11: maim → scrot → import (ImageMagick) → gnome-screenshot → spectacle; Wayland: grim → gnome-screenshot → spectacle | **Windows desktop** via `powershell.exe` interop (Linux tools as fallback) | PowerShell + System.Drawing |
| diff_files / grep / find | pure JS (same output everywhere) | | | |

"built-in" is `dist/platform/archive-cli.js`, a pure Node.js zip/tar.gz implementation (UTF-8 names,
no external tools). It comes first on Windows because `tar.exe` mangles non-ASCII names, and is the
last resort elsewhere. Archive tools run under a UTF-8 locale; `extract_archive` refuses archives with
entries that would land outside the destination (`ACCESS_DENIED`) and `create_archive` refuses sources
containing links that lead outside the roots.

`screenshot`: captures every monitor at native resolution (DPI-aware on Windows) into a temp directory,
validates the file (real PNG/JPEG, non-empty), optionally writes a copy to `path` with owner-only
permissions, returns the image (max 5 MB; use `format: "jpeg"` for big screens) and always removes the
temp directory. Requirements by OS: **macOS** – Screen Recording permission for the app that launched the
server; **Linux** – the server must see the desktop (`DISPLAY` or `WAYLAND_DISPLAY`/`XDG_RUNTIME_DIR`) and one
capture tool must be installed (a systemd service has no `DISPLAY` unless you set it); **Windows** – start the
server from a logged-in desktop session (a Windows service runs in session 0 and cannot capture); **WSL** –
Windows interop must work (`powershell.exe`), the Windows desktop is captured. Without these the tool returns
`DEPENDENCY_MISSING` / `COMMAND_FAILED` with a hint, and `get_platform_info` shows the usable backend under
`capabilities.screenshot` (`null` = none).

`run_command`: stdin is closed (commands reading it get EOF), the whole process tree is killed on
timeout, and output beyond `--max-output` stops the command and is returned with an
`[output truncated ...]` note.

## Manual quick start

Use this if you don't want the wizard (step-by-step version: [docs/INSTALL.md](docs/INSTALL.md)). Requires
Node.js ≥ 20.12.

```bash
npm install          # also builds (prepare)
cp .env.example .env # then edit it (see Configuration)
npm start            # HTTP on 127.0.0.1:8123, loads ./.env
npm run start:stdio  # stdio
npm run dev          # tsx watch (HTTP)
```

Not published to npm yet — don't run `npx -y local-mcp-server` (it would fetch whatever package owns that name
on the registry). To get a global `local-mcp-server` command, install from a local tarball:

```bash
npm pack                                    # -> local-mcp-server-1.0.0.tgz
npm install -g ./local-mcp-server-1.0.0.tgz
```

Connecting apps: local apps → [docs/INSTALL.md](docs/INSTALL.md#3-connect-desktop-and-cli-apps); web platforms →
[docs/EXPOSE.md](docs/EXPOSE.md) then [docs/WEB-AI-CLIENTS.md](docs/WEB-AI-CLIENTS.md).

## Configuration

Precedence: **CLI flag > environment variable > default**. In HTTP mode `./.env` (current directory) is loaded
automatically; in stdio mode it is not — use `--env-file <file>` or the client's `env` block.

```text
local-mcp-server [options] [allowed-root ...]      # or: node dist/index.js [options] [allowed-root ...]
```

| Flag | Env | Default | Description |
|---|---|---|---|
| `--transport stdio\|http` (`-t`), `--stdio`, `--http` | `MCP_TRANSPORT` | `http` | Transport (`sse`, `streamable-http` are aliases of `http`) |
| `--port <n>` (`-p`) | `PORT`, `MCP_PORT` | `8123` | HTTP port (`0` = random) |
| `--host <addr>` | `MCP_HOST` | `127.0.0.1` | Bind address (`0.0.0.0` = all interfaces) |
| `--api-key <token>` | `MCP_API_KEY` | off | Accept `Authorization: Bearer <token>` |
| | `MCP_URL_API_KEY` | off | Accept `?key=<token>` in the URL (for web platforms that only take a URL) |
| `--no-auth` | `MCP_NO_AUTH` | `false` | Disable all auth (testing only) |
| `--tls-cert <f>` + `--tls-key <f>` | `MCP_TLS_CERT`, `MCP_TLS_KEY` | off | Serve HTTPS directly (both required) |
| `--allowed-roots a,b`, `--root <dir>` (repeatable), positional args | `MCP_ALLOWED_ROOTS` | home dir | Allowed folders (`,` or `;` separated). On WSL, `C:\x` is accepted (→ `/mnt/c/x`) |
| `--deny <path>` (repeatable) | `MCP_DENY_PATHS` | none | Paths blocked even inside an allowed root |
| `--enable-shell` / `--disable-shell` | `MCP_ENABLE_SHELL` | on | `run_command` (returns `DISABLED` when off) |
| `--enable-screenshot` / `--disable-screenshot` | `MCP_ENABLE_SCREENSHOT` | on | `screenshot` (returns `DISABLED` when off) |
| `--command-timeout <ms>` | `MCP_COMMAND_TIMEOUT` | `30000` | Command timeout |
| `--max-output <bytes>` | `MCP_MAX_OUTPUT` | `1048576` | Max command output |
| | `MCP_LOG_REQUESTS` | `true` | Log every JSON-RPC request: tool name, arguments, duration, result/error (see below). `false` turns it off |
| `--shell-prewarm <n>` | `MCP_SHELL_PREWARM` | `1` | Windows: PowerShell processes kept ready for `run_command` (~30 ms instead of ~230 ms per command). `0` = off |
| `--session-idle-timeout <ms>` | `MCP_SESSION_IDLE_TIMEOUT` | `14400000` | HTTP: close Streamable HTTP sessions idle this long (clients that never send `DELETE`). `0` = never |
| `--json-response` | `MCP_JSON_RESPONSE` | `false` | HTTP: answer `POST /mcp` with one JSON body instead of an SSE stream (for proxies/clients that buffer SSE; no progress notifications) |
| `--env-file <file>` | | | Load an env file (any mode) |

If `--root` or positional roots are given, `MCP_ALLOWED_ROOTS` is ignored (`--allowed-roots` is merged with them).
In stdio mode stdout carries only JSON-RPC; all logs go to stderr.

### HTTP endpoints

| Path | Purpose |
|---|---|
| `POST/GET/DELETE /mcp` | **Streamable HTTP** — use this. `GET /mcp` without `mcp-session-id` is served as legacy SSE |
| `GET /sse` + `POST /messages?sessionId=…` | Legacy HTTP+SSE (spec 2024-11-05) |
| `POST /`, `GET /` | Streamable HTTP; `GET /` returns server info, or SSE with `Accept: text/event-stream` |
| `GET /health` | Health check, **no auth**; returns only status/server/version |

With a key configured, a request without credentials gets `401`, a wrong key `403`.

### Request log

Besides the HTTP access line (`📡 POST /mcp → 200 2.1ms`), every JSON-RPC request is logged with the tool name, the
arguments the client sent, the duration and the outcome. A call that fails argument validation is still HTTP 200,
so this is where you see **which tool and which parameter** was wrong. `[xxxxxxxx]` is the first 8 characters of
the session id (`-` before one exists).

```text
🔧 [bde5aa98] list_directory {"path":".","show_hidden":null}
❌ [bde5aa98] list_directory FAILED 1ms: MCP error -32602: Input validation error: Invalid arguments for tool list_directory: Expected boolean, received null at show_hidden
🔧 [bde5aa98] run_command {"command":"echo hi"}
✅ [bde5aa98] run_command ok 258ms text(4 B)
⏳ [bde5aa98] grep still running after 10s            # no answer yet: slow tool
🚫 [bde5aa98] client cancelled request 7 (tools/call grep) after 31250ms   # the client gave up
```

Argument values whose key looks like a secret (`key`, `token`, `password`, …) are masked, strings over 200
characters are shortened and the whole argument line is capped at 1000 characters. Set `MCP_LOG_REQUESTS=false` to
turn the request log off.

### Performance

Tool calls are on an agent's critical path, so the server is tuned for latency:

- **Fast start** (stdio clients spawn one process per session): only the selected transport is loaded (stdio never
  loads express), `--help`/`--version` load nothing heavy, and Node's on-disk V8 compile cache is enabled
  (Node ≥ 22.1; `NODE_DISABLE_COMPILE_CACHE=1` turns it off).
- **Pre-warmed PowerShell** on Windows (`MCP_SHELL_PREWARM`): a PowerShell with its runtime loaded waits for the
  next command, so `run_command` skips the ~200 ms start-up. Same exit codes, errors, cwd and Unicode as a fresh
  process; when none is ready (bursts of parallel calls) a fresh one is started as before.
- **Tools**: `grep` reads files concurrently, skips binary files and rejects non-matching files with one scan of
  the whole text; `list_directory`, `directory_tree` and `read_multiple_files` work in parallel;
  `head_file`, `file_info` and ranged `read_file` count lines on raw bytes instead of decoding the whole file;
  JSON results are compact (fewer bytes and tokens).
- **HTTP**: auth runs before the request body is parsed, keep-alive outlasts typical tunnel/proxy idle timeouts
  (65 s), CORS preflights are cached for a day, idle sessions are closed.

Measure on your machine with `npm run build && node scripts/bench.mjs` (stdio and HTTP, p50/p95 per tool).
Before/after numbers: [docs/BENCHMARK.md](docs/BENCHMARK.md).

## Common commands

Run inside the project folder.

| Command | What it does |
|---|---|
| `./setup.sh` / `setup.cmd` | Run the setup wizard again |
| `npm run start:bg` | Start the HTTP server in the background (logs to `server.log`) |
| `npm stop` | Stop this project's server, however it was started (`start:bg`, `npm start`, setup) |
| `npm run restart:bg` | Restart in the background (e.g. after editing `.env`) |
| `npm run status` | Show whether it is running |
| `npm run logs` | Follow the log |
| `npm start` / `npm run start:stdio` | Run in the foreground (HTTP / stdio) |
| `curl http://localhost:8123/health` | Check the HTTP server answers |

## Security

The server can **read, write and delete files, change permissions, extract archives, take screenshots and run
arbitrary commands** (`run_command`) as the user running it. Anyone who can reach the endpoint with a valid key —
or a prompt injection in a file or page the AI reads — gets that power inside the allowed roots.

**Built-in protections**

- **Path sandbox**: every file operation is restricted to the allowed roots (relative paths resolve against the
  first root).
- **Deny list**: `--deny` / `MCP_DENY_PATHS` blocks paths even inside a root (e.g. `--root ~ --deny ~/.ssh`). The
  setup wizard prefills credentials folders and the project's own `.env`.
- **Symlink protection**: symlinks/junctions resolving outside the roots (or into denied paths) are rejected,
  including dangling links whose target would be created; `delete`/`move` act on a link itself, never its target;
  an allowed root itself cannot be deleted or moved.
- **Auth**: `MCP_API_KEY` (Bearer header) and/or `MCP_URL_API_KEY` (`?key=`), compared in constant time.
  `--no-auth` disables both — development only.
- **Screen privacy**: temp captures are deleted immediately; saved copies are owner-only (`0600`).
- **No shell interpolation** for internal commands (archives, df/du); timeouts and output limits on every
  spawned process; `run_command` gets a closed stdin and its whole process tree is killed on timeout.

**Recommendations**

1. Prefer **stdio** whenever the app supports it: no port is opened at all.
2. For HTTP keep `MCP_HOST=127.0.0.1` and always set a key (the wizard generates long random ones).
3. Narrow the allowed roots to the folders you actually need; don't leave the default (whole home folder).
4. When exposing through a tunnel, also consider `MCP_ENABLE_SHELL=false` and `MCP_ENABLE_SCREENSHOT=false`, and
   treat the `?key=` URL as a password — see the [exposure checklist](docs/EXPOSE.md#security-checklist).
5. Stop the server and tunnel when not in use (`npm stop`).
6. Never commit `.env`. Rotate the keys (re-run setup) if you suspect a leak.
7. Watch `npm run logs`: every request is logged with method, path and status.

## Testing

```bash
npm test          # builds, then runs vitest (unit + integration + stdio/HTTP end-to-end)
npm run test:e2e  # builds, then runs the end-to-end tool matrix (test/e2e/matrix.mjs)
npm run typecheck
```

`test/e2e/matrix.mjs` is plain Node (no vitest), so it runs wherever the server runs — copy the
package to a Windows/macOS/container host and run `node test/e2e/matrix.mjs [--expect-kind windows]
[--transport stdio|http|all] [--filter regex] [--json out.json] [--verbose]`. It spawns the built
server over stdio and over HTTP (with an API key), builds a fixture tree in a temp root (unicode,
emoji, spaces, leading dashes, CRLF/BOM/no-newline, binary, 12 MB, >260-char paths, links and
junctions pointing outside, zip-slip/tar-slip archives) and calls **every tool from `tools/list`**
with path, file and command variants — failing if a listed tool has no case. Each case ends as
`pass`, `limitation` (the host cannot do it and the documented structured error/fallback was
asserted, e.g. `zsh` not installed → `DEPENDENCY_MISSING`, file symlinks without Developer Mode →
`PRIVILEGE_REQUIRED`) or `fail`. On WSL it also exercises `C:\` / `c:/` / `\\wsl.localhost\`
paths against a Windows-side temp root, Windows shells via interop and cross-device moves.

Tests cover detection for all four platforms with mocked inputs, the adapter factory, a snapshot
proving the tool list is identical for every adapter, Windows/WSL path and command building, the
JS diff against GNU `diff -u`, real tool runs on the host, and (on WSL/Windows) real
PowerShell execution of the Windows adapter's command lines.

```bash
curl http://localhost:8123/health   # status/version only; no config is exposed
```
