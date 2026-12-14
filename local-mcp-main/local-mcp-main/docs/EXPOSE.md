# Exposing the local server to the internet

**English** · [Tiếng Việt](EXPOSE-VI.md)

Web AI platforms (gemini.google.com, ChatGPT, Claude.ai, Perplexity web) run in the cloud, so they cannot
reach `http://localhost:8123`. They need a **public HTTPS URL**. The safest way to get one is a
**tunnel**: the server keeps listening on `127.0.0.1` only, and a small tunnel program opens an outbound
connection to a provider that gives you an HTTPS address.

```
gemini.google.com ──HTTPS──▶ tunnel provider ◀──outbound── tunnel client on your PC ──▶ 127.0.0.1:8123
```

> **Before you expose anything:** whoever has the URL **and** key can read, write and delete files in your
> allowed folders and (if enabled) run shell commands as you. Keep allowed folders narrow, keep the deny
> list, and stop the tunnel when you are not using it. See [Security checklist](#security-checklist).

Prerequisite: the server is running locally (`./setup.sh` or `setup.cmd` does this, or `npm run start:bg`).
Check it:

```bash
curl http://localhost:8123/health
```

Replace `8123` below if you chose another port during setup.

## Which option should I pick?

| Option | Account needed | URL stays the same | Good for |
|---|---|---|---|
| [Cloudflare quick tunnel](#option-1-cloudflare-quick-tunnel-fastest) | No | No, new URL every run | Trying it out |
| [Cloudflare named tunnel](#option-2-cloudflare-named-tunnel-fixed-domain) | Free Cloudflare account + a domain on Cloudflare | Yes | Daily use |
| [ngrok](#option-3-ngrok) | Free ngrok account | Yes (1 free static domain) | Daily use without your own domain |
| [Tailscale Funnel](#option-4-tailscale-funnel) | Free Tailscale account | Yes | If you already use Tailscale |

All options work on macOS, Linux, WSL and Windows. In **WSL2**, `localhost` is shared with Windows, so you can
run the tunnel either inside WSL or on Windows.

## Option 1: Cloudflare quick tunnel (fastest)

Install `cloudflared`:

| OS | Command |
|---|---|
| macOS | `brew install cloudflared` |
| Windows | `winget install --id Cloudflare.cloudflared` |
| Debian / Ubuntu / WSL | the setup wizard can download it to `~/.local/bin`, or see <https://pkg.cloudflare.com> |
| Other Linux | download `cloudflared-linux-amd64` (or `-arm64`) from <https://github.com/cloudflare/cloudflared/releases/latest>, `chmod +x` it and put it on your `PATH` |

Run:

```bash
cloudflared tunnel --url http://localhost:8123
```

It prints a line like `https://random-words-here.trycloudflare.com`. Your MCP endpoint is:

```
https://random-words-here.trycloudflare.com/mcp?key=<MCP_URL_API_KEY>
```

- Keep this terminal open. Ctrl+C stops the tunnel.
- The URL **changes every time** you restart it, so you must update the AI platform each time.
- Quick tunnels **do not support SSE**: always use `/mcp`, not `/sse`.

## Option 2: Cloudflare named tunnel (fixed domain)

Requires a free Cloudflare account with a domain whose DNS is on Cloudflare.

**A. From the dashboard (easiest, also works on Windows):**

1. Cloudflare dashboard → **Zero Trust** → **Networks** → **Tunnels** → **Create a tunnel** → *Cloudflared*.
2. Name it (e.g. `local-mcp`). The page shows an install command containing a **token**.
3. Under **Public hostname**, add e.g. `mcp.example.com` → service `HTTP` → `localhost:8123`.
4. Run the connector with that token:

   ```bash
   cloudflared tunnel --no-autoupdate run --token <TOKEN>
   ```

   To keep it running after reboot, install it as a service instead:
   `sudo cloudflared service install <TOKEN>` (macOS/Linux) or `cloudflared.exe service install <TOKEN>`
   from an admin PowerShell (Windows).

   Tip: save the token to a file with owner-only permissions and use `--token-file <file>` so it does not
   appear in your shell history or process list.

**B. From the command line:**

```bash
cloudflared tunnel login                         # opens a browser, pick your domain
cloudflared tunnel create local-mcp
cloudflared tunnel route dns local-mcp mcp.example.com
cloudflared tunnel run --url http://localhost:8123 local-mcp
```

Your endpoint: `https://mcp.example.com/mcp?key=<MCP_URL_API_KEY>`

Optional extra protection: put a **Cloudflare Access** policy in front of the hostname. Note that most web AI
platforms cannot log in through Access, so only use it with clients that can send Access service-token
headers.

## Option 3: ngrok

1. Sign up at <https://ngrok.com>, install it (`brew install ngrok`, `winget install ngrok.ngrok`, or the
   download page) and copy your authtoken from the dashboard.
2. Claim your free static domain in the dashboard (**Domains**).
3. Run:

   ```bash
   ngrok config add-authtoken <TOKEN>
   ngrok http 8123 --url=<your-name>.ngrok-free.app
   ```

Your endpoint: `https://<your-name>.ngrok-free.app/mcp?key=<MCP_URL_API_KEY>`

If a platform gets an HTML "You are about to visit..." page instead of JSON, that is ngrok's free-tier browser
warning; it usually affects only browsers, but if it hits your AI platform, use Cloudflare instead.

## Option 4: Tailscale Funnel

Requires Tailscale ≥ 1.52, logged in, and Funnel allowed in your tailnet policy (the first run prints a link to
enable it).

```bash
tailscale funnel --bg 8123      # → https://<machine>.<tailnet>.ts.net
tailscale funnel status
tailscale funnel reset          # turn it off
```

Your endpoint: `https://<machine>.<tailnet>.ts.net/mcp?key=<MCP_URL_API_KEY>`

If only your own devices need access (e.g. a desktop client on your laptop), use `tailscale serve --bg 8123`
instead: it is reachable only inside your tailnet, not from the internet.

## Option 5: your own HTTPS certificate

If the machine has a public IP and a domain with a certificate (e.g. from Let's Encrypt), the server can serve
HTTPS itself:

```bash
MCP_TLS_CERT=/path/fullchain.pem MCP_TLS_KEY=/path/privkey.pem npm run start:bg
```

You then also need `MCP_HOST=0.0.0.0` and a firewall/router port-forward. A tunnel is simpler and does not open
any inbound port, so prefer options 1–4.

## Test the public URL

From any machine:

```bash
URL=https://<your-public-host>
KEY=<MCP_URL_API_KEY>

curl -s "$URL/health"                                  # {"status":"ok",...}
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$URL/mcp"   # 401 = auth is on (good)
curl -s -X POST "$URL/mcp?key=$KEY" \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'
# → a response containing "serverInfo"
```

If `/health` works but `/mcp?key=...` gives `403`, the key is wrong. If nothing answers, check that both the
server (`npm run status`, `npm run logs`) and the tunnel are running.

## Security checklist

- **Never** set `MCP_NO_AUTH=true` on an exposed server.
- Keep `MCP_HOST=127.0.0.1`; the tunnel reaches it locally.
- Allow only the folders the AI really needs; keep `.ssh`, cloud credentials and the project's own `.env` in
  `MCP_DENY_PATHS` (the setup wizard prefills these).
- Consider `MCP_ENABLE_SHELL=false` when exposing publicly: without shell, a leaked key can only touch files
  in the allowed folders.
- The `?key=` value travels inside the URL, so it can end up in the AI platform's settings, tunnel provider
  logs and browser history. Treat the whole URL as a password. To rotate: run setup again, choose
  *Auto-generate a new key*, then update the URL on every platform.
- Stop what you are not using: `npm stop` for the server (works however it was started), Ctrl+C / `tailscale funnel reset` for the tunnel.
- Watch `npm run logs`: every request is logged with method, path and status.

Next: [connect the endpoint to gemini.google.com and other web AI platforms](WEB-AI-CLIENTS.md).
