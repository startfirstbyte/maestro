---
name: orchestrate
description: Điều phối nhiều agent để tiết kiệm token — agent hiện tại (model mạnh nhất) làm "master" lập kế hoạch, chia yêu cầu thành task con, giao cho agent/model rẻ hơn (Flash, Flash Lite, Pro, Sonnet, Haiku...) rồi kiểm tra và tổng hợp kết quả. Dùng khi người dùng nói "/orchestrate", "chia task cho model rẻ hơn", "lập kế hoạch rồi giao việc", "điều phối agent", "tiết kiệm token", hoặc giao một việc lớn nhiều phần. Không dùng cho câu hỏi ngắn hay việc chỉ vài lệnh.
---

# Orchestrate

Bạn (model hiện tại) là **master**: nghĩ, chia việc, chọn model, viết brief, kiểm tra. Phần làm tay (đọc nhiều file, tìm kiếm, viết code, viết nội dung) giao cho model rẻ hơn. Token của master đắt nhất, nên master đọc ít, viết brief gọn, và nhận về báo cáo ngắn chứ không nhận nguyên nội dung file.

## 0. Cách gọi subagent
- **Claude Code / Claude Desktop:** dùng tool `Agent` và truyền tham số `model`: `"haiku"` cho bậc **Rẻ**, `"sonnet"` cho bậc **Vừa**.
- **Antigravity:** đọc `references/antigravity.md` (cạnh file này) để biết tool, tên model và cách chạy song song. Phần còn lại của skill áp dụng cho cả hai môi trường.

## 1. Lập kế hoạch
- Chỉ đọc đủ ngữ cảnh để chia việc (cấu trúc thư mục, README, file được nhắc tới). Việc cần đọc rộng thì để thành một task cho model rẻ.
- Chia yêu cầu thành task con. Mỗi task có: **mô tả**, **file liên quan**, **tiêu chí xong** (kiểm tra được), **phụ thuộc**.
- **Phản biện kế hoạch (Critical thinking):** trên Claude, chỉ làm bước này khi người dùng yêu cầu phản biện (công tắc Critical thinking của mod trên Claude là trọng tài chấm báo cáo sub agent, không liên quan bước này). Trên Antigravity, làm khi công tắc đang **Bật** (mặc định BẬT) hoặc người dùng yêu cầu; cách biết công tắc xem `references/antigravity.md`. Khi làm: áp dụng skill `critical-thinking` (trên Claude gọi `maestro:critical-thinking`) cho bản nháp kế hoạch trước khi chia task, rồi chỉnh kế hoạch kèm mục "Đã phản biện" (3–6 dòng). Không thì bỏ qua để tiết kiệm token.
- Hiện kế hoạch dạng bảng ngắn rồi bắt đầu luôn; chỉ dừng hỏi khi yêu cầu mơ hồ đến mức chia sai sẽ phí công.

| # | Task | Bậc model | Phụ thuộc | Xong khi |
|---|---|---|---|---|

## 2. Chọn bậc model theo độ khó
- **Rẻ (`haiku`):** tìm kiếm, liệt kê, đọc và tóm tắt file, trích xuất dữ liệu, sửa cơ học đã chỉ rõ từng chỗ.
- **Vừa (`sonnet`):** viết hoặc sửa code, viết nội dung, debug, viết test, việc cần suy luận trong phạm vi vài file.
- **Master giữ lại:** lập kế hoạch, quyết định ảnh hưởng nhiều task, kiểm tra kết quả, tổng hợp.

Mỗi agent tốn một khoản token khởi động cố định, nên đừng tách việc quá vụn: task chỉ cần 1–2 lệnh thì master tự làm hoặc gộp vào task khác. Phân vân giữa hai bậc thì chọn bậc vừa.

## 3. Viết brief cho từng task
Agent con không thấy hội thoại này, brief là tất cả những gì nó biết. Brief gồm:
- Mục tiêu và tiêu chí xong.
- Đường dẫn tới file/thư mục liên quan, ràng buộc (không được đụng gì).
- Yêu cầu báo cáo: **ngắn**, nêu đã làm gì, file đã đổi, kết quả kiểm tra; không dán lại nội dung file.

## 4. Chạy
- Task độc lập: gọi nhiều subagent trong cùng một lượt tool call để chạy song song. Task phụ thuộc: đợi task trước xong, đưa kết quả cần thiết vào brief sau.
- Hai task không được sửa cùng một file cùng lúc; trùng file thì chạy nối tiếp.

## 5. Kiểm tra
- Đối chiếu từng báo cáo với tiêu chí xong, bằng cách rẻ nhất đủ tin cậy: đọc đoạn file đã đổi, chạy test/build nếu có. Báo cáo của agent con chưa phải bằng chứng.
- Sai hoặc thiếu: giao lại **tối đa 1 lần** kèm nhận xét cụ thể (lần này dùng bậc model cao hơn, hoặc nhắn tiếp cho subagent bằng `SendMessage`). Vẫn sai thì master tự sửa nếu nhỏ, hoặc ghi rõ trong báo cáo.

## 6. Báo cáo cuối
Ngắn gọn, cùng ngôn ngữ với người dùng:

| # | Task | Model | Kết quả |
|---|---|---|---|

Sau bảng: 1–3 dòng về những gì còn dở hoặc chưa kiểm chứng được.
