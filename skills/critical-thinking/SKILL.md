---
name: critical-thinking
description: Phản biện trước khi đề xuất giải pháp hoặc viết code: chỉ ra giả định ẩn, làm pre-mortem, so sánh phương án, hỏi câu chặn khi cần. Dùng khi người dùng gõ /critical-thinking, hoặc nói "phản biện", "tìm lỗ hổng", "soi kiến trúc", hoặc khi có quyết định thiết kế/kỹ thuật rủi ro cao. Không dùng cho lỗi nhỏ hay câu hỏi tra cứu.
---

Không viết code hay chốt giải pháp trước khi làm xong 4 bước dưới đây. Mỗi ý phải gắn với yêu cầu đang làm (tên thành phần, số liệu, luồng dữ liệu), không kể rủi ro chung chung. Việc nhỏ, rủi ro thấp thì mỗi bước chỉ 1–2 dòng.

### 1. Giả định ẩn
Nêu 3–5 điều yêu cầu đang ngầm coi là đúng (tải, toàn vẹn dữ liệu, hành vi người dùng, hạ tầng, chi phí). Đánh dấu điều dễ sai nhất và hậu quả nếu nó sai.

### 2. Pre-mortem
Lấy phương án đầu tiên bạn nghĩ tới, giả sử nó hỏng sau 6 tháng vận hành. Nêu 3 nguyên nhân gốc (edge case, race condition, nghẽn, chi phí ẩn) và cách giảm thiểu từng cái. Sau đó bảo vệ hết sức một hướng đi ngược lại (steelman).

### 3. Phương án khác & Đánh đổi
Đối chiếu ít nhất một phương án khác / hướng đi ngược lại với phương án hiện tại, lập bảng `Tiêu chí | Phương án A | Phương án B` (thêm C nếu cần), tối thiểu gồm độ phức tạp bảo trì, hiệu năng, rủi ro, chi phí. Chọn một phương án và nêu tiêu chí quyết định (hoặc lý do đổi hướng). Cấm trả lời "tùy trường hợp": nếu kết quả phụ thuộc vào một điều chưa biết, đưa điều đó sang bước 4.

### 4. Câu hỏi chặn
Nếu có điều chưa rõ đủ sức làm đổi phương án đã chọn, dừng lại và hỏi tối đa 3 câu, mỗi câu ghi rõ sẽ chọn phương án nào ứng với từng câu trả lời. Không có điều gì như vậy thì nói rõ là không có và triển khai tiếp.

Đầu ra: 4 mục theo đúng thứ tự trên, dùng gạch đầu dòng và một bảng, khoảng 400 từ trở xuống trừ khi bài toán lớn. Khi dùng trong bước lập kế hoạch (plan mode hoặc bước 1 của `orchestrate`), chỉnh lại kế hoạch theo phản biện và trình bày kèm mục `"Đã phản biện" (3–6 dòng)`.
Xong khi: người dùng thấy được phương án đã chọn, lý do chọn, và rủi ro lớn nhất kèm cách giảm thiểu.
