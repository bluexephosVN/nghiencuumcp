# Install and connect desktop / CLI apps

**English** · [Tiếng Việt](INSTALL-VI.md)

How to install `local-mcp-server` by hand on macOS, Linux, WSL and Windows, and connect the AI apps that run on
your own machine. For web platforms (gemini.google.com, ChatGPT, Claude.ai, Perplexity web) see
[EXPOSE.md](EXPOSE.md) and [WEB-AI-CLIENTS.md](WEB-AI-CLIENTS.md). All flags and environment variables are listed
in the [README](../README.md#configuration).

> Read the [Security](../README.md#security) section first. This server lets the AI **read/write/delete files**
> in the allowed folders and **run shell commands** (`run_command`) as the user running it.

Client information was collected in October–December 2026. Apps change their menus and plans often; anything
marked **(unverified)** should be checked against the linked official docs.

---

## 1. Before you start

**Open a terminal** — every command below is typed there:

- **macOS:** `Cmd + Space`, type "Terminal", Enter.
- **Ubuntu / Linux:** `Ctrl + Alt + T`.
- **Windows:** `Win`, type "PowerShell", Enter.

**Words you will see**

| Term | Meaning |
|---|---|
| **MCP** | Model Context Protocol — the standard AI apps use to talk to tools like this server |
| **stdio** | The app starts the server itself on the same machine. No network port, no key. **Recommended** for local apps |
| **HTTP** | The server runs on its own and apps connect by URL. Needed for web platforms (through a tunnel) |
| **Allowed roots** | Folders the server may access. Everything else is blocked |
| **Deny list** | Paths blocked even inside an allowed root (e.g. `~/.ssh`) |
| **API key** | A long random password protecting the HTTP server |
| **`dist/index.js`** | The built server file that app configs point to |

## 2. Install

### Recommended: setup wizard

```bash
./setup.sh      # macOS, Linux, WSL
```

```bat
setup.cmd       :: Windows
```

It installs Node.js if needed, builds the server, writes `.env` and starts it. See the
[README](../README.md#one-command-setup). The rest of this section is the manual route.

### Requirements

- **Node.js ≥ 20.12** (needed for `.env` loading) with npm. Check with `node -v`.
- Optional: `zip`/`unzip` or `python3` for archive tools (not required — the server has a built-in zip/tar.gz
  implementation; Windows uses it first, then `tar.exe` / PowerShell).

### Install Node.js

| OS | Command |
|---|---|
| macOS | `brew install node`, or the LTS `.pkg` from <https://nodejs.org> |
| Ubuntu / Debian | `curl -fsSL https://deb.nodesource.com/setup_22.x \| sudo -E bash - && sudo apt install -y nodejs` (apt's own `nodejs` is often too old) |
| Any Linux / macOS without admin rights | nvm: <https://github.com/nvm-sh/nvm>, then `nvm install --lts` |
| Windows | `winget install OpenJS.NodeJS.LTS`, or the LTS `.msi` from <https://nodejs.org>. Open a new PowerShell afterwards |

### Option A: build from source

```bash
git clone <repo-url> local-mcp-server
cd local-mcp-server
npm install        # the "prepare" script builds automatically; output in dist/
node dist/index.js --help
```

The entry point is `dist/index.js`. Any client can point at the absolute path of this file.

### Option B: tarball, installed globally

The package is **not published to the npm registry** (`npm view local-mcp-server` returns 404), so use a
tarball you build yourself:

```bash
npm pack                                   # creates local-mcp-server-1.0.0.tgz
npm install -g ./local-mcp-server-1.0.0.tgz
local-mcp-server --version                 # 1.0.0
```

- The tarball already contains `dist/`; if npm 11 warns `allow-scripts ... (prepare: npm run build)` you can
  ignore it.
- To avoid the system prefix: `npm install -g --prefix ~/.local ./local-mcp-server-1.0.0.tgz` (binary at
  `~/.local/bin/local-mcp-server`).

### Option C: `npx` with a tarball

```bash
npx -y --package=/abs/path/local-mcp-server-1.0.0.tgz local-mcp-server --stdio ~/projects
```

> Do **not** run `npx -y local-mcp-server` without `--package`: it downloads the package **with that name from
> the npm registry**. It doesn't exist today, so it fails; if someone registers the name later, you would run
> **their code**.

### Notes per OS

| OS | Notes |
|---|---|
| **macOS** | GUI apps (Claude Desktop, Cursor…) **don't read your shell `PATH`**; if Node came from nvm, use the absolute path to `node` (`which node`). Screenshots need Screen Recording permission for the app that starts the server |
| **Linux** | Screenshots need a desktop session and one of maim/scrot/ImageMagick/gnome-screenshot/spectacle (X11) or grim (Wayland) |
| **WSL** | Install Node **inside** WSL (not Windows' Node via `/mnt/c`). Windows paths like `C:\Users\me` are accepted in `--root`. See [section 4](#4-wsl--windows-apps) |
| **Windows** | In JSON configs escape backslashes (`"C:\\Users\\me\\projects"`) or use `/`. If a client can't find `npx`, use `"command": "npx.cmd"` or `cmd /c npx …`. The default shell for `run_command` is PowerShell 5 |

Windows PowerShell example:

```powershell
cd C:\src\local-mcp-server
npm install
node dist\index.js --stdio C:\Users\me\projects
# HTTP, localhost only:
$env:MCP_API_KEY = "change-to-a-random-string"
node dist\index.js --http --host 127.0.0.1 --root C:\Users\me\projects
```

---

## 3. Connect desktop and CLI apps

### Choose a transport

- **stdio**: the app starts the server as a child process on the same machine. No port, no auth. Use it for
  every local desktop/IDE app.
- **HTTP (Streamable HTTP)**: the server runs separately and apps connect by URL. Needed when the app runs in the
  **vendor's cloud** (see [WEB-AI-CLIENTS.md](WEB-AI-CLIENTS.md)), on another machine, or on Windows while the
  server is in WSL.

| Client | stdio | HTTP `/mcp` | Needs public HTTPS? | Auth with this server |
|---|---|---|---|---|
| Claude Desktop (config file) | Yes | via `mcp-remote` | No | none (stdio) |
| Claude Code | Yes | Yes | No | `--header` Bearer |
| Cursor | Yes | Yes | No | `headers` |
| VS Code Copilot | Yes | Yes | No | `headers` + `inputs` |
| Windsurf / Devin Desktop | Yes | Yes (`serverUrl`) | No | `headers` |
| Gemini CLI / Antigravity | Yes | Yes | No | `headers` |
| LM Studio | Yes | Yes | No | `headers` |
| Perplexity Mac app | Yes (needs PerplexityXPC) | | No | none |
| Web platforms (Gemini, ChatGPT, Claude.ai, Perplexity web) | No | Yes | **Yes** | `?key=` URL key — see [WEB-AI-CLIENTS.md](WEB-AI-CLIENTS.md) |

In the examples, `/abs/path/local-mcp-server` is your checkout, `/Users/me/projects` the folder the AI may access,
and `YOUR_KEY` your `MCP_API_KEY`. Replace them with your own paths.

### 3.1 Claude Desktop

File `claude_desktop_config.json` (Settings → Developer → Edit Config). After editing, **quit the app completely
and reopen it**.

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- Linux: `~/.config/Claude/claude_desktop_config.json` **(unverified**, not in the official page)
- Logs: macOS `~/Library/Logs/Claude/mcp*.log`, Windows `%APPDATA%\Claude\logs\mcp*.log`

```json
{
  "mcpServers": {
    "local-filesystem": {
      "command": "node",
      "args": ["/abs/path/local-mcp-server/dist/index.js", "--stdio", "/Users/me/projects"]
    }
  }
}
```

Native Windows:

```json
{
  "mcpServers": {
    "local-filesystem": {
      "command": "node",
      "args": ["C:\\src\\local-mcp-server\\dist\\index.js", "--stdio", "C:\\Users\\me\\projects"]
    }
  }
}
```

To point this file at an HTTP server use a shim (**unverified** whether the file accepts `url` directly):
`"command": "npx", "args": ["-y", "mcp-remote", "http://localhost:8123/mcp", "--header", "Authorization: Bearer ${MCP_API_KEY}"]`.

For Claude's **custom connectors** (claude.ai / Desktop / mobile, connected from Anthropic's cloud) see
[WEB-AI-CLIENTS.md](WEB-AI-CLIENTS.md#claude-claudeai).

Sources: <https://modelcontextprotocol.io/docs/develop/connect-local-servers>

### 3.2 Claude Code

```bash
# stdio (options go before the name; everything after -- is the server command)
claude mcp add --transport stdio local-fs --scope user -- \
  node /abs/path/local-mcp-server/dist/index.js --stdio /Users/me/projects

# HTTP
claude mcp add --transport http local-fs http://localhost:8123/mcp \
  --header "Authorization: Bearer $MCP_API_KEY"

claude mcp list      # check; inside a session use /mcp
```

On Windows PowerShell use a backtick `` ` `` instead of `\` for line continuation. Scopes: `local` (default,
per project in `~/.claude.json`), `project` (`.mcp.json` at the repo root, shared with the team), `user`
(`~/.claude.json`). On native Windows, npx-based servers run via `cmd /c npx ...` **(unverified)**.
Source: <https://code.claude.com/docs/en/mcp>

### 3.3 Cursor

Global: `~/.cursor/mcp.json` (Windows `%USERPROFILE%\.cursor\mcp.json`). Per project: `.cursor/mcp.json`. Restart
Cursor after saving.

```json
{
  "mcpServers": {
    "local-fs": {
      "type": "stdio",
      "command": "node",
      "args": ["/abs/path/local-mcp-server/dist/index.js", "--stdio", "${workspaceFolder}"]
    },
    "local-fs-http": {
      "url": "http://localhost:8123/mcp",
      "headers": { "Authorization": "Bearer ${env:MCP_API_KEY}" }
    }
  }
}
```

Source: <https://cursor.com/docs/context/mcp>

### 3.4 VS Code + GitHub Copilot

Workspace: `.vscode/mcp.json` (the key is **`servers`**, not `mcpServers`). User: command "MCP: Open User
Configuration". User file paths **(unverified)**: macOS `~/Library/Application Support/Code/User/mcp.json`,
Windows `%APPDATA%\Code\User\mcp.json`, Linux `~/.config/Code/User/mcp.json`.

```json
{
  "inputs": [
    { "type": "promptString", "id": "mcp-key", "description": "MCP API key", "password": true }
  ],
  "servers": {
    "local-fs": {
      "type": "stdio",
      "command": "node",
      "args": ["/abs/path/local-mcp-server/dist/index.js", "--stdio", "${workspaceFolder}"]
    },
    "local-fs-http": {
      "type": "http",
      "url": "http://localhost:8123/mcp",
      "headers": { "Authorization": "Bearer ${input:mcp-key}" }
    }
  }
}
```

`${workspaceFolder}` is the folder open in VS Code. With Copilot Business/Enterprise the organization must enable
the **"MCP servers in Copilot"** policy. In a **WSL remote** window, stdio servers run inside WSL directly.
Sources: <https://code.visualstudio.com/docs/copilot/customization/mcp-servers>,
<https://code.visualstudio.com/docs/agents/reference/mcp-configuration>,
<https://docs.github.com/en/copilot/how-tos/administer-copilot/manage-mcp-usage/configure-mcp-server-access>

### 3.5 Windsurf (now Devin Desktop)

Current docs: macOS/Linux `~/.config/devin/mcp_config.json`, Windows `%APPDATA%\devin\mcp_config.json`. Older
versions use `~/.codeium/windsurf/mcp_config.json` (Windows `%USERPROFILE%\.codeium\windsurf\mcp_config.json`).
Which file your install reads is **unverified**. The new "Devin Local" agent may use the Devin CLI config.

```json
{
  "mcpServers": {
    "local-fs": {
      "command": "node",
      "args": ["/abs/path/local-mcp-server/dist/index.js", "--stdio", "/Users/me/projects"]
    },
    "local-fs-http": {
      "serverUrl": "http://localhost:8123/mcp",
      "headers": { "Authorization": "Bearer ${env:MCP_API_KEY}" }
    }
  }
}
```

The total tool limit is 100 (this server has 34). Team admins can restrict servers with an allowlist.
Sources: <https://docs.devin.ai/desktop/cascade/mcp>, <https://docs.devin.ai/desktop/devin-desktop-faq>

### 3.6 Gemini CLI / Antigravity CLI

Gemini CLI was replaced by Antigravity CLI for free / Google One accounts (from 2026-06-18).

**Gemini CLI**: `~/.gemini/settings.json` (Windows `%USERPROFILE%\.gemini\settings.json`), or
`.gemini/settings.json` per project.

```json
{
  "mcpServers": {
    "local-fs": {
      "command": "node",
      "args": ["/abs/path/local-mcp-server/dist/index.js", "--stdio", "/Users/me/projects"]
    },
    "local-fs-http": {
      "httpUrl": "http://localhost:8123/mcp",
      "headers": { "Authorization": "Bearer YOUR_KEY" }
    }
  }
}
```

Or: `gemini mcp add -s user -t http -H "Authorization: Bearer YOUR_KEY" local-fs http://localhost:8123/mcp`.
In Gemini CLI `httpUrl` is Streamable HTTP and `url` is SSE.

**Antigravity CLI / IDE**: global `~/.gemini/config/mcp_config.json`, workspace `.agents/mcp_config.json`. It
only accepts **`serverUrl`** (not `url` / `httpUrl`):

```json
{
  "mcpServers": {
    "local-fs": { "command": "node", "args": ["/abs/path/local-mcp-server/dist/index.js", "--stdio", "/Users/me/projects"] },
    "local-fs-http": { "serverUrl": "http://localhost:8123/mcp", "headers": { "Authorization": "Bearer YOUR_KEY" } }
  }
}
```

Sources: <https://geminicli.com/docs/tools/mcp-server/>, <https://antigravity.google/docs/mcp?tab=cli>

### 3.7 LM Studio (≥ 0.3.17)

File `~/.lmstudio/mcp.json` (Windows `%USERPROFILE%\.lmstudio\mcp.json`); in the app: right sidebar → Program →
Install → Edit mcp.json.

```json
{
  "mcpServers": {
    "local-fs": {
      "command": "node",
      "args": ["/abs/path/local-mcp-server/dist/index.js", "--stdio", "/Users/me/projects"]
    },
    "local-fs-http": {
      "url": "http://localhost:8123/mcp",
      "headers": { "Authorization": "Bearer YOUR_KEY" }
    }
  }
}
```

Supported transports and OAuth are not documented **(unverified)**. Source: <https://lmstudio.ai/docs/app/mcp>

### 3.8 Perplexity Mac app

Use the Mac App Store version and install the **PerplexityXPC** helper (the app is sandboxed and cannot spawn
processes itself), then restart the app. Settings → Connectors → Add Connector → *Simple* tab: enter a name and
the full command:

```text
/opt/homebrew/bin/node /abs/path/local-mcp-server/dist/index.js --stdio /Users/me/projects
```

Wait for "Running", then enable the connector under *Sources* on the home screen. Windows/Linux apps don't appear
to support local MCP **(unverified)**. For Perplexity **web**, see [WEB-AI-CLIENTS.md](WEB-AI-CLIENTS.md#perplexity-web).
Source: <https://9to5mac.com/2025/07/25/perplexity-for-mac-now-supports-mcp-and-you-should-check-it-out/>

---

## 4. WSL ↔ Windows apps

Windows apps (Claude Desktop, Cursor, Windsurf, LM Studio, VS Code in a normal window) launch `command` the
Windows way: `node` is Windows' Node, and `/home/...` paths don't exist there. Two ways around it.

**Option 1: launch through `wsl.exe`** (tested with `cmd.exe /c wsl.exe ...`, initialize answered):

```json
{
  "mcpServers": {
    "local-fs-wsl": {
      "command": "wsl.exe",
      "args": [
        "-d", "Ubuntu", "-e",
        "/usr/bin/node",
        "/home/<user>/local-mcp-server/dist/index.js",
        "--stdio", "/home/<user>/projects"
      ]
    }
  }
}
```

- `-e` runs the binary directly, without a shell, so **use the absolute path to node** (`which node` in WSL).
  List distros with `wsl -l -v`.
- **nvm**: node is not on `PATH` outside a login shell. Use `/home/<user>/.nvm/versions/node/vXX.Y.Z/bin/node`, or
  `"args": ["-d", "Ubuntu", "--", "bash", "-lc", "node /home/<user>/local-mcp-server/dist/index.js --stdio"]`.
  `bash -lc` runs `.profile`/`.bashrc`; anything they **print to stdout** (banners, echo) breaks JSON-RPC, so
  prefer `-e`.
- **Environment variables** from the client's `env` block are **not passed into WSL** unless listed in
  `WSLENV`: `"env": { "MCP_COMMAND_TIMEOUT": "60000", "WSLENV": "MCP_COMMAND_TIMEOUT/u" }` (client behaviour
  may vary, **unverified**). Passing flags (`--command-timeout 60000`) is simpler.
- The first WSL VM start can be slow and exceed the client's timeout ("server disconnected"); reopen the client.

**Option 2: HTTP over localhost.** Run the server in WSL (the setup wizard does this) and point the Windows app at
`http://localhost:8123/mcp` with the Bearer key. WSL2 forwards localhost (tested: `Invoke-WebRequest
http://localhost:<port>/health` from PowerShell returns 200). If Windows can't reach it (depends on WSL network
settings), enable mirrored networking, or bind `0.0.0.0` **with a key**.

VS Code / Cursor opened in a **WSL remote window** run stdio inside WSL directly; neither option is needed.

---

## 5. Check and troubleshoot

### Quick checks

```bash
node dist/index.js --version
curl http://localhost:8123/health        # always open; returns only status/version
curl -i -X POST http://localhost:8123/mcp -H 'Content-Type: application/json' -d '{}'
# with a key set: no credentials -> 401 "Missing Authorization header or key parameter"; wrong key -> 403
```

MCP initialize with curl (Bearer):

```bash
curl -s -D - -X POST http://localhost:8123/mcp \
  -H "Authorization: Bearer $MCP_API_KEY" \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'
# take the mcp-session-id header and send notifications/initialized, tools/list… with it
```

stdio:

```bash
echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}' \
  | node dist/index.js --stdio ~/projects
```

**MCP Inspector:**

```bash
npm run inspector                                       # stdio, from the source folder
npx @modelcontextprotocol/inspector node dist/index.js --stdio ~/projects
npx @modelcontextprotocol/inspector                    # then enter http://localhost:8123/mcp + Authorization header
```

Once connected, call **`get_platform_info`** to see the detected platform, available shells, allowed roots and
whether shell/screenshot are enabled.

### Common problems

| Symptom | Cause / fix |
|---|---|
| stdio client reports a JSON parse error or "server disconnected" at startup | **stdout is polluted.** The server logs only to stderr, but wrappers (`bash -lc` with a chatty `.bashrc`, nvm banners, `npx` install prompts) may print to stdout. Use `node` by absolute path, `npx -y`, or `wsl.exe -e` |
| `spawn node ENOENT` / `npx` not found | GUI apps don't use your shell `PATH`. Use the absolute path to `node`; on Windows use `npx.cmd` |
| `npx -y local-mcp-server` gives 404 | Not on npm. Use a tarball or `node dist/index.js` ([Option C](#option-c-npx-with-a-tarball)) |
| `EADDRINUSE` | Port 8123 is taken. `npm run status`, then `npm stop` if it's this project's server; otherwise change `PORT` |
| 401 / 403 | Missing / wrong key. The header must be exactly `Authorization: Bearer <MCP_API_KEY>`; the URL form is `?key=<MCP_URL_API_KEY>` |
| `400 No active session` | `GET /mcp` with an old `mcp-session-id` after a server restart; the client must re-initialize |
| `ACCESS_DENIED` on a file | Outside the allowed roots, in the deny list, or a symlink pointing outside. Edit `MCP_ALLOWED_ROOTS` / `MCP_DENY_PATHS` (or re-run setup), then `npm run restart:bg`. Relative paths resolve against the first root |
| `run_command` returns `DISABLED` | Shell is off (`--disable-shell` / `MCP_ENABLE_SHELL=false`) |
| `.env` has no effect in stdio mode | `.env` is auto-loaded only in HTTP mode (from the current directory). Use `--env-file /abs/.env` or the client's `env` block |
| `Invalid transport` / `Both --tls-cert and --tls-key …` | Check the flags; TLS needs both cert and key |
| Web platform can't connect | See [WEB-AI-CLIENTS.md → Troubleshooting](WEB-AI-CLIENTS.md#troubleshooting) |
