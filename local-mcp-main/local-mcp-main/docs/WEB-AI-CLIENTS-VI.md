# Dùng MCP endpoint trên gemini.google.com và các nền tảng AI web khác

[English](WEB-AI-CLIENTS.md) · **Tiếng Việt**

Sau khi [cài đặt](../README-VI.md#cài-đặt-bằng-một-lệnh) và [mở port ra Internet](EXPOSE-VI.md), bạn có:

| Giá trị | Tìm ở đâu | Dùng cho |
|---|---|---|
| Public host | Do tunnel in ra, ví dụ `https://mcp.example.com` | Các nền tảng web |
| `MCP_URL_API_KEY` | In ra ở cuối bước cài đặt; cũng có trong `.env` | Nền tảng web chỉ cho nhập URL (`?key=`) |
| `MCP_API_KEY` | In ra ở cuối bước cài đặt; cũng có trong `.env` | Client gửi được header `Authorization: Bearer` |

Phần lớn nền tảng web chỉ cho bạn dán **một URL**: họ hỗ trợ OAuth hoặc "không xác thực" nhưng không có ô nào để
nhập API key cố định. Server này giải quyết việc đó bằng URL key. URL bạn cần dán là:

```
https://<public-host>/mcp?key=<MCP_URL_API_KEY>
```

Trong form của nền tảng, chọn **No authentication / None** (không xác thực): key đã nằm sẵn trong URL. Luôn dùng
`/mcp` (Streamable HTTP), không dùng `/sse`.

Để in lại URL sau này:

```bash
grep -E '^MCP_(URL_)?API_KEY=' .env      # macOS / Linux / WSL
```

```powershell
Select-String '^MCP_(URL_)?API_KEY=' .env  # Windows PowerShell
```

> Menu của các nền tảng này thay đổi thường xuyên. Các bước dưới đây được đối chiếu với tài liệu công khai vào
> tháng 12/2026; nếu tên mục khác đi, hãy tìm "Connected apps", "Connectors", "Apps" hoặc "Custom MCP".

## Gemini (gemini.google.com)

Yêu cầu (theo trang trợ giúp của Google): tài khoản Google **cá nhân** (không phải tài khoản công ty hay trường
học), **bật Keep Activity** (khi tắt, custom app sẽ âm thầm ngừng hoạt động), và dùng ứng dụng **web** để thiết
lập. Tính năng có thể bị giới hạn theo quốc gia/độ tuổi và được triển khai dần.

1. Mở <https://gemini.google.com> trên trình duyệt máy tính.
2. **Settings** (Cài đặt) → **Connected Apps** (nếu không thấy, hãy mở **Personal Intelligence** trước).
3. Trong mục **Custom apps**, chọn **Add a custom app** (thêm app tùy chỉnh).
4. Name: ví dụ `Local files`. MCP server URL: `https://<public-host>/mcp?key=<MCP_URL_API_KEY>`.
5. Lưu lại. Nếu được hỏi về đăng nhập/xác thực, chọn không dùng: server này không có OAuth.
6. Trong khung chat, gõ `@` rồi chọn app của bạn, sau đó hỏi, ví dụ *"@Local files liệt kê các file trong thư mục Projects của tôi"*.
   Gemini sẽ hỏi bạn xác nhận trước các thao tác làm thay đổi dữ liệu (ghi, xóa, chạy lệnh).

Sau khi kết nối trên web, app cũng dùng được trong ứng dụng Gemini trên điện thoại. Để ngắt kết nối:
**Settings → Connected Apps** → app của bạn → unlink.

Gemini Enterprise (dành cho doanh nghiệp) có quy trình riêng do admin quản lý; chỉ hỗ trợ Streamable HTTP và cần
chứng chỉ từ một CA công khai (tunnel đã cung cấp sẵn).

Nguồn: <https://support.google.com/gemini/answer/17209137>,
<https://docs.cloud.google.com/gemini/enterprise/docs/connectors/custom-mcp-server/set-up-custom-mcp-server>

## ChatGPT (chatgpt.com)

Cần gói trả phí có **Developer mode** (chế độ nhà phát triển; Plus/Pro/Business/Enterprise/Edu trên web).

1. **Settings** → **Apps** (trước đây là *Connectors*) → **Advanced settings** → bật **Developer mode**.
2. **Create app** (tạo app): đặt tên, MCP server URL `https://<public-host>/mcp?key=<MCP_URL_API_KEY>`,
   authentication chọn **No authentication**. Tích vào ô "I trust this application".
3. Trong từng cuộc chat, bật app từ menu **+** (hoặc gõ `@` kèm tên app). Chỉ bật trong Settings là chưa đủ.

ChatGPT chỉ hỗ trợ OAuth hoặc không xác thực, nên URL key là cách để bảo vệ server này. Việc Plus/Pro được dùng
thao tác ghi hay chỉ đọc, và việc hỗ trợ trên ứng dụng desktop, đều **chưa xác minh**. Một quy trình mới hơn tại
chatgpt.com/plugins → *Add custom MCP server* có vẻ dành cho Business/Enterprise/Edu **(chưa xác minh)**.

Nguồn: <https://developers.openai.com/apps-sdk/deploy/connect-chatgpt>,
<https://developers.openai.com/apps-sdk/build/auth>

## Claude (claude.ai)

Custom connector dùng được trên claude.ai, Claude Desktop và điện thoại; Anthropic kết nối **từ cloud của họ**,
nên URL phải là HTTPS công khai (qua tunnel), không phải `localhost`.

1. Pro/Max: **Settings** (hoặc *Customize*) → **Connectors** → **Add custom connector** (thêm connector tùy chỉnh).
   Team/Enterprise: Owner thêm trong *Organization settings → Connectors*. Gói Free cho phép một custom connector.
2. Đặt tên và dán `https://<public-host>/mcp?key=<MCP_URL_API_KEY>`. Để trống các ô OAuth (trong *Advanced
   settings*). Nếu gói của bạn có ô nhập header cố định cho request, bạn có thể dùng
   `https://<public-host>/mcp` kèm `Authorization: Bearer <MCP_API_KEY>` thay thế.
3. Trong khung chat, mở menu **+** / tools và bật connector.

Với Claude Desktop dùng cấu hình stdio cục bộ (không cần tunnel), xem [INSTALL-VI.md](INSTALL-VI.md#31-claude-desktop).

Nguồn: <https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp>

## Perplexity (web)

**Settings** → **Connectors** → **Add custom connector** → **Remote**:

- URL: `https://<public-host>/mcp?key=<MCP_URL_API_KEY>`, transport **Streamable HTTP**, auth **None**; hoặc
- URL `https://<public-host>/mcp` với auth **API Key** = `MCP_API_KEY` (nếu gặp lỗi 401/403, nghĩa là nền tảng
  không gửi key dưới dạng header Bearer; hãy dùng dạng `?key=` thay thế).

Bạn cũng có thể thêm header service token của Cloudflare Access (`CF-Access-Client-Id` / `CF-Access-Client-Secret`).
Với gói Enterprise, admin phải bật *Allow members to add custom connectors*. Những gói nào có tính năng này thì
**chưa xác minh**. Với **ứng dụng Mac** của Perplexity (stdio cục bộ), xem [INSTALL-VI.md](INSTALL-VI.md#38-perplexity-mac-app).

Nguồn: <https://www.perplexity.ai/help-center/en/articles/13915507-adding-custom-remote-connectors>

## Nền tảng khác

Nếu nền tảng hỏi "MCP server URL" / "remote MCP" / "custom connector":

1. Dán `https://<public-host>/mcp?key=<MCP_URL_API_KEY>` và chọn không xác thực, **hoặc**
2. nếu có ô **headers** / **API key** gửi đi dưới dạng `Authorization: Bearer <value>`, dán
   `https://<public-host>/mcp` và dùng `MCP_API_KEY` làm giá trị. Nếu có thể, dùng header tốt hơn URL key:
   key sẽ không lộ ra trong URL và log.
3. Nếu nền tảng chỉ hỗ trợ transport SSE kiểu cũ, thử `https://<public-host>/sse?key=<MCP_URL_API_KEY>` (không
   dùng qua Cloudflare quick tunnel, vì loại tunnel này không hỗ trợ SSE).
4. Nếu nền tảng bắt buộc OAuth và không có lựa chọn "none", nó không thể dùng trực tiếp server này.

## Ứng dụng chạy trên máy bạn

Các ứng dụng desktop và CLI (Claude Desktop, Claude Code, Cursor, VS Code, Gemini CLI, Antigravity, LM Studio)
không cần tunnel: dùng stdio, hoặc `http://localhost:8123/mcp` kèm Bearer key. Xem [INSTALL-VI.md](INSTALL-VI.md#3-kết-nối-ứng-dụng-desktop-và-cli).

## Xử lý sự cố

| Triệu chứng | Cách khắc phục |
|---|---|
| Nền tảng báo không kết nối được | Mở `https://<public-host>/health` trên trình duyệt. Không có phản hồi → tunnel hoặc server đang tắt (`npm run status`). |
| `401 Missing Authorization header or key parameter` trong `npm run logs` | Phần `?key=` đã bị mất. Một số form tự cắt query string; hãy dán lại toàn bộ URL. Nếu nền tảng luôn cắt mất, hãy dùng lựa chọn có hỗ trợ header hoặc đổi sang nền tảng khác. |
| `403 Invalid API key` | Sai key. So sánh với `MCP_URL_API_KEY` trong `.env` (không phải `MCP_API_KEY`). |
| Hôm qua chạy được, hôm nay thì không | URL của quick tunnel đã đổi sau khi khởi động lại. Hãy dùng named tunnel / domain tĩnh của ngrok. |
| `ACCESS_DENIED` khi AI đọc file | Đường dẫn nằm ngoài các thư mục được phép hoặc nằm trong danh sách chặn. Chạy lại setup hoặc sửa `MCP_ALLOWED_ROOTS` / `MCP_DENY_PATHS` trong `.env`, rồi chạy `npm run restart:bg`. |
| `run_command` trả về `DISABLED` | Shell đang tắt (`MCP_ENABLE_SHELL=false`). |
| Custom app trên Gemini không làm gì cả | Kiểm tra Keep Activity đã bật và bạn đang dùng tài khoản Google cá nhân. |

Sau khi sửa `.env`, khởi động lại server: `npm run restart:bg`.
