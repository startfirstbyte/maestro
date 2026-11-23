import type { On } from 'claude-code'

import { AGENTS_COMMAND } from './agents'
import { criticalSection } from './critical'
import { orchestrateSection } from './orchestrate'

// Lệnh /maestro: kiểm tra Maestro đã được nạp. Session.start duy nhất của
// mod: lệnh của các công cụ khác cũng đăng ký ở đây. Công tắc nằm trong
// $.state (bộ nhớ của session, không ghi $.store) nên session mới tự bắt đầu
// ở mặc định của atom: Orchestrate, Critical thinking và Auto review PR đều bật.
export const registerMaestro = (on: On) => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'maestro',
      description: 'Kiểm tra Maestro đã được nạp',
    })
    await $.command.register(AGENTS_COMMAND)

    return next(e)
  })

  // System prompt: mỗi công tắc bật thêm một mục. Chỉ luồng chính (có tool
  // Agent; subagent thường không có, nên không tự chia tiếp), bỏ qua bản nháp
  // của teammate.
  on('prompt.compose', async ($, e, next) => {
    const result = await next(e)
    if (!e.tools.includes('Agent') || e.traits.includes('teammate')) return result

    const added = [await orchestrateSection($), await criticalSection($)].filter(
      s => s !== undefined,
    )
    if (added.length === 0) return result
    const ids = new Set(added.map(s => s.id))

    return { sections: [...result.sections.filter(s => !ids.has(s.id)), ...added] }
  })

  on('command.run', { command: 'maestro' }, async $ => {
    $.ui.toast('Maestro đang chỉ huy!')

    return { text: `${$.plugin.name} đã được nạp và đang hoạt động.` }
  })
}
