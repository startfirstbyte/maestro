import { atom, read, update } from 'claude-code'
import type { EngineInterface, PromptComposeSection } from 'claude-code'

import { allowedModels } from './gate'

// Chế độ Orchestrate: bật thì mọi session thêm một mục system prompt bảo Claude
// làm theo skill orchestrate (Opus lập kế hoạch, giao task con cho Haiku/Sonnet).
// Mọi session mới đều bật sẵn (mặc định của atom); tắt trong panel chỉ có hiệu
// lực đến hết session đó vì công tắc nằm trong $.state, không ghi $.store.

export const SECTION_ID = 'maestro:orchestrate'

export const isOrchestrateOn = atom(
  { plugin: 'maestro', key: 'isOrchestrateOn' } as const,
  true,
)

export const ORCHESTRATE_SECTION = [
  '# Chế độ Orchestrate (mod Maestro)',
  'Người dùng đã bật chế độ Orchestrate. Với yêu cầu nhiều bước hoặc nhiều phần',
  '(đọc rộng nhiều file, viết hoặc sửa code ở nhiều chỗ, nghiên cứu rồi tổng hợp),',
  'gọi tool Skill với skill `maestro:orchestrate` (đúng tên có tiền tố, không gọi',
  '`orchestrate` trần vì có thể trỏ nhầm sang skill cùng tên ở cấp user) trước khi',
  'bắt tay làm, rồi làm theo đúng quy trình của skill: bạn lập kế hoạch, giao task',
  'con cho model rẻ hơn qua tool',
  'Agent, rồi kiểm tra và tổng hợp kết quả.',
  'Câu hỏi ngắn, việc chỉ vài lệnh hoặc vài lần gọi tool thì làm trực tiếp như',
  'bình thường, không cần skill.',
].join('\n')

export async function setOrchestrate($: EngineInterface, on: boolean) {
  await update($, isOrchestrateOn, () => on)
  $.ui.toast(
    on ? 'Maestro: đã bật Orchestrate' : 'Maestro: đã tắt Orchestrate đến hết session này',
  )
}

export async function toggleOrchestrate($: EngineInterface) {
  await setOrchestrate($, !(await read($, isOrchestrateOn)))
}

// Mục system prompt của Orchestrate; undefined khi công tắc tắt. Handler
// prompt.compose chung nằm ở maestro.ts (engine chỉ cho đăng ký một lần).
export async function orchestrateSection($: EngineInterface): Promise<PromptComposeSection | undefined> {
  if (!(await read($, isOrchestrateOn))) return undefined

  const allowed = await allowedModels($)
  // Cổng chỉ ép khi có ít nhất một model được chọn (gate.ts).
  const gate =
    allowed.length === 0
      ? ''
      : `\nModel được phép khi gọi tool Agent: ${allowed.join(', ')}. Spawn nêu model khác sẽ bị từ chối.`

  return { id: SECTION_ID, text: ORCHESTRATE_SECTION + gate, scope: 'session' }
}
