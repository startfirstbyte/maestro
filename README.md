# Maestro

Maestro là "nhạc trưởng" của một session Claude: bộ công cụ giúp điều phối nhiều agent để tiết kiệm token, phản biện kế hoạch trước khi làm, và tự động review Pull Request vừa tạo. Plugin chạy trên Claude Code (terminal) và Claude Desktop; cùng source còn có phần cho Google Antigravity.

## Tính năng

| Công cụ | Làm gì | Mặc định |
|---|---|---|
| **Orchestrate** | Thêm vào system prompt chỉ dẫn dùng skill `maestro:orchestrate`: model chính lập kế hoạch, giao task con cho model rẻ hơn (`haiku`, `sonnet`) qua tool `Agent`, rồi kiểm tra và tổng hợp. | Bật |
| **Critical thinking** | Khi lập kế hoạch, Claude phản biện bản nháp trước (giả định ẩn, pre-mortem, phương án khác, câu hỏi chặn). | Tắt |
| **Auto review PR** | Sau `gh pr create` (hoặc tool MCP tạo PR), nhắc Claude review PR đó ngay; chỉ báo kết quả, không đăng comment. | Bật |
| **Panel Maestro** | Nút **Maestro** ở footer và lệnh `/agents`: tab Tools để bật/tắt ba công tắc, tab Agents liệt kê agent đang chạy với model, effort và thời gian. | |
| `/maestro` | Kiểm tra Maestro đã được nạp. | |

Công tắc chỉ có hiệu lực đến hết session hiện tại; session mới luôn bắt đầu ở mặc định.

### Claude Code và Antigravity dùng chung một source

| Thành phần | Claude Code / Desktop | Google Antigravity | File |
|---|---|---|---|
| Skill `orchestrate` | Gọi subagent qua tool `Agent` (`haiku`, `sonnet`) | `invoke_subagent` (`flash_lite`, `flash`, `pro`); xem `skills/orchestrate/references/antigravity.md` | `skills/orchestrate/SKILL.md` |
| Skill `review-pr` | Gọi tay bằng `/maestro:review-pr` | `/review-pr` hoặc tự động sau khi tạo PR | `skills/review-pr/SKILL.md` |
| Chế độ Orchestrate | Hook `prompt.compose` | Rule luôn bật | `hooks/tools/orchestrate.ts`, `rules/AGENTS.md` |
| Auto review PR | Hook `tool.call` bắt `gh pr create`, nhắc dùng skill review của project hoặc `code-review` | Chỉ dẫn trong `rules/AGENTS.md` và `skills/review-pr` | `hooks/tools/review.ts`, `rules/AGENTS.md` |
| `/maestro`, `/agents`, panel | Nút Maestro ở footer và panel theo dõi agent | Giao diện Subagents / Customizations của Antigravity | `hooks/tools/agents.tsx`, `hooks/tools/maestro.ts` |

Phần Antigravity (`ui/`, `hooks.json`, `mcp_config.json`, `rules/`) không được Claude Code đọc.

## Cài đặt trên Claude Code

Thư mục này vừa là plugin vừa là marketplace `maestro-hub` (`.claude-plugin/marketplace.json`). Trong terminal:

```
/plugin marketplace add <đường dẫn tới thư mục maestro>
/plugin install maestro@maestro-hub
```

Hoặc từ dòng lệnh:

```powershell
claude plugin marketplace add <đường dẫn tới thư mục maestro>
claude plugin install maestro@maestro-hub
```

Trong app Claude Desktop (không chạy được `/plugin`): bấm **+** cạnh ô prompt, chọn **Plugins**, **Add marketplace**, nhập đường dẫn thư mục maestro, rồi **Add plugin** và chọn `maestro`.

Marketplace dạng thư mục nên Claude Code đọc thẳng source: sửa mã xong gõ `/reload-plugins`, không phải cài lại.

Gỡ cài đặt:

```
/plugin uninstall maestro@maestro-hub
/plugin marketplace remove maestro-hub
```

## Cài đặt trên Antigravity

Khai báo thư mục chứa plugin trong `~/.gemini/config/plugins.json`:

```json
{
  "entries": [
    { "path": "<thư mục cha của maestro>", "include_only": ["maestro"] }
  ]
}
```

Sửa skill hay rule thì Antigravity đọc trực tiếp từ source, không cần cài lại. Bật/tắt tại **Customizations → Plugins → Maestro**. Gỡ: xóa mục tương ứng khỏi `plugins.json`.

## Cấu hình

Một tùy chọn trong cấu hình plugin:

- `reviewSkill`: tên skill dùng cho Auto review PR (ví dụ `pr-review`). Để trống thì Maestro tự tìm skill review của project, không có thì dùng `code-review`.

## Phát triển

```powershell
claude plugin validate .
claude plugin test .
npx -y -p typescript@5.9.3 tsc -p .
```

- Mỗi công cụ là một file trong `hooks/tools/`; `hooks/register.tsx` chỉ gọi hàm đăng ký của từng công cụ. Kiểu của `$.state` khai báo ở `types/index.d.ts`.
- Số phiên bản lấy từ một nguồn duy nhất, `.claude-plugin/plugin.json`. Sau khi đổi phiên bản, chạy `node scripts/sync-version.mjs` để cập nhật các file còn lại (`--check` chỉ kiểm tra, không ghi). Sửa `ui/src` thì build lại bằng `npm run build` trong `ui/`.

## Giấy phép

MIT, xem `LICENSE`.
