import { atom, read, update } from 'claude-code'
import type { EngineInterface, On, PromptSubmitInput } from 'claude-code'

import type { MainSession } from '../../types'

// Trạng thái của session chính cho panel: đang chạy lượt nào, việc gì, model và
// effort gì. turn.start và turn.complete đăng ký ở agents.tsx (engine chỉ cho
// đăng ký một lần mỗi sự kiện) và gọi các hàm ở đây.

const mainSession = atom({ plugin: 'maestro', key: 'mainSession' } as const, { isRunning: false }, {
  shape: 'main-1',
})

const MAX_TASK = 200
// Nguồn prompt là lời của người dùng; thông báo task, lịch, plugin... thì bỏ.
const USER_ORIGINS = ['composer', 'bridge', 'sdk', 'unclassified']

export async function isMainRunning($: EngineInterface) {
  return (await read($, mainSession)).isRunning
}

// Model và mốc bắt đầu session. Không đọc được thì giữ giá trị cũ.
export async function noteSession($: EngineInterface) {
  const model = await $.session.model().catch(() => undefined)
  const usage = await $.session.usage().catch(() => undefined)
  await update($, mainSession, s => ({
    ...s,
    ...(model === undefined ? {} : { model }),
    ...(usage === undefined ? {} : { startedAt: usage.startedAt }),
  }))
}

export async function noteTurnStart($: EngineInterface) {
  const now = await $.clock.now()
  await update($, mainSession, s => ({ ...s, isRunning: true, turnStartedAt: now }))
  // Đọc lại mỗi lượt: /model đổi model, /clear đặt lại mốc session.
  await noteSession($)
}

export async function noteTurnEnd($: EngineInterface, durationMs: number) {
  await update($, mainSession, ({ turnStartedAt: _ended, ...s }) => ({
    ...s,
    isRunning: false,
    lastDurationMs: durationMs,
  }))
}

const isUserPrompt = (e: PromptSubmitInput) => !e.isMeta && USER_ORIGINS.includes(e.origin.kind)

export const registerSession = (on: On) => {
  on('prompt.submit', async ($, e, next) => {
    const result = await next(e)
    const task = e.text.replace(/\s+/g, ' ').trim().slice(0, MAX_TASK)
    if (!('drop' in result) && isUserPrompt(e) && task !== '')
      await update($, mainSession, s => ({ ...s, task }))

    return result
  }).catch(($, e, next) => next(e))

  // Model và effort thật của từng request của luồng chính.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined) {
      try {
        const effort = e.effort === undefined ? undefined : String(e.effort)
        const known = await read($, mainSession)
        if (known.model !== e.model || known.effort !== effort)
          await update($, mainSession, ({ effort: _old, ...s }): MainSession => ({
            ...s,
            model: e.model,
            ...(effort === undefined ? {} : { effort }),
          }))
      } catch {
        // Ghi trạng thái hỏng không được làm hỏng request.
      }
    }

    return yield* next(e)
  })
}
