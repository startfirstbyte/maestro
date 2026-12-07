import type { On } from 'claude-code'

import { AGENTS_COMMAND } from './agents'
import { orchestrateSection } from './orchestrate'
import { noteSession } from './session'

// Lệnh /maestro: kiểm tra Maestro đã được nạp. Session.start duy nhất của
// mod: lệnh của các công cụ khác cũng đăng ký ở đây. Công tắc nằm trong
// $.state (bộ nhớ của session, không ghi $.store) nên session mới tự bắt đầu
// ở mặc định của atom: Orchestrate, Critical thinking và Auto review PR đều bật.
// Critical thinking không thêm gì vào system prompt (xem judge.ts).
export const registerMaestro = (on: On) => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'maestro',
      description: 'Kiểm tra Maestro đã được nạp',
    })
    await $.command.register(AGENTS_COMMAND)
    await noteSession($).catch(() => undefined)

    return next(e)
  })

  // System prompt: Orchestrate bật thì thêm một mục. Chỉ luồng chính (có tool
  // Agent; subagent thường không có, nên không tự chia tiếp), bỏ qua bản nháp
  // của teammate.
  on('prompt.compose', async ($, e, next) => {
    const result = await next(e)
    if (!e.tools.includes('Agent') || e.traits.includes('teammate')) return result

    const added = await orchestrateSection($)
    if (added === undefined) return result

    return { sections: [...result.sections.filter(s => s.id !== added.id), added] }
  })

  on('command.run', { command: 'maestro' }, async $ => {
    $.ui.toast('Maestro đang chỉ huy!')

    return { text: `${$.plugin.name} đã được nạp và đang hoạt động.` }
  })
}
