import { atom, read, update } from 'claude-code'
import type { EngineInterface, PromptComposeSection } from 'claude-code'

// Critical thinking: công tắc mặc định TẮT. Bật thì mọi session thêm một mục
// system prompt bảo Claude phản biện chính kế hoạch của mình trong lúc planning
// (plan mode, bước lập kế hoạch của skill orchestrate) trước khi trình bày hoặc
// bắt tay làm. Mỗi session mới bắt đầu ở trạng thái tắt (mặc định của atom); bật
// trong panel chỉ có hiệu lực đến hết session đó vì công tắc nằm trong $.state,
// không ghi $.store.

export const SECTION_ID = 'maestro:critical-thinking'

export const isCriticalOn = atom(
  { plugin: 'maestro', key: 'isCriticalOn' } as const,
  false,
)

export const CRITICAL_SECTION = [
  '# Chế độ Critical thinking (mod Maestro)',
  'Người dùng đã bật Critical thinking. Khi bạn đang lập kế hoạch (plan mode, bước',
  'lập kế hoạch của skill orchestrate, hoặc chọn hướng làm cho yêu cầu nhiều bước',
  'hay có rủi ro), hãy phản biện chính bản nháp kế hoạch TRƯỚC khi trình bày cho',
  'người dùng hoặc bắt tay làm:',
  '1. Giả định ẩn: nêu 3–5 điều kế hoạch ngầm coi là đúng; đánh dấu điều dễ sai',
  'nhất và hậu quả nếu nó sai.',
  '2. Pre-mortem: giả sử kế hoạch hỏng, nêu 2–3 nguyên nhân gốc (edge case, phụ',
  'thuộc, chi phí ẩn, bước khó quay lại) và cách giảm thiểu.',
  '3. Phương án khác: ít nhất một hướng ngược lại, kèm lý do vẫn chọn hướng hiện tại',
  '(hoặc đổi hướng).',
  '4. Câu hỏi chặn: chỉ hỏi người dùng khi câu trả lời làm đổi kế hoạch; mỗi câu',
  'nói rõ trả lời thế nào thì chọn hướng nào.',
  'Mỗi ý phải gắn với yêu cầu đang làm (tên file, thành phần, luồng dữ liệu), không',
  'nêu rủi ro chung chung. Sửa kế hoạch theo phản biện rồi trình bày bản đã sửa kèm',
  'mục "Đã phản biện" 3–6 dòng. Nếu có tool Agent và kế hoạch lớn, có thể giao một',
  'subagent chỉ đọc kế hoạch để phản biện độc lập.',
  'Câu hỏi ngắn, lỗi nhỏ hoặc việc chỉ vài lệnh thì bỏ qua, làm trực tiếp.',
].join('\n')

export async function setCritical($: EngineInterface, on: boolean) {
  await update($, isCriticalOn, () => on)
  $.ui.toast(
    on
      ? 'Maestro: đã bật Critical thinking đến hết session này'
      : 'Maestro: đã tắt Critical thinking',
  )
}

export async function toggleCritical($: EngineInterface) {
  await setCritical($, !(await read($, isCriticalOn)))
}

// Mục system prompt của Critical thinking; undefined khi công tắc tắt. Handler
// prompt.compose chung nằm ở maestro.ts (engine chỉ cho đăng ký một lần).
export async function criticalSection($: EngineInterface): Promise<PromptComposeSection | undefined> {
  if (!(await read($, isCriticalOn))) return undefined

  return { id: SECTION_ID, text: CRITICAL_SECTION, scope: 'session' }
}
