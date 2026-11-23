# Orchestrate trên Antigravity

Chỉ đọc file này khi đang chạy trong Antigravity. Trên Claude Code dùng tool `Agent`, không cần file này.

## Gọi subagent
Dùng tool `invoke_subagent` với `TypeName: "research"` (chỉ đọc/tìm kiếm) hoặc `TypeName: "self"` (cần sửa file/chạy lệnh), và truyền tham số `Model`:
- `"flash_lite"` hoặc `"flash"` cho bậc **Rẻ**
- `"flash"` hoặc `"pro"` cho bậc **Vừa**

Nhiều task tương tự (≳ 5 task): có thể dùng `run_workflow` để fan-out song song; **bắt buộc đọc skill `run-workflow` trước** để viết script Python đúng chuẩn (`agent`, `parallel`, `finish`).

## Công tắc Critical thinking
Kiểm tra dựa vào `systemMessage` do Maestro hook tiêm, hoặc gọi MCP tool `get_state` của server `maestro_panel` khi cần trạng thái hiện tại. Công tắc **Bật** (hoặc người dùng yêu cầu phản biện) thì áp dụng skill `critical-thinking` ở bước lập kế hoạch.

## Workspace và nhắn tiếp
- Hai task trùng file thì chạy nối tiếp, hoặc dùng `Workspace: "share"`; khi dùng `share`, phải merge/áp dụng thay đổi về workspace chính trước khi kết thúc.
- Nhắn tiếp cho subagent qua `send_message`.
