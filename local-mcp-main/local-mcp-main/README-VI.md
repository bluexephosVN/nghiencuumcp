# Local Filesystem MCP Server

[English](README.md) · **Tiếng Việt**

Một server **Model Context Protocol (MCP)** cho phép các trợ lý AI (**Gemini**, **ChatGPT**, **Claude**,
**Cursor**, **VS Code Copilot**, **Gemini CLI** và các ứng dụng khác) đọc và ghi file, tìm kiếm, xử lý file nén (archive),
chạy lệnh và chụp màn hình trên máy tính của bạn, chỉ giới hạn trong các thư mục bạn cho phép.

Chạy trên **macOS, Linux, WSL và Windows (native)**, qua **stdio** (ứng dụng desktop trên cùng máy) hoặc
**Streamable HTTP / SSE** (các nền tảng AI trên web thông qua tunnel, client từ xa).

## Cài đặt bằng một lệnh

Trình cài đặt (setup wizard) tự nhận diện hệ điều hành, cài Node.js nếu cần (nvm / Homebrew / winget), cài đặt và build
server, kiểm tra các công cụ tùy chọn (và liệt kê những gì bạn phải tự cài khi việc cài đặt cần quyền quản trị), hỏi những
thư mục nào được phép và bị chặn (điền sẵn các thư mục phát hiện được và các đường dẫn nhạy cảm), cho bạn nhập hoặc tự sinh
`MCP_URL_API_KEY`, ghi file `.env` và khởi động server.

```bash
./setup.sh              # macOS, Linux, WSL
```

```bat
setup.cmd               :: Windows (nhấp đúp, hoặc chạy từ cmd / PowerShell)
```

Các flag: `--yes` (chấp nhận mọi giá trị mặc định), `--no-start` (chỉ cấu hình). Bạn có thể chạy lại bất cứ lúc nào để đổi
cài đặt; file `.env` cũ sẽ được sao lưu. Dừng server bằng `npm stop`.

## Tài liệu

| Hướng dẫn | Nội dung |
|---|---|
| [docs/INSTALL-VI.md](docs/INSTALL-VI.md) | Cài đặt thủ công, kết nối ứng dụng desktop/CLI (Claude Desktop, Claude Code, Cursor, VS Code, Windsurf, Gemini CLI, Antigravity, LM Studio, Perplexity Mac), WSL ↔ Windows, xử lý sự cố |
| [docs/EXPOSE-VI.md](docs/EXPOSE-VI.md) | Đưa server cục bộ ra ngoài qua HTTPS (Cloudflare Tunnel, ngrok, Tailscale Funnel) |
| [docs/WEB-AI-CLIENTS-VI.md](docs/WEB-AI-CLIENTS-VI.md) | Thêm endpoint + key vào gemini.google.com, ChatGPT, Claude.ai, Perplexity và các nền tảng web khác |

Mỗi hướng dẫn đều có bản tiếng Anh nằm cạnh (`*.md`).

## Các tool

**34 tool** trong 11 nhóm. Danh sách tool (tên, mô tả, input schema) **giống hệt nhau trên mọi
nền tảng**; chỉ có cách hoạt động bên dưới là thay đổi. Khi máy không làm được một việc (ví dụ `shell: "cmd"` trên
macOS, không có công cụ zip nào được cài) thì tool trả về một lỗi có cấu trúc thay vì biến mất:

```text
Error [UNSUPPORTED_ON_PLATFORM]: Shell 'cmd' is not available on macos. ...
structuredContent: { "error": { "code": "UNSUPPORTED_ON_PLATFORM", "platform": "macos", ... } }
```

Mọi lỗi, từ mọi tool, đều dùng dạng này. Các mã lỗi: `UNSUPPORTED_ON_PLATFORM`, `DEPENDENCY_MISSING`,
`DISABLED`, `PRIVILEGE_REQUIRED`, `ACCESS_DENIED` (nằm ngoài thư mục được phép (allowed roots) hoặc nằm trong danh sách chặn (deny list)),
`INVALID_ARGUMENT` (đầu vào sai, nhầm lẫn file với thư mục, vượt giới hạn kích thước), `NOT_FOUND`, `ALREADY_EXISTS`,
`PERMISSION_DENIED` (quyền của hệ điều hành / chỉ đọc), `IO_ERROR`, `COMMAND_FAILED` (`run_command` thoát với mã khác 0 hoặc
hết thời gian chờ — `structuredContent.error` chứa `exitCode` và `timedOut` — hoặc một tool archive bị lỗi).

