# Cài đặt và kết nối ứng dụng desktop / CLI

[English](INSTALL.md) · **Tiếng Việt**

Hướng dẫn cài `local-mcp-server` thủ công trên macOS, Linux, WSL và Windows, rồi kết nối các ứng dụng AI chạy trên
chính máy của bạn. Với các nền tảng web (gemini.google.com, ChatGPT, Claude.ai, Perplexity web), xem
[EXPOSE-VI.md](EXPOSE-VI.md) và [WEB-AI-CLIENTS-VI.md](WEB-AI-CLIENTS-VI.md). Toàn bộ flag và biến môi trường được
liệt kê trong [README](../README-VI.md#cấu-hình).

> Hãy đọc phần [Bảo mật](../README-VI.md#bảo-mật) trước. Server này cho AI **đọc/ghi/xoá file** trong các thư mục
> được phép và **chạy lệnh shell** (`run_command`) với quyền của user đang chạy nó.

Thông tin về client được tổng hợp trong khoảng tháng 10–12/2026. Các ứng dụng thay đổi menu và gói cước khá thường
xuyên; chỗ nào đánh dấu **(chưa xác minh)** thì hãy kiểm tra lại tài liệu chính thức được dẫn link.

---

## 1. Trước khi bắt đầu

**Mở terminal** — mọi lệnh bên dưới đều gõ ở đây:

- **macOS:** `Cmd + Space`, gõ "Terminal", Enter.
- **Ubuntu / Linux:** `Ctrl + Alt + T`.
- **Windows:** `Win`, gõ "PowerShell", Enter.

**Các thuật ngữ sẽ gặp**

| Thuật ngữ | Ý nghĩa |
|---|---|
| **MCP** | Model Context Protocol — chuẩn mà các ứng dụng AI dùng để giao tiếp với tool như server này |
| **stdio** | Ứng dụng tự khởi chạy server trên cùng máy. Không mở cổng mạng, không cần key. **Khuyên dùng** cho ứng dụng local |
| **HTTP** | Server chạy riêng và ứng dụng kết nối qua URL. Cần cho các nền tảng web (thông qua tunnel) |
| **Allowed roots** | Các thư mục server được phép truy cập. Mọi chỗ khác đều bị chặn |
| **Deny list** | Các đường dẫn bị chặn kể cả khi nằm trong allowed root (ví dụ `~/.ssh`) |
| **API key** | Một mật khẩu ngẫu nhiên dài để bảo vệ server HTTP |
| **`dist/index.js`** | File server đã build, là file mà config của các ứng dụng trỏ tới |

## 2. Cài đặt

### Khuyên dùng: trình cài đặt (setup wizard)

```bash
./setup.sh      # macOS, Linux, WSL
```

```bat
setup.cmd       :: Windows
```

Trình cài đặt sẽ cài Node.js nếu cần, build server, ghi file `.env` và khởi động server. Xem
[README](../README-VI.md#cài-đặt-bằng-một-lệnh). Phần còn lại của mục này là cách cài thủ công.

### Yêu cầu

- **Node.js ≥ 20.12** (cần để nạp `.env`) kèm npm. Kiểm tra bằng `node -v`.
- Tuỳ chọn: `zip`/`unzip` hoặc `python3` cho tool archive (không bắt buộc — server có sẵn bộ nén zip/tar.gz;
  Windows dùng bộ này trước, rồi tới `tar.exe` / PowerShell).

### Cài Node.js

| OS | Lệnh |
|---|---|
| macOS | `brew install node`, hoặc bản LTS `.pkg` từ <https://nodejs.org> |
| Ubuntu / Debian | `curl -fsSL https://deb.nodesource.com/setup_22.x \| sudo -E bash - && sudo apt install -y nodejs` (bản `nodejs` có sẵn trong apt thường quá cũ) |
| Linux / macOS bất kỳ, không có quyền admin | nvm: <https://github.com/nvm-sh/nvm>, rồi chạy `nvm install --lts` |
| Windows | `winget install OpenJS.NodeJS.LTS`, hoặc bản LTS `.msi` từ <https://nodejs.org>. Sau đó mở một cửa sổ PowerShell mới |

### Cách A: build từ source

```bash
git clone <repo-url> local-mcp-server
cd local-mcp-server
npm install        # script "prepare" tự chạy build; output ở dist/
node dist/index.js --help
```

File chạy chính là `dist/index.js`. Client nào cũng có thể trỏ thẳng vào đường dẫn tuyệt đối của file này.

### Cách B: tarball, cài global

Package **chưa được publish lên npm registry** (`npm view local-mcp-server` trả về 404), vì vậy hãy dùng tarball
tự build:

```bash
npm pack                                   # tạo local-mcp-server-1.0.0.tgz
npm install -g ./local-mcp-server-1.0.0.tgz
local-mcp-server --version                 # 1.0.0
```

- Tarball đã chứa sẵn `dist/`; nếu npm 11 cảnh báo `allow-scripts ... (prepare: npm run build)` thì có thể bỏ
  qua.
- Không muốn cài vào prefix hệ thống: `npm install -g --prefix ~/.local ./local-mcp-server-1.0.0.tgz` (binary nằm ở
  `~/.local/bin/local-mcp-server`).

### Cách C: `npx` với tarball

```bash
npx -y --package=/abs/path/local-mcp-server-1.0.0.tgz local-mcp-server --stdio ~/projects
```

> **Không** chạy `npx -y local-mcp-server` khi không kèm `--package`: lệnh này sẽ tải package **cùng tên từ npm
> registry**. Hiện package đó chưa tồn tại nên lệnh sẽ lỗi; nếu sau này có người khác đăng ký tên đó, bạn sẽ chạy
> **code của họ**.

### Ghi chú theo hệ điều hành

| OS | Ghi chú |
|---|---|
| **macOS** | App GUI (Claude Desktop, Cursor…) **không đọc `PATH` của shell**; nếu Node được cài bằng nvm, hãy dùng đường dẫn tuyệt đối tới `node` (`which node`). Chụp màn hình cần cấp quyền Screen Recording cho ứng dụng khởi chạy server |
| **Linux** | Chụp màn hình cần một phiên desktop và một trong các công cụ maim/scrot/ImageMagick/gnome-screenshot/spectacle (X11) hoặc grim (Wayland) |
| **WSL** | Cài Node **bên trong** WSL (không dùng Node của Windows qua `/mnt/c`). Đường dẫn Windows như `C:\Users\me` được chấp nhận ở `--root`. Xem [mục 4](#4-wsl--ứng-dụng-windows) |
| **Windows** | Trong file config JSON phải escape backslash (`"C:\\Users\\me\\projects"`) hoặc dùng `/`. Nếu client không tìm thấy `npx` thì dùng `"command": "npx.cmd"` hoặc `cmd /c npx …`. Shell mặc định của `run_command` là PowerShell 5 |

Ví dụ trên Windows PowerShell:

```powershell
cd C:\src\local-mcp-server
npm install
node dist\index.js --stdio C:\Users\me\projects
# HTTP, chỉ nghe localhost:
$env:MCP_API_KEY = "change-to-a-random-string"
node dist\index.js --http --host 127.0.0.1 --root C:\Users\me\projects
```

---

## 3. Kết nối ứng dụng desktop và CLI

### Chọn transport

- **stdio**: ứng dụng tự khởi chạy server như một tiến trình con trên cùng máy. Không mở cổng, không cần auth. Dùng
  cho mọi ứng dụng desktop/IDE chạy local.
- **HTTP (Streamable HTTP)**: server chạy riêng và ứng dụng kết nối qua URL. Cần khi ứng dụng chạy trên **cloud của
  vendor** (xem [WEB-AI-CLIENTS-VI.md](WEB-AI-CLIENTS-VI.md)), trên máy khác, hoặc chạy trên Windows trong khi
  server nằm trong WSL.

| Client | stdio | HTTP `/mcp` | Cần HTTPS public? | Auth với server này |
|---|---|---|---|---|
| Claude Desktop (file config) | Có | qua `mcp-remote` | Không | không cần (stdio) |
| Claude Code | Có | Có | Không | `--header` Bearer |
| Cursor | Có | Có | Không | `headers` |
| VS Code Copilot | Có | Có | Không | `headers` + `inputs` |
| Windsurf / Devin Desktop | Có | Có (`serverUrl`) | Không | `headers` |
| Gemini CLI / Antigravity | Có | Có | Không | `headers` |
| LM Studio | Có | Có | Không | `headers` |
| Perplexity Mac app | Có (cần PerplexityXPC) | | Không | không cần |
| Nền tảng web (Gemini, ChatGPT, Claude.ai, Perplexity web) | Không | Có | **Có** | key trong URL `?key=` — xem [WEB-AI-CLIENTS-VI.md](WEB-AI-CLIENTS-VI.md) |

Trong các ví dụ, `/abs/path/local-mcp-server` là thư mục checkout, `/Users/me/projects` là thư mục AI được phép
truy cập, và `YOUR_KEY` là `MCP_API_KEY` của bạn. Hãy thay bằng đường dẫn của bạn.

### 3.1 Claude Desktop

File `claude_desktop_config.json` (Settings → Developer → Edit Config). Sau khi sửa, **thoát hẳn app rồi mở
lại**.

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- Linux: `~/.config/Claude/claude_desktop_config.json` **(chưa xác minh**, không có trong trang chính thức)
- Log: macOS `~/Library/Logs/Claude/mcp*.log`, Windows `%APPDATA%\Claude\logs\mcp*.log`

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

Windows native:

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

Muốn nối file config này tới một server HTTP thì dùng shim (**chưa xác minh** file này có nhận trực tiếp `url` hay
không):
`"command": "npx", "args": ["-y", "mcp-remote", "http://localhost:8123/mcp", "--header", "Authorization: Bearer ${MCP_API_KEY}"]`.

Với **custom connector** của Claude (claude.ai / Desktop / mobile, kết nối từ cloud của Anthropic), xem
[WEB-AI-CLIENTS-VI.md](WEB-AI-CLIENTS-VI.md#claude-claudeai).

Nguồn: <https://modelcontextprotocol.io/docs/develop/connect-local-servers>

### 3.2 Claude Code

```bash
# stdio (các option đứng trước tên; mọi thứ sau -- là lệnh chạy server)
claude mcp add --transport stdio local-fs --scope user -- \
  node /abs/path/local-mcp-server/dist/index.js --stdio /Users/me/projects

# HTTP
claude mcp add --transport http local-fs http://localhost:8123/mcp \
  --header "Authorization: Bearer $MCP_API_KEY"

claude mcp list      # kiểm tra; trong phiên làm việc dùng /mcp
```

Trên Windows PowerShell, dùng dấu backtick `` ` `` thay cho `\` để xuống dòng. Scope: `local` (mặc định, lưu theo
project trong `~/.claude.json`), `project` (`.mcp.json` ở root repo, dùng chung cho cả team), `user`
(`~/.claude.json`). Trên Windows native, server dạng npx chạy qua `cmd /c npx ...` **(chưa xác minh)**.
Nguồn: <https://code.claude.com/docs/en/mcp>

### 3.3 Cursor

Global: `~/.cursor/mcp.json` (Windows `%USERPROFILE%\.cursor\mcp.json`). Theo project: `.cursor/mcp.json`. Khởi
động lại Cursor sau khi lưu.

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

Nguồn: <https://cursor.com/docs/context/mcp>

### 3.4 VS Code + GitHub Copilot

Workspace: `.vscode/mcp.json` (key là **`servers`**, không phải `mcpServers`). User: lệnh "MCP: Open User
Configuration". Đường dẫn file user **(chưa xác minh)**: macOS `~/Library/Application Support/Code/User/mcp.json`,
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

`${workspaceFolder}` là thư mục đang mở trong VS Code. Với Copilot Business/Enterprise, tổ chức phải bật policy
**"MCP servers in Copilot"**. Ở cửa sổ **WSL remote**, server stdio chạy trực tiếp trong WSL.
Nguồn: <https://code.visualstudio.com/docs/copilot/customization/mcp-servers>,
<https://code.visualstudio.com/docs/agents/reference/mcp-configuration>,
<https://docs.github.com/en/copilot/how-tos/administer-copilot/manage-mcp-usage/configure-mcp-server-access>

### 3.5 Windsurf (nay là Devin Desktop)

Theo tài liệu hiện tại: macOS/Linux `~/.config/devin/mcp_config.json`, Windows `%APPDATA%\devin\mcp_config.json`.
Bản cũ dùng `~/.codeium/windsurf/mcp_config.json` (Windows `%USERPROFILE%\.codeium\windsurf\mcp_config.json`).
**Chưa xác minh** được bản cài của bạn đọc file nào. Agent mới "Devin Local" có thể dùng file config của Devin CLI.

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

Tổng số tool tối đa là 100 (server này có 34). Team admin có thể giới hạn server bằng allowlist.
Nguồn: <https://docs.devin.ai/desktop/cascade/mcp>, <https://docs.devin.ai/desktop/devin-desktop-faq>

### 3.6 Gemini CLI / Antigravity CLI

Gemini CLI đã được thay bằng Antigravity CLI cho tài khoản miễn phí / Google One (từ 18/06/2026).

**Gemini CLI**: `~/.gemini/settings.json` (Windows `%USERPROFILE%\.gemini\settings.json`), hoặc
`.gemini/settings.json` theo project.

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

Hoặc: `gemini mcp add -s user -t http -H "Authorization: Bearer YOUR_KEY" local-fs http://localhost:8123/mcp`.
Với Gemini CLI, `httpUrl` là Streamable HTTP còn `url` là SSE.

**Antigravity CLI / IDE**: global `~/.gemini/config/mcp_config.json`, workspace `.agents/mcp_config.json`. Chỉ
nhận **`serverUrl`** (không nhận `url` / `httpUrl`):

```json
{
  "mcpServers": {
    "local-fs": { "command": "node", "args": ["/abs/path/local-mcp-server/dist/index.js", "--stdio", "/Users/me/projects"] },
    "local-fs-http": { "serverUrl": "http://localhost:8123/mcp", "headers": { "Authorization": "Bearer YOUR_KEY" } }
  }
}
```

Nguồn: <https://geminicli.com/docs/tools/mcp-server/>, <https://antigravity.google/docs/mcp?tab=cli>

### 3.7 LM Studio (≥ 0.3.17)

File `~/.lmstudio/mcp.json` (Windows `%USERPROFILE%\.lmstudio\mcp.json`); trong app: sidebar phải → Program →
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

Các transport được hỗ trợ và OAuth chưa được ghi rõ trong tài liệu **(chưa xác minh)**. Nguồn:
<https://lmstudio.ai/docs/app/mcp>

### 3.8 Perplexity Mac app

Dùng bản trên Mac App Store và cài helper **PerplexityXPC** (app chạy trong sandbox nên không tự spawn tiến trình
được), rồi khởi động lại app. Vào Settings → Connectors → Add Connector → tab *Simple*: nhập tên và lệnh đầy đủ:

```text
/opt/homebrew/bin/node /abs/path/local-mcp-server/dist/index.js --stdio /Users/me/projects
```

Chờ trạng thái "Running", rồi bật connector ở mục *Sources* trên màn hình chính. App Windows/Linux có vẻ chưa hỗ
trợ MCP local **(chưa xác minh)**. Với Perplexity **web**, xem
[WEB-AI-CLIENTS-VI.md](WEB-AI-CLIENTS-VI.md#perplexity-web).
Nguồn: <https://9to5mac.com/2025/07/25/perplexity-for-mac-now-supports-mcp-and-you-should-check-it-out/>

---

## 4. WSL ↔ ứng dụng Windows

Ứng dụng Windows (Claude Desktop, Cursor, Windsurf, LM Studio, VS Code ở cửa sổ thường) khởi chạy `command` theo
kiểu Windows: `node` khi đó là Node của Windows, còn các đường dẫn `/home/...` không tồn tại phía Windows. Có hai
cách xử lý.

**Cách 1: gọi qua `wsl.exe`** (đã thử với `cmd.exe /c wsl.exe ...` và nhận được phản hồi initialize):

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

- `-e` chạy binary trực tiếp, không qua shell, nên **phải dùng đường dẫn tuyệt đối tới node** (`which node` trong
  WSL). Xem danh sách distro bằng `wsl -l -v`.
- **nvm**: node không có trong `PATH` khi không phải login shell. Dùng `/home/<user>/.nvm/versions/node/vXX.Y.Z/bin/node`, hoặc
  `"args": ["-d", "Ubuntu", "--", "bash", "-lc", "node /home/<user>/local-mcp-server/dist/index.js --stdio"]`.
  `bash -lc` sẽ chạy `.profile`/`.bashrc`; bất cứ thứ gì chúng **in ra stdout** (banner, echo) sẽ làm hỏng
  JSON-RPC, nên ưu tiên `-e`.
- **Biến môi trường** trong khối `env` của client **không được truyền vào WSL** trừ khi khai báo trong `WSLENV`:
  `"env": { "MCP_COMMAND_TIMEOUT": "60000", "WSLENV": "MCP_COMMAND_TIMEOUT/u" }` (mỗi client có thể xử lý khác
  nhau, **chưa xác minh**). Truyền bằng flag (`--command-timeout 60000`) đơn giản hơn.
- Lần đầu khởi động VM WSL có thể chậm và vượt timeout của client ("server disconnected"); hãy mở lại client.

**Cách 2: HTTP qua localhost.** Chạy server trong WSL (trình cài đặt làm sẵn việc này) và trỏ ứng dụng Windows tới
`http://localhost:8123/mcp` kèm Bearer key. WSL2 tự forward localhost (đã thử: `Invoke-WebRequest
http://localhost:<port>/health` từ PowerShell trả về 200). Nếu Windows không truy cập được (tuỳ cấu hình mạng
WSL), hãy bật mirrored networking, hoặc bind `0.0.0.0` **kèm key**.

VS Code / Cursor mở ở **cửa sổ WSL remote** thì chạy stdio trực tiếp trong WSL; không cần cách nào ở trên.

---

## 5. Kiểm tra và xử lý sự cố

### Kiểm tra nhanh

```bash
node dist/index.js --version
curl http://localhost:8123/health        # luôn mở; chỉ trả về status/version
curl -i -X POST http://localhost:8123/mcp -H 'Content-Type: application/json' -d '{}'
# khi đã đặt key: không có thông tin xác thực -> 401 "Missing Authorization header or key parameter"; sai key -> 403
```

Gửi MCP initialize bằng curl (Bearer):

```bash
curl -s -D - -X POST http://localhost:8123/mcp \
  -H "Authorization: Bearer $MCP_API_KEY" \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'
# lấy header mcp-session-id rồi gửi tiếp notifications/initialized, tools/list… kèm header đó
```

stdio:

```bash
echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}' \
  | node dist/index.js --stdio ~/projects
```

**MCP Inspector:**

```bash
npm run inspector                                       # stdio, từ thư mục source
npx @modelcontextprotocol/inspector node dist/index.js --stdio ~/projects
npx @modelcontextprotocol/inspector                    # rồi nhập http://localhost:8123/mcp + header Authorization
```

Sau khi kết nối, gọi **`get_platform_info`** để xem nền tảng server nhận diện được, các shell có sẵn, allowed roots
và shell/screenshot có đang bật hay không.

### Lỗi thường gặp

| Triệu chứng | Nguyên nhân / cách xử lý |
|---|---|
| Client stdio báo lỗi parse JSON hoặc "server disconnected" ngay lúc khởi động | **Stdout bị ô nhiễm.** Server chỉ ghi log ra stderr, nhưng wrapper (`bash -lc` với `.bashrc` in nhiều thứ, banner nvm, `npx` hỏi cài đặt) có thể in ra stdout. Hãy dùng `node` với đường dẫn tuyệt đối, `npx -y`, hoặc `wsl.exe -e` |
| `spawn node ENOENT` / không tìm thấy `npx` | App GUI không dùng `PATH` của shell. Dùng đường dẫn tuyệt đối tới `node`; trên Windows dùng `npx.cmd` |
| `npx -y local-mcp-server` báo 404 | Package chưa có trên npm. Dùng tarball hoặc `node dist/index.js` ([Cách C](#cách-c-npx-với-tarball)) |
| `EADDRINUSE` | Cổng 8123 đang bị chiếm. Chạy `npm run status`, rồi `npm stop` nếu đó là server của project này; nếu không thì đổi `PORT` |
| 401 / 403 | Thiếu / sai key. Header phải đúng dạng `Authorization: Bearer <MCP_API_KEY>`; dạng URL là `?key=<MCP_URL_API_KEY>` |
| `400 No active session` | Gửi `GET /mcp` kèm `mcp-session-id` cũ sau khi server đã restart; client cần initialize lại |
| `ACCESS_DENIED` khi truy cập file | Nằm ngoài allowed roots, nằm trong deny list, hoặc là symlink trỏ ra ngoài. Sửa `MCP_ALLOWED_ROOTS` / `MCP_DENY_PATHS` (hoặc chạy lại setup), rồi `npm run restart:bg`. Đường dẫn tương đối được tính theo root đầu tiên |
| `run_command` trả `DISABLED` | Shell đang tắt (`--disable-shell` / `MCP_ENABLE_SHELL=false`) |
| `.env` không có tác dụng ở chế độ stdio | `.env` chỉ được tự nạp ở chế độ HTTP (từ thư mục hiện tại). Dùng `--env-file /abs/.env` hoặc khối `env` của client |
| `Invalid transport` / `Both --tls-cert and --tls-key …` | Kiểm tra lại flag; TLS cần đủ cả cert và key |
| Nền tảng web không kết nối được | Xem [WEB-AI-CLIENTS-VI.md → Xử lý sự cố](WEB-AI-CLIENTS-VI.md#xử-lý-sự-cố) |
