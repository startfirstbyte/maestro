---
name: review-pr
description: Review một Pull Request vừa tạo (nếu công tắc Auto review PR đang Bật) hoặc PR được chỉ định, chỉ báo phát hiện, không đăng comment. Dùng khi vừa tạo PR hoặc khi người dùng yêu cầu review PR / gõ "/review-pr <số PR hoặc URL>".
---

# Review PR

Dùng khi người dùng yêu cầu review PR / gõ `/review-pr <số PR hoặc URL>` (trên Claude Code là `/maestro:review-pr`). Trên Claude Code, Auto review PR không đi qua skill này: hook của Maestro tự nhắc dùng skill review của project hoặc `code-review` ngay sau `gh pr create`. Trên Antigravity, skill này là đường chính cho Auto review PR (xem `references/antigravity.md`).

1. Xác định PR và chống review lặp: lấy URL/số PR từ output của `gh pr create` hoặc từ tham số người dùng. Nếu PR này đã được review trong phiên/cuộc trò chuyện hiện tại thì không review lặp.
2. Lấy thay đổi: chạy `gh pr diff <số PR>` (và `gh pr view <số PR>` nếu cần mô tả).
3. Nếu project có skill review riêng (tên chứa "review", khác `review-pr`), dùng nó. Không thì tự review: tìm lỗi đúng đắn trong phần thay đổi — logic sai, thiếu xử lý lỗi, điều kiện biên, rò rỉ bí mật, test thiếu hoặc hỏng. Bỏ qua nhận xét về style.
4. Báo ngắn gọn các phát hiện (file:dòng, vấn đề, tình huống gây lỗi) hoặc "không thấy lỗi" cho người dùng.
5. Không đăng comment lên PR và không sửa code, trừ khi người dùng yêu cầu.