### 🧭 Nền tảng
| Tool | Mô tả |
|------|-------------|
| `get_platform_info` | Loại nền tảng (`macos`/`linux`/`wsl`/`windows`), bản phân phối/phiên bản hệ điều hành, quy ước đường dẫn, các shell, backend archive, mô hình phân quyền, cài đặt server |

### 📁 Thao tác thư mục
| Tool | Mô tả |
|------|-------------|
| `list_directory` | Liệt kê file/thư mục kèm chi tiết (kích thước, loại, ngày sửa đổi) |
| `create_directory` | Tạo thư mục, kể cả thư mục cha (mkdir -p) |
| `directory_tree` | Hiển thị cây thư mục đệ quy với độ sâu tùy chỉnh |

### 📖 Đọc file
| Tool | Mô tả |
|------|-------------|
| `read_file` | Đọc nội dung file (toàn bộ hoặc một khoảng dòng) |
| `read_image` | Đọc ảnh PNG/JPEG/GIF/WebP (tối đa 5 MB) và trả về dưới dạng **image** MCP mà model có thể nhìn thấy (ví dụ một ảnh chụp màn hình). Định dạng được nhận diện từ nội dung file. Cần client hỗ trợ kết quả dạng ảnh |
| `file_info` | Metadata chi tiết (kích thước, quyền, các mốc thời gian) |
| `read_multiple_files` | Đọc tối đa 20 file cùng lúc |
| `head_file` | Đọc N dòng đầu |
| `tail_file` | Đọc N dòng cuối |

### ✏️ Ghi file
| Tool | Mô tả |
|------|-------------|
| `write_file` | Tạo mới hoặc ghi đè một file |
| `append_to_file` | Ghi thêm nội dung vào cuối file |
| `patch_file` | Tìm và thay thế (văn bản hoặc regex) |
| `insert_lines` | Chèn nội dung tại một dòng cụ thể |
| `replace_lines` | Thay thế một khoảng dòng |

### 🔀 Thao tác file
| Tool | Mô tả |
|------|-------------|
| `copy` | Sao chép file hoặc thư mục (đệ quy) |
| `move` | Di chuyển hoặc đổi tên |
| `delete` | Xóa file hoặc thư mục |
| `exists` | Kiểm tra đường dẫn có tồn tại không |

### 🔍 Tìm kiếm
| Tool | Mô tả |
|------|-------------|
| `find_files` | Tìm file theo mẫu tên (glob) |
| `grep` | Tìm trong nội dung file (regex, kèm các dòng ngữ cảnh) |

### 🔐 Quyền & liên kết
| Tool | Mô tả |
|------|-------------|
| `chmod` | Đổi quyền của file |
| `create_symlink` | Tạo liên kết tượng trưng (symlink) |
| `read_symlink` | Đọc đích của symlink |

### 📦 Archive
| Tool | Mô tả |
|------|-------------|
| `create_archive` | Tạo file zip hoặc tar.gz |
| `extract_archive` | Giải nén zip hoặc tar.gz |
| `list_archive` | Liệt kê nội dung archive |

### 💻 Hệ thống
| Tool | Mô tả |
|------|-------------|
| `system_info` | Thông tin hệ điều hành, CPU, bộ nhớ, người dùng |
| `disk_usage` | Dung lượng ổ đĩa (tổng của filesystem + kích thước đường dẫn) |
| `file_checksum` | Mã băm MD5 hoặc SHA-256 |
| `diff_files` | So sánh hai file (unified diff) |
| `get_env_var` | Đọc biến môi trường |
| `run_command` | Chạy một lệnh (`shell`: default, bash, sh, zsh, powershell, pwsh, cmd) |

### 📸 Màn hình
| Tool | Mô tả |
|------|-------------|
| `screenshot` | Chụp toàn bộ màn hình (tất cả màn hình) và trả về dưới dạng **image** MCP mà model có thể nhìn thấy. Ảnh được lưu vào một file tạm và xóa ngay sau đó; truyền `path` (.png/.jpg/.jpeg, nằm trong thư mục được phép) để giữ thêm một bản sao, `format: "jpeg"` để có ảnh nhỏ hơn, `return_image: false` để chỉ lưu file. Cần một phiên desktop đã đăng nhập |

