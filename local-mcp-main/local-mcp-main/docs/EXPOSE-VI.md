# Mở server local ra internet

[English](EXPOSE.md) · **Tiếng Việt**

Các nền tảng AI trên web (gemini.google.com, ChatGPT, Claude.ai, Perplexity web) chạy trên cloud, nên chúng không
thể kết nối tới `http://localhost:8123`. Chúng cần một **URL HTTPS public**. Cách an toàn nhất để có URL này là dùng
**tunnel**: server vẫn chỉ nghe trên `127.0.0.1`, còn một chương trình tunnel nhỏ sẽ mở kết nối ra ngoài
(outbound) tới nhà cung cấp tunnel, và nhà cung cấp này cấp cho bạn một địa chỉ HTTPS.

```
gemini.google.com ──HTTPS──▶ tunnel provider ◀──outbound── tunnel client on your PC ──▶ 127.0.0.1:8123
```

> **Trước khi mở ra ngoài:** bất kỳ ai có URL **và** key đều có thể đọc, ghi và xóa file trong các thư mục được
> cho phép, và (nếu bật) chạy lệnh shell dưới quyền của bạn. Hãy giới hạn thư mục được cho phép ở mức hẹp nhất,
> giữ nguyên danh sách chặn (deny list), và tắt tunnel khi không dùng. Xem [Checklist bảo mật](#checklist-bảo-mật).

Điều kiện: server đang chạy trên máy (`./setup.sh` hoặc `setup.cmd` sẽ làm việc này, hoặc dùng `npm run start:bg`).
Kiểm tra:

```bash
curl http://localhost:8123/health
```

Nếu lúc cài đặt bạn chọn cổng khác thì thay `8123` ở các lệnh bên dưới.

## Nên chọn cách nào?

| Cách | Cần tài khoản | URL cố định | Phù hợp cho |
|---|---|---|---|
| [Cloudflare quick tunnel](#cách-1-cloudflare-quick-tunnel-nhanh-nhất) | Không | Không, mỗi lần chạy có URL mới | Dùng thử |
| [Cloudflare named tunnel](#cách-2-cloudflare-named-tunnel-domain-cố-định) | Tài khoản Cloudflare miễn phí + một domain trên Cloudflare | Có | Dùng hằng ngày |
| [ngrok](#cách-3-ngrok) | Tài khoản ngrok miễn phí | Có (1 domain tĩnh miễn phí) | Dùng hằng ngày khi không có domain riêng |
| [Tailscale Funnel](#cách-4-tailscale-funnel) | Tài khoản Tailscale miễn phí | Có | Khi bạn đã dùng Tailscale sẵn |

Tất cả các cách đều chạy được trên macOS, Linux, WSL và Windows. Trong **WSL2**, `localhost` được dùng chung với
Windows, nên bạn có thể chạy tunnel trong WSL hoặc trên Windows đều được.

## Cách 1: Cloudflare quick tunnel (nhanh nhất)

Cài `cloudflared`:

| Hệ điều hành | Lệnh |
|---|---|
| macOS | `brew install cloudflared` |
| Windows | `winget install --id Cloudflare.cloudflared` |
| Debian / Ubuntu / WSL | trình cài đặt (setup wizard) có thể tải về `~/.local/bin`, hoặc xem <https://pkg.cloudflare.com> |
| Linux khác | tải `cloudflared-linux-amd64` (hoặc `-arm64`) từ <https://github.com/cloudflare/cloudflared/releases/latest>, chạy `chmod +x` rồi đặt vào `PATH` |

Chạy:

```bash
cloudflared tunnel --url http://localhost:8123
```

Lệnh sẽ in ra một dòng dạng `https://random-words-here.trycloudflare.com`. Endpoint MCP của bạn là:

```
https://random-words-here.trycloudflare.com/mcp?key=<MCP_URL_API_KEY>
```

- Giữ cửa sổ terminal này mở. Nhấn Ctrl+C để tắt tunnel.
- URL **thay đổi mỗi lần** khởi động lại, nên mỗi lần bạn phải cập nhật lại trên nền tảng AI.
- Quick tunnel **không hỗ trợ SSE**: luôn dùng `/mcp`, không dùng `/sse`.

## Cách 2: Cloudflare named tunnel (domain cố định)

Cần một tài khoản Cloudflare miễn phí và một domain có DNS quản lý trên Cloudflare.

**A. Từ dashboard (dễ nhất, dùng được cả trên Windows):**

1. Cloudflare dashboard → **Zero Trust** → **Networks** → **Tunnels** → **Create a tunnel** → *Cloudflared*.
2. Đặt tên (ví dụ `local-mcp`). Trang sẽ hiện một lệnh cài đặt có chứa **token**.
3. Ở mục **Public hostname**, thêm ví dụ `mcp.example.com` → service `HTTP` → `localhost:8123`.
4. Chạy connector với token đó:

   ```bash
   cloudflared tunnel --no-autoupdate run --token <TOKEN>
   ```

   Để tunnel tiếp tục chạy sau khi khởi động lại máy, hãy cài nó thành service:
   `sudo cloudflared service install <TOKEN>` (macOS/Linux) hoặc `cloudflared.exe service install <TOKEN>`
   trong PowerShell chạy với quyền admin (Windows).

   Mẹo: lưu token vào một file chỉ chủ sở hữu mới đọc được và dùng `--token-file <file>`, để token không
   xuất hiện trong lịch sử lệnh shell hay danh sách tiến trình.

**B. Từ dòng lệnh:**

```bash
cloudflared tunnel login                         # mở trình duyệt, chọn domain của bạn
cloudflared tunnel create local-mcp
cloudflared tunnel route dns local-mcp mcp.example.com
cloudflared tunnel run --url http://localhost:8123 local-mcp
```

Endpoint của bạn: `https://mcp.example.com/mcp?key=<MCP_URL_API_KEY>`

Bảo vệ thêm (tùy chọn): đặt một policy **Cloudflare Access** trước hostname. Lưu ý rằng hầu hết các nền tảng AI
trên web không đăng nhập qua Access được, nên chỉ dùng cách này với các client có thể gửi header service token
của Access.

## Cách 3: ngrok

1. Đăng ký tại <https://ngrok.com>, cài đặt (`brew install ngrok`, `winget install ngrok.ngrok`, hoặc từ trang
   tải về) và sao chép authtoken từ dashboard.
2. Nhận domain tĩnh miễn phí của bạn trong dashboard (**Domains**).
3. Chạy:

   ```bash
   ngrok config add-authtoken <TOKEN>
   ngrok http 8123 --url=<your-name>.ngrok-free.app
   ```

Endpoint của bạn: `https://<your-name>.ngrok-free.app/mcp?key=<MCP_URL_API_KEY>`

Nếu nền tảng nhận về một trang HTML "You are about to visit..." thay vì JSON, đó là trang cảnh báo trình duyệt
của gói ngrok miễn phí; thường nó chỉ ảnh hưởng tới trình duyệt, nhưng nếu nó chặn nền tảng AI của bạn thì hãy
dùng Cloudflare.

## Cách 4: Tailscale Funnel

Cần Tailscale ≥ 1.52, đã đăng nhập, và Funnel được cho phép trong tailnet policy (lần chạy đầu tiên sẽ in ra
một link để bật).

```bash
tailscale funnel --bg 8123      # → https://<machine>.<tailnet>.ts.net
tailscale funnel status
tailscale funnel reset          # tắt
```

Endpoint của bạn: `https://<machine>.<tailnet>.ts.net/mcp?key=<MCP_URL_API_KEY>`

Nếu chỉ các thiết bị của chính bạn cần truy cập (ví dụ một desktop client trên laptop), hãy dùng
`tailscale serve --bg 8123`: cách này chỉ truy cập được bên trong tailnet của bạn, không truy cập được từ internet.

## Cách 5: dùng chứng chỉ HTTPS của riêng bạn

Nếu máy có IP public và một domain có chứng chỉ (ví dụ từ Let's Encrypt), server có thể tự phục vụ HTTPS:

```bash
MCP_TLS_CERT=/path/fullchain.pem MCP_TLS_KEY=/path/privkey.pem npm run start:bg
```

Khi đó bạn cũng cần `MCP_HOST=0.0.0.0` và cấu hình firewall/router để chuyển tiếp cổng (port-forward). Tunnel
đơn giản hơn và không mở cổng nào từ bên ngoài vào, nên hãy ưu tiên các cách 1–4.

## Kiểm tra URL public

Từ bất kỳ máy nào:

```bash
URL=https://<your-public-host>
KEY=<MCP_URL_API_KEY>

curl -s "$URL/health"                                  # {"status":"ok",...}
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$URL/mcp"   # 401 = đã bật xác thực (tốt)
curl -s -X POST "$URL/mcp?key=$KEY" \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'
# → kết quả trả về có chứa "serverInfo"
```

Nếu `/health` chạy được nhưng `/mcp?key=...` trả về `403`, nghĩa là key sai. Nếu không có phản hồi nào, hãy
kiểm tra xem cả server (`npm run status`, `npm run logs`) và tunnel có đang chạy không.

## Checklist bảo mật

- **Không bao giờ** đặt `MCP_NO_AUTH=true` trên server đã mở ra ngoài.
- Giữ `MCP_HOST=127.0.0.1`; tunnel kết nối tới server ngay trên máy.
- Chỉ cho phép những thư mục mà AI thật sự cần; giữ `.ssh`, thông tin đăng nhập cloud và file `.env` của chính
  dự án trong `MCP_DENY_PATHS` (trình cài đặt đã điền sẵn các mục này).
- Cân nhắc đặt `MCP_ENABLE_SHELL=false` khi mở public: khi không có shell, nếu key bị lộ thì người khác cũng chỉ
  đụng được tới file trong các thư mục được cho phép.
- Giá trị `?key=` nằm ngay trong URL, nên có thể bị lưu lại trong phần cài đặt của nền tảng AI, log của nhà
  cung cấp tunnel và lịch sử trình duyệt. Hãy coi toàn bộ URL như một mật khẩu. Để đổi key: chạy lại setup,
  chọn *Auto-generate a new key*, rồi cập nhật URL trên mọi nền tảng.
- Tắt những gì không dùng: `npm stop` cho server (dùng được bất kể server được khởi động bằng cách nào), Ctrl+C / `tailscale funnel reset` cho tunnel.
- Theo dõi `npm run logs`: mọi request đều được ghi log kèm method, path và status.

Tiếp theo: [kết nối endpoint với gemini.google.com và các nền tảng AI web khác](WEB-AI-CLIENTS-VI.md).
