# Chế độ Maestro

## Phân biệt Agent chính và Subagent
- Quy tắc điều phối (`orchestrate`) chỉ áp dụng cho **agent chính (master)** khi có công cụ gọi subagent.
- Nếu bạn đang là **subagent** thực hiện một task con được giao, hãy làm trực tiếp phần việc trong brief; tuyệt đối không chạy lại quy trình `orchestrate` hay chia tiếp subagent (trừ khi brief yêu cầu rõ).

## Ba công tắc trong Maestro Panel (`maestro_panel`)
Trạng thái 3 công tắc (**Orchestrate**, **Critical thinking**, **Auto review PR**) được quản lý qua Maestro Panel (nhận qua `systemMessage` do Maestro hook tiêm hoặc kiểm tra bằng MCP tool `get_state` của server `maestro_panel`). Khi người dùng muốn mở bảng điều khiển, gọi `open_panel` của `maestro_panel`.

- **Orchestrate (mặc định Bật):** Khi đang Bật, với yêu cầu nhiều bước hoặc nhiều phần (đọc rộng nhiều file, sửa code ở nhiều chỗ, nghiên cứu rồi tổng hợp), hãy đọc và làm theo skill `orchestrate`. Nếu nhận được thông báo công tắc Orchestrate đang Tắt, hãy làm trực tiếp không cần chia task. Câu hỏi ngắn hoặc việc chỉ vài lệnh / vài lần gọi tool thì làm trực tiếp như bình thường, không cần skill.
- **Critical thinking (mặc định Tắt):** Khi công tắc Critical thinking đang Bật (hoặc người dùng yêu cầu phản biện), trong bước lập kế hoạch (planning / bước 1 của `orchestrate`), hãy đọc và áp dụng skill `critical-thinking` để phản biện bản nháp kế hoạch trước khi trình bày hoặc giao task con.
- **Auto review PR (mặc định Bật):** Sau khi tạo Pull Request (ví dụ `gh pr create`), nếu công tắc Auto review PR đang Bật, hãy đọc và làm theo skill `review-pr` cho PR đó trước khi trả lời người dùng; chỉ báo kết quả, không tự đăng comment lên PR.