## Hỗ trợ nền tảng

Bộ nhận diện nền tảng (`src/platform/detect.ts`) phân loại máy thành `macos | linux | wsl | windows`
(WSL được nhận diện qua `WSL_DISTRO_NAME`/`WSL_INTEROP` hoặc chuỗi "microsoft" trong kernel). Một factory
(`createPlatformAdapter()`) trả về `MacOSAdapter`, `LinuxAdapter`, `WSLAdapter` (kế thừa Linux) hoặc
`WindowsAdapter`; các tool chỉ gọi qua interface `PlatformAdapter`.

| | macOS | Linux | WSL | Windows |
|---|---|---|---|---|
| Shell mặc định | bash (`/bin/bash`) | bash, nếu không có thì sh | bash; `powershell`/`cmd`/`pwsh` qua interop | PowerShell 5 (`powershell.exe`) |
| Đường dẫn đầu vào | POSIX, `~` | POSIX, `~` | POSIX, `~`, **`C:\x` → `/mnt/c/x`**, `\\wsl$\Distro\x` | `C:\x`, `C:/x`, `/c/x`, `/mnt/c/x`, `~`; không phân biệt hoa thường |
| tar.gz | tar → built-in | tar → built-in | tar → built-in | built-in → `System32\tar.exe` |
| Tạo zip | zip → bsdtar → python3 → built-in | zip → python3 → bsdtar → built-in | giống Linux | built-in → tar.exe → PowerShell |
| Đọc zip | bsdtar → unzip → python3 → built-in | python3 → bsdtar → built-in → unzip | giống Linux | built-in → tar.exe → PowerShell |
| chmod | bit quyền POSIX | bit quyền POSIX | bit quyền POSIX (DrvFs cần mount option `metadata`) | chỉ thuộc tính read-only (có báo trong kết quả) |
| Symlink | có | có | có | thư mục → dùng junction thay thế; liên kết file cần Developer Mode (`PRIVILEGE_REQUIRED`) |
| Dung lượng ổ đĩa | statfs + df/du | statfs + df/du | statfs + df/du | statfs + duyệt bằng JS |
| Thư mục làm việc của cmd.exe | – | – | thư mục Linux qua `pushd` (ổ đĩa ánh xạ) | native |
| Chụp màn hình | `screencapture` | X11: maim → scrot → import (ImageMagick) → gnome-screenshot → spectacle; Wayland: grim → gnome-screenshot → spectacle | **Desktop Windows** qua interop `powershell.exe` (dự phòng bằng công cụ Linux) | PowerShell + System.Drawing |
| diff_files / grep / find | thuần JS (kết quả giống nhau ở mọi nơi) | | | |

"built-in" là `dist/platform/archive-cli.js`, một bản cài đặt zip/tar.gz thuần Node.js (tên file UTF-8,
không cần công cụ ngoài). Trên Windows nó được ưu tiên đầu tiên vì `tar.exe` làm hỏng tên file không phải ASCII, còn
ở các nền tảng khác nó là lựa chọn cuối cùng. Các tool archive chạy dưới locale UTF-8; `extract_archive` từ chối các archive
có mục sẽ bị giải nén ra ngoài thư mục đích (`ACCESS_DENIED`) và `create_archive` từ chối các nguồn
chứa liên kết trỏ ra ngoài các thư mục được phép.

`screenshot`: chụp mọi màn hình ở độ phân giải gốc (có tính DPI trên Windows) vào một thư mục tạm,
kiểm tra file (đúng là PNG/JPEG, không rỗng), tùy chọn ghi một bản sao vào `path` với quyền
chỉ chủ sở hữu, trả về ảnh (tối đa 5 MB; dùng `format: "jpeg"` cho màn hình lớn) và luôn xóa
thư mục tạm. Yêu cầu theo hệ điều hành: **macOS** – quyền Screen Recording (Ghi màn hình) cho ứng dụng đã khởi chạy
server; **Linux** – server phải nhìn thấy desktop (`DISPLAY` hoặc `WAYLAND_DISPLAY`/`XDG_RUNTIME_DIR`) và phải cài một
công cụ chụp màn hình (service systemd không có `DISPLAY` trừ khi bạn tự đặt); **Windows** – khởi động
server từ một phiên desktop đã đăng nhập (Windows service chạy ở session 0 và không chụp được); **WSL** –
interop với Windows phải hoạt động (`powershell.exe`), ảnh chụp là desktop Windows. Thiếu các điều kiện này, tool trả về
`DEPENDENCY_MISSING` / `COMMAND_FAILED` kèm gợi ý, và `get_platform_info` hiển thị backend dùng được trong
`capabilities.screenshot` (`null` = không có).

