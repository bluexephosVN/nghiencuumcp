# Using the MCP endpoint on gemini.google.com and other web AI platforms

**English** · [Tiếng Việt](WEB-AI-CLIENTS-VI.md)

After [setup](../README.md#one-command-setup) and [exposing the port](EXPOSE.md) you have:

| Value | Where to find it | Used by |
|---|---|---|
| Public host | Printed by your tunnel, e.g. `https://mcp.example.com` | Web platforms |
| `MCP_URL_API_KEY` | Printed at the end of setup; also in `.env` | Web platforms that accept only a URL (`?key=`) |
| `MCP_API_KEY` | Printed at the end of setup; also in `.env` | Clients that can send an `Authorization: Bearer` header |

Most web platforms let you paste **only a URL**: they offer OAuth or "no authentication" but no field for a
static API key. This server handles that with the URL key. The URL you paste is:

```
https://<public-host>/mcp?key=<MCP_URL_API_KEY>
```

Choose **No authentication / None** in the platform's form: the key is already in the URL. Always use `/mcp`
(Streamable HTTP), not `/sse`.

To print the URL again later:

```bash
grep -E '^MCP_(URL_)?API_KEY=' .env      # macOS / Linux / WSL
```

```powershell
Select-String '^MCP_(URL_)?API_KEY=' .env  # Windows PowerShell
```

> Menus on these platforms change often. The steps below were checked against public documentation in
> December 2026; if a label differs, look for "Connected apps", "Connectors", "Apps" or "Custom MCP".

## Gemini (gemini.google.com)

Requirements (per Google's help page): a **personal** Google account (not work or school), **Keep Activity
turned on** (custom apps silently stop working when it is off), and the **web** app for setup. Availability may
be limited by country/age and rolls out gradually.

1. Open <https://gemini.google.com> on a desktop browser.
2. **Settings** → **Connected Apps** (if you do not see it, open **Personal Intelligence** first).
3. Under **Custom apps**, choose **Add a custom app**.
4. Name: e.g. `Local files`. MCP server URL: `https://<public-host>/mcp?key=<MCP_URL_API_KEY>`.
5. Save. If asked about sign-in/authentication, choose none: this server has no OAuth.
6. In a chat, type `@` and pick your app, then ask e.g. *"@Local files list the files in my Projects folder"*.
   Gemini asks you to confirm actions that change things (writes, deletes, commands).

Once connected on the web it also works in the Gemini mobile app. To disconnect: **Settings → Connected Apps** →
your app → unlink.

Gemini Enterprise (business) has a separate admin-managed flow; it supports Streamable HTTP only and needs a
certificate from a public CA (a tunnel provides one).

Sources: <https://support.google.com/gemini/answer/17209137>,
<https://docs.cloud.google.com/gemini/enterprise/docs/connectors/custom-mcp-server/set-up-custom-mcp-server>

## ChatGPT (chatgpt.com)

Requires a paid plan with **Developer mode** (Plus/Pro/Business/Enterprise/Edu on the web).

1. **Settings** → **Apps** (formerly *Connectors*) → **Advanced settings** → turn on **Developer mode**.
2. **Create app**: name it, MCP server URL `https://<public-host>/mcp?key=<MCP_URL_API_KEY>`,
   authentication **No authentication**. Tick the "I trust this application" box.
3. In each chat, enable the app from the **+** menu (or `@` its name). Enabling it in Settings is not enough.

ChatGPT supports only OAuth or no-auth, so the URL key is the way to protect this server. Whether Plus/Pro get
write actions or read-only, and support in the desktop app, are **unverified**. A newer flow at
chatgpt.com/plugins → *Add custom MCP server* appears to target Business/Enterprise/Edu **(unverified)**.

Sources: <https://developers.openai.com/apps-sdk/deploy/connect-chatgpt>,
<https://developers.openai.com/apps-sdk/build/auth>

## Claude (claude.ai)

Custom connectors work on claude.ai, Claude Desktop and mobile; Anthropic connects **from its cloud**, so the URL
must be public HTTPS (a tunnel), not `localhost`.

1. Pro/Max: **Settings** (or *Customize*) → **Connectors** → **Add custom connector**. Team/Enterprise: an Owner
   adds it under *Organization settings → Connectors*. The Free plan allows one custom connector.
2. Name it and paste `https://<public-host>/mcp?key=<MCP_URL_API_KEY>`. Leave the OAuth fields (under *Advanced
   settings*) empty. If your plan shows a field for fixed request headers, you can instead use
   `https://<public-host>/mcp` with `Authorization: Bearer <MCP_API_KEY>`.
3. In a chat, open the **+** / tools menu and enable the connector.

For Claude Desktop with a local stdio config (no tunnel), see [INSTALL.md](INSTALL.md#31-claude-desktop).

Source: <https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp>

## Perplexity (web)

**Settings** → **Connectors** → **Add custom connector** → **Remote**:

- URL: `https://<public-host>/mcp?key=<MCP_URL_API_KEY>`, transport **Streamable HTTP**, auth **None**; or
- URL `https://<public-host>/mcp` with auth **API Key** = `MCP_API_KEY` (if you get 401/403, the platform is
  not sending it as a Bearer header; use the `?key=` form instead).

You can also add Cloudflare Access service-token headers (`CF-Access-Client-Id` / `CF-Access-Client-Secret`).
On Enterprise an admin must enable *Allow members to add custom connectors*. Which plans include it is
**unverified**. For the Perplexity **Mac app** (local stdio) see [INSTALL.md](INSTALL.md#38-perplexity-mac-app).

Source: <https://www.perplexity.ai/help-center/en/articles/13915507-adding-custom-remote-connectors>

## Any other platform

If the platform asks for an "MCP server URL" / "remote MCP" / "custom connector":

1. Paste `https://<public-host>/mcp?key=<MCP_URL_API_KEY>` with no authentication, **or**
2. if it has a **headers** / **API key** field that sends `Authorization: Bearer <value>`, paste
   `https://<public-host>/mcp` and use `MCP_API_KEY` as the value. Headers are better than URL keys when
   available: they do not show up in URLs and logs.
3. If it only supports the older SSE transport, try `https://<public-host>/sse?key=<MCP_URL_API_KEY>` (not
   through a Cloudflare quick tunnel, which does not support SSE).
4. If it requires OAuth with no "none" option, it cannot use this server directly.

## Apps on your own machine

Desktop and CLI apps (Claude Desktop, Claude Code, Cursor, VS Code, Gemini CLI, Antigravity, LM Studio) don't need
a tunnel: use stdio, or `http://localhost:8123/mcp` with the Bearer key. See [INSTALL.md](INSTALL.md#3-connect-desktop-and-cli-apps).

## Troubleshooting

| Symptom | Fix |
|---|---|
| Platform says it cannot connect | Open `https://<public-host>/health` in a browser. No answer → the tunnel or server is down (`npm run status`). |
| `401 Missing Authorization header or key parameter` in `npm run logs` | The `?key=` part was dropped. Some forms strip query strings; re-paste the full URL. If the platform always strips it, use a header-capable option or a different platform. |
| `403 Invalid API key` | Wrong key. Compare with `MCP_URL_API_KEY` in `.env` (not `MCP_API_KEY`). |
| Worked yesterday, not today | Quick-tunnel URL changed after a restart. Use a named tunnel / ngrok static domain. |
| `ACCESS_DENIED` when the AI reads a file | Path is outside the allowed folders or in the deny list. Re-run setup or edit `MCP_ALLOWED_ROOTS` / `MCP_DENY_PATHS` in `.env`, then `npm run restart:bg`. |
| `run_command` returns `DISABLED` | Shell is off (`MCP_ENABLE_SHELL=false`). |
| Gemini custom app does nothing | Check that Keep Activity is on and you are using a personal Google account. |

After editing `.env`, restart the server: `npm run restart:bg`.
