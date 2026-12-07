# Maestro

Maestro là "nhạc trưởng" của một session Claude: bộ công cụ giúp điều phối nhiều agent để tiết kiệm token, kiểm tra độ tin cậy của công việc (trên Claude: chấm báo cáo của sub agent; trên Antigravity: phản biện kế hoạch trước khi làm), và tự động review Pull Request vừa tạo. Plugin chạy trên Claude Code (terminal) và Claude Desktop; cùng source còn có phần cho Google Antigravity.

## Tính năng

Bảng này mô tả phần chạy trên Claude Code và Claude Desktop; phần Antigravity xem bảng bên dưới.

| Công cụ | Làm gì | Mặc định |
|---|---|---|
| **Orchestrator gate** | Thêm vào system prompt chỉ dẫn dùng skill `maestro:orchestrate` (model chính lập kế hoạch, giao task con, kiểm tra và tổng hợp) và chỉ cho sub agent chạy model đã chọn. | Bật, `haiku` và `sonnet` |
| **Critical thinking** | Trọng tài độc lập chấm báo cáo của sub agent: đối chiếu từng khẳng định với transcript của agent đó. | Bật, Shadow, `sonnet` |
| **Auto review PR** | Sau `gh pr create` (hoặc tool MCP tạo PR), nhắc Claude review PR đó ngay; chỉ báo kết quả, không đăng comment. | Luôn bật |
| **Panel Maestro** | Nút **Maestro** ở footer và lệnh `/maestro-agents`: tab Agents (session chính và các sub agent), tab Tools (cổng model và trọng tài). | |
| `/maestro` | Kiểm tra Maestro đã được nạp. | |

Công tắc và lựa chọn chỉ có hiệu lực đến hết session hiện tại; session mới luôn bắt đầu ở mặc định.

### Orchestrator gate

Cổng chỉ áp dụng cho sub agent do session chính giao qua tool `Agent` (không áp dụng cho fork, resume, workflow, teammate hay agent do sub agent gọi):

- Lời gọi nêu model ngoài danh sách bị từ chối, kèm danh sách model được phép.
- Lời gọi không nêu model mà agent `general-purpose` / `claude` sẽ chạy theo model cha không được phép thì được đổi sang model được phép (ưu tiên `sonnet`).
- Không chọn model nào, hoặc tắt công tắc, thì không ép gì. Tắt công tắc cũng bỏ mục system prompt.

### Critical thinking (trọng tài)

- **Tốn thêm một lần gọi model** (`sonnet` hoặc `opus`) cho mỗi sub agent do session chính giao, và thêm một lần cho mỗi lần agent làm lại. Agent đợi trọng tài trước khi dừng (tối đa 90 giây).
- **Shadow** (mặc định): chỉ ghi lại phán quyết, báo cáo đi tiếp như thường.
- **Enforce**: báo cáo trượt thì trả agent về làm lại, tối đa 2 lần.
- Trọng tài lỗi hoặc quá giờ thì ghi "Not judged", không bao giờ chặn agent.
- Phán quyết hiện ngay dưới lời gọi `Agent` trong transcript; bấm để xem từng khẳng định.
- Không còn tự phản biện kế hoạch khi planning: cần thì yêu cầu Claude phản biện, hoặc gọi `/maestro:critical-thinking`.

### Claude Code và Antigravity dùng chung một source

| Thành phần | Claude Code / Desktop | Google Antigravity | File |
|---|---|---|---|
| Skill `orchestrate` | Gọi subagent qua tool `Agent` (`haiku`, `sonnet`) | `invoke_subagent` (`flash_lite`, `flash`, `pro`); xem `skills/orchestrate/references/antigravity.md` | `skills/orchestrate/SKILL.md` |
| Skill `review-pr` | Gọi tay bằng `/maestro:review-pr` | `/review-pr` hoặc tự động sau khi tạo PR | `skills/review-pr/SKILL.md` |
| Chế độ Orchestrate | Hook `prompt.compose` và cổng model ở `agent.spawn` | Rule luôn bật, công tắc trong Maestro Panel | `hooks/tools/orchestrate.ts`, `hooks/tools/gate.ts`, `rules/AGENTS.md` |
| Critical thinking | Trọng tài chấm báo cáo sub agent (`classic.SubagentStop`) | Phản biện kế hoạch bằng skill `critical-thinking` khi công tắc bật (mặc định) | `hooks/tools/judge.ts`, `skills/critical-thinking`, `rules/AGENTS.md` |
| Auto review PR | Hook `tool.call` bắt `gh pr create`, nhắc dùng skill review của project hoặc `code-review` (không có công tắc trong panel) | Chỉ dẫn trong `rules/AGENTS.md` và `skills/review-pr`, công tắc trong Maestro Panel | `hooks/tools/review.ts`, `rules/AGENTS.md` |
| `/maestro`, `/maestro-agents`, panel | Nút Maestro ở footer; panel theo dõi agent và chỉnh công cụ; dòng phán quyết trong transcript | Maestro Panel (`ui/`) và giao diện Subagents / Customizations của Antigravity | `hooks/tools/agents.tsx`, `pane-agents.tsx`, `pane-tools.tsx`, `verdict.tsx`, `maestro.ts` |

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