`run_command`: stdin bị đóng (lệnh nào đọc stdin sẽ nhận EOF), toàn bộ cây tiến trình bị kết thúc khi
hết thời gian chờ, và nếu output vượt quá `--max-output` thì lệnh bị dừng và phần đã có được trả về kèm ghi chú
`[output truncated ...]`.

## Bắt đầu nhanh thủ công

Dùng cách này nếu bạn không muốn dùng trình cài đặt (bản hướng dẫn từng bước: [docs/INSTALL-VI.md](docs/INSTALL-VI.md)). Yêu cầu
Node.js ≥ 20.12.

```bash
npm install          # đồng thời build (prepare)
cp .env.example .env # sau đó chỉnh sửa (xem phần Cấu hình)
npm start            # HTTP trên 127.0.0.1:8123, tự nạp ./.env
npm run start:stdio  # stdio
npm run dev          # tsx watch (HTTP)
```

Chưa được phát hành lên npm — đừng chạy `npx -y local-mcp-server` (lệnh đó sẽ tải về bất kỳ package nào đang mang tên đó
trên registry). Để có lệnh `local-mcp-server` dùng toàn cục, hãy cài từ một tarball cục bộ:

```bash
npm pack                                    # -> local-mcp-server-1.0.0.tgz
npm install -g ./local-mcp-server-1.0.0.tgz
```

Kết nối ứng dụng: ứng dụng trên máy → [docs/INSTALL-VI.md](docs/INSTALL-VI.md#3-kết-nối-ứng-dụng-desktop-và-cli); nền tảng web →
[docs/EXPOSE-VI.md](docs/EXPOSE-VI.md) rồi [docs/WEB-AI-CLIENTS-VI.md](docs/WEB-AI-CLIENTS-VI.md).

## Cấu hình

Thứ tự ưu tiên: **flag CLI > biến môi trường > mặc định**. Ở chế độ HTTP, `./.env` (thư mục hiện tại) được nạp
tự động; ở chế độ stdio thì không — hãy dùng `--env-file <file>` hoặc khối `env` trong cấu hình của client.

```text
local-mcp-server [options] [allowed-root ...]      # hoặc: node dist/index.js [options] [allowed-root ...]
```

| Flag | Env | Mặc định | Mô tả |
|---|---|---|---|
| `--transport stdio\|http` (`-t`), `--stdio`, `--http` | `MCP_TRANSPORT` | `http` | Kiểu truyền tải (`sse`, `streamable-http` là tên khác của `http`) |
| `--port <n>` (`-p`) | `PORT`, `MCP_PORT` | `8123` | Cổng HTTP (`0` = ngẫu nhiên) |
| `--host <addr>` | `MCP_HOST` | `127.0.0.1` | Địa chỉ lắng nghe (`0.0.0.0` = mọi giao diện mạng) |
| `--api-key <token>` | `MCP_API_KEY` | tắt | Chấp nhận `Authorization: Bearer <token>` |
| | `MCP_URL_API_KEY` | tắt | Chấp nhận `?key=<token>` trong URL (cho các nền tảng web chỉ nhận URL) |
| `--no-auth` | `MCP_NO_AUTH` | `false` | Tắt toàn bộ xác thực (chỉ dùng để thử nghiệm) |
| `--tls-cert <f>` + `--tls-key <f>` | `MCP_TLS_CERT`, `MCP_TLS_KEY` | tắt | Phục vụ HTTPS trực tiếp (cần cả hai) |
| `--allowed-roots a,b`, `--root <dir>` (lặp lại được), tham số vị trí | `MCP_ALLOWED_ROOTS` | thư mục home | Các thư mục được phép (phân tách bằng `,` hoặc `;`). Trên WSL chấp nhận `C:\x` (→ `/mnt/c/x`) |
| `--deny <path>` (lặp lại được) | `MCP_DENY_PATHS` | không có | Các đường dẫn bị chặn kể cả khi nằm trong thư mục được phép |
| `--enable-shell` / `--disable-shell` | `MCP_ENABLE_SHELL` | bật | `run_command` (trả về `DISABLED` khi tắt) |
| `--enable-screenshot` / `--disable-screenshot` | `MCP_ENABLE_SCREENSHOT` | bật | `screenshot` (trả về `DISABLED` khi tắt) |
| `--command-timeout <ms>` | `MCP_COMMAND_TIMEOUT` | `30000` | Thời gian chờ tối đa của lệnh |
| `--max-output <bytes>` | `MCP_MAX_OUTPUT` | `1048576` | Output tối đa của lệnh |
| | `MCP_LOG_REQUESTS` | `true` | Ghi log mọi request JSON-RPC: tên tool, tham số, thời gian chạy, kết quả/lỗi (xem bên dưới). `false` để tắt |
| `--shell-prewarm <n>` | `MCP_SHELL_PREWARM` | `1` | Windows: số tiến trình PowerShell giữ sẵn cho `run_command` (~30 ms thay vì ~230 ms mỗi lệnh). `0` = tắt |
| `--session-idle-timeout <ms>` | `MCP_SESSION_IDLE_TIMEOUT` | `14400000` | HTTP: đóng session Streamable HTTP không hoạt động quá lâu (client không bao giờ gửi `DELETE`). `0` = không bao giờ |
| `--json-response` | `MCP_JSON_RESPONSE` | `false` | HTTP: trả lời `POST /mcp` bằng một body JSON thay vì luồng SSE (cho proxy/client buffer SSE; không có progress notification) |
| `--env-file <file>` | | | Nạp một file env (mọi chế độ) |

Nếu có `--root` hoặc tham số vị trí, `MCP_ALLOWED_ROOTS` sẽ bị bỏ qua (`--allowed-roots` được gộp chung với chúng).
Ở chế độ stdio, stdout chỉ chứa JSON-RPC; mọi log đều ghi ra stderr.

### HTTP endpoint

| Đường dẫn | Mục đích |
|---|---|
| `POST/GET/DELETE /mcp` | **Streamable HTTP** — hãy dùng endpoint này. `GET /mcp` không kèm `mcp-session-id` được phục vụ dưới dạng SSE kiểu cũ |
| `GET /sse` + `POST /messages?sessionId=…` | HTTP+SSE kiểu cũ (spec 2024-11-05) |
| `POST /`, `GET /` | Streamable HTTP; `GET /` trả về thông tin server, hoặc SSE nếu có `Accept: text/event-stream` |
| `GET /health` | Kiểm tra tình trạng, **không cần xác thực**; chỉ trả về status/server/version |

Khi đã cấu hình key, request không có thông tin xác thực nhận `401`, key sai nhận `403`.

### Log request

Ngoài dòng access HTTP (`📡 POST /mcp → 200 2.1ms`), mọi request JSON-RPC đều được ghi kèm tên tool, tham số client đã
gửi, thời gian chạy và kết quả. Một lần gọi sai tham số vẫn trả HTTP 200, nên đây là nơi bạn thấy **tool nào, tham
số nào** bị sai. `[xxxxxxxx]` là 8 ký tự đầu của session id (`-` nếu chưa có).

```text
🔧 [bde5aa98] list_directory {"path":".","show_hidden":null}
❌ [bde5aa98] list_directory FAILED 1ms: MCP error -32602: Input validation error: Invalid arguments for tool list_directory: Expected boolean, received null at show_hidden
🔧 [bde5aa98] run_command {"command":"echo hi"}
✅ [bde5aa98] run_command ok 258ms text(4 B)
⏳ [bde5aa98] grep still running after 10s            # chưa có phản hồi: tool chạy chậm
🚫 [bde5aa98] client cancelled request 7 (tools/call grep) after 31250ms   # client đã bỏ cuộc
```

Giá trị tham số có tên giống bí mật (`key`, `token`, `password`, …) bị che, chuỗi dài hơn 200 ký tự bị rút gọn và
cả dòng tham số giới hạn 1000 ký tự. Đặt `MCP_LOG_REQUESTS=false` để tắt log request.

### Hiệu năng

Mỗi tool call nằm trên đường găng của agent, nên server được tối ưu cho độ trễ:

- **Khởi động nhanh** (client stdio khởi chạy một tiến trình cho mỗi session): chỉ nạp transport được chọn (stdio
  không nạp express), `--help`/`--version` không nạp gì nặng, và bật V8 compile cache trên đĩa của Node
  (Node ≥ 22.1; `NODE_DISABLE_COMPILE_CACHE=1` để tắt).
- **PowerShell khởi động sẵn** trên Windows (`MCP_SHELL_PREWARM`): một PowerShell đã nạp runtime chờ lệnh kế tiếp,
  nên `run_command` bỏ qua ~200 ms khởi động. Exit code, lỗi, cwd và Unicode giống hệt tiến trình mới; khi chưa có
  sẵn (nhiều lệnh song song) thì khởi động tiến trình mới như trước.
- **Tool**: `grep` đọc file song song, bỏ qua file nhị phân và loại file không khớp chỉ bằng một lần quét toàn văn
  bản; `list_directory`, `directory_tree` và `read_multiple_files` chạy song song; `head_file`, `file_info` và
  `read_file` theo khoảng dòng đếm dòng trên byte thô thay vì decode cả file; kết quả JSON ở dạng compact (ít byte
  và token hơn).
- **HTTP**: xác thực chạy trước khi parse body, keep-alive dài hơn timeout của tunnel/proxy thông dụng (65 s),
  preflight CORS được cache một ngày, session không hoạt động được đóng.

Đo trên máy của bạn bằng `npm run build && node scripts/bench.mjs` (stdio và HTTP, p50/p95 cho từng tool).
Số liệu trước/sau: [docs/BENCHMARK.md](docs/BENCHMARK.md).

## Lệnh thường dùng

Chạy bên trong thư mục dự án.

| Lệnh | Tác dụng |
|---|---|
| `./setup.sh` / `setup.cmd` | Chạy lại trình cài đặt |
| `npm run start:bg` | Khởi động server HTTP chạy nền (log ghi vào `server.log`) |
| `npm stop` | Dừng server của dự án này, bất kể nó được khởi động bằng cách nào (`start:bg`, `npm start`, setup) |
| `npm run restart:bg` | Khởi động lại ở chế độ chạy nền (ví dụ sau khi sửa `.env`) |
| `npm run status` | Cho biết server có đang chạy không |
| `npm run logs` | Theo dõi log |
| `npm start` / `npm run start:stdio` | Chạy ở foreground (HTTP / stdio) |
| `curl http://localhost:8123/health` | Kiểm tra server HTTP có phản hồi không |

## Bảo mật

Server có thể **đọc, ghi và xóa file, đổi quyền, giải nén archive, chụp màn hình và chạy
lệnh bất kỳ** (`run_command`) với quyền của người dùng đang chạy nó. Bất kỳ ai truy cập được endpoint với key hợp lệ —
hoặc một đoạn prompt injection nằm trong file hay trang web mà AI đọc — đều có được quyền đó bên trong các thư mục được phép.

**Các lớp bảo vệ có sẵn**

- **Sandbox đường dẫn**: mọi thao tác file đều bị giới hạn trong các thư mục được phép (đường dẫn tương đối được tính từ
  thư mục được phép đầu tiên).
- **Danh sách chặn**: `--deny` / `MCP_DENY_PATHS` chặn các đường dẫn kể cả khi nằm trong thư mục được phép (ví dụ `--root ~ --deny ~/.ssh`).
  Trình cài đặt điền sẵn các thư mục chứa thông tin đăng nhập và chính file `.env` của dự án.
- **Bảo vệ symlink**: symlink/junction trỏ ra ngoài các thư mục được phép (hoặc vào đường dẫn bị chặn) đều bị từ chối,
  kể cả liên kết treo (dangling) mà đích của nó sẽ được tạo ra; `delete`/`move` tác động lên chính liên kết, không bao giờ lên đích của nó;
  bản thân một thư mục được phép không thể bị xóa hay di chuyển.
- **Xác thực**: `MCP_API_KEY` (header Bearer) và/hoặc `MCP_URL_API_KEY` (`?key=`), được so sánh trong thời gian hằng (constant time).
  `--no-auth` tắt cả hai — chỉ dùng khi phát triển.
- **Riêng tư màn hình**: ảnh chụp tạm được xóa ngay lập tức; bản sao được lưu chỉ chủ sở hữu mới truy cập được (`0600`).
- **Không nội suy qua shell** với các lệnh nội bộ (archive, df/du); có thời gian chờ và giới hạn output cho mọi
  tiến trình được tạo ra; `run_command` nhận stdin đã đóng và toàn bộ cây tiến trình của nó bị kết thúc khi hết thời gian chờ.

**Khuyến nghị**

1. Ưu tiên **stdio** bất cứ khi nào ứng dụng hỗ trợ: hoàn toàn không mở cổng nào.
2. Với HTTP, giữ `MCP_HOST=127.0.0.1` và luôn đặt key (trình cài đặt sinh key ngẫu nhiên dài).
3. Thu hẹp các thư mục được phép xuống đúng những thư mục bạn thật sự cần; đừng để mặc định (toàn bộ thư mục home).
4. Khi đưa ra ngoài qua tunnel, hãy cân nhắc thêm `MCP_ENABLE_SHELL=false` và `MCP_ENABLE_SCREENSHOT=false`, và
   coi URL có `?key=` như một mật khẩu — xem [checklist bảo mật khi đưa ra ngoài](docs/EXPOSE-VI.md#checklist-bảo-mật).
5. Dừng server và tunnel khi không dùng (`npm stop`).
6. Không bao giờ commit file `.env`. Đổi key (chạy lại setup) nếu bạn nghi ngờ bị lộ.
7. Theo dõi `npm run logs`: mọi request đều được ghi log kèm phương thức, đường dẫn và mã trạng thái.

## Kiểm thử

```bash
npm test          # build, sau đó chạy vitest (unit + integration + end-to-end qua stdio/HTTP)
npm run test:e2e  # build, sau đó chạy ma trận tool end-to-end (test/e2e/matrix.mjs)
npm run typecheck
```

`test/e2e/matrix.mjs` là Node thuần (không dùng vitest), nên chạy được ở bất cứ đâu server chạy được — sao chép
package sang máy Windows/macOS/container và chạy `node test/e2e/matrix.mjs [--expect-kind windows]
[--transport stdio|http|all] [--filter regex] [--json out.json] [--verbose]`. Nó khởi chạy server đã build
qua stdio và qua HTTP (kèm API key), dựng một cây thư mục mẫu trong một root tạm (unicode,
emoji, dấu cách, tên bắt đầu bằng dấu gạch ngang, CRLF/BOM/không có dòng mới cuối file, file nhị phân, file 12 MB, đường dẫn dài >260 ký tự, liên kết và
junction trỏ ra ngoài, archive zip-slip/tar-slip) và gọi **mọi tool trong `tools/list`**
với nhiều biến thể đường dẫn, file và lệnh — sẽ báo lỗi nếu một tool trong danh sách không có test case nào. Mỗi case kết thúc với kết quả
`pass`, `limitation` (máy không làm được việc đó và lỗi có cấu trúc/phương án dự phòng đã được tài liệu hóa được kiểm chứng,
ví dụ chưa cài `zsh` → `DEPENDENCY_MISSING`, symlink file khi không bật Developer Mode →
`PRIVILEGE_REQUIRED`) hoặc `fail`. Trên WSL nó còn kiểm tra các đường dẫn `C:\` / `c:/` / `\\wsl.localhost\`
với một root tạm phía Windows, các shell Windows qua interop và việc di chuyển giữa các thiết bị (cross-device move).

Các test bao gồm: nhận diện cả bốn nền tảng với đầu vào giả lập (mock), adapter factory, một snapshot
chứng minh danh sách tool giống hệt nhau với mọi adapter, việc dựng đường dẫn và lệnh cho Windows/WSL,
so sánh diff bằng JS với GNU `diff -u`, chạy tool thật trên máy, và (trên WSL/Windows) thực thi thật
bằng PowerShell các dòng lệnh do Windows adapter tạo ra.

```bash
curl http://localhost:8123/health   # chỉ trả về status/version; không lộ cấu hình nào
```
