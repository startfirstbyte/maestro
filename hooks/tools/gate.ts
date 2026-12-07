import { atom, read, update } from 'claude-code'
import type { AgentSpawnInput, EngineInterface } from 'claude-code'

import type { ModelFamily } from '../../types'

// Cổng Orchestrate: khi công tắc Orchestrate bật, subagent do session chính giao
// qua tool Agent chỉ được chạy model nằm trong danh sách cho phép. Handler
// agent.spawn chung nằm ở agents.tsx (engine chỉ cho đăng ký một lần).

// Trùng khóa và mặc định với orchestrate.ts (atom phải khai báo trong file đọc nó).
const isOrchestrateOn = atom({ plugin: 'maestro', key: 'isOrchestrateOn' } as const, true)
// Model được giao việc; nằm trong $.state nên session mới về mặc định.
const gateModels = atom({ plugin: 'maestro', key: 'gateModels' } as const, {
  haiku: true,
  sonnet: true,
  opus: false,
})
// Số subagent đã giao (đã chạy thật) trong lúc cổng bật.
const gateDelegated = atom({ plugin: 'maestro', key: 'gateDelegated' } as const, 0)

const FAMILIES: ModelFamily[] = ['haiku', 'sonnet', 'opus']
// Thứ tự chọn model thay thế khi spawn không nêu model.
const FALLBACK: ModelFamily[] = ['sonnet', 'haiku', 'opus']
// Loại agent không tự định model: không nêu model thì chạy theo model cha.
const INHERITING = ['general-purpose', 'claude']

// Spawn do chính session chính gọi bằng tool Agent: không phải fork, resume,
// workflow, teammate hay spawn của một subagent.
export const isMainDelegation = (e: AgentSpawnInput) =>
  Boolean(e.tool_use_id) &&
  e.parentAgentId === undefined &&
  !e.fork &&
  e.resume === undefined &&
  e.workflow === undefined &&
  !e.isTeammate

// "haiku", "claude-sonnet-5-5"... → họ model; họ lạ (vd fable) → undefined.
export const familyOf = (model: string): ModelFamily | undefined =>
  FAMILIES.find(f => model.toLowerCase().includes(f))

export async function allowedModels($: EngineInterface): Promise<ModelFamily[]> {
  const models = await read($, gateModels)

  return FAMILIES.filter(f => models[f])
}

// Quyết định cho một lần spawn: `deny` để từ chối, `model` để đổi model;
// `isCounted` là spawn này tính vào bộ đếm nếu nó chạy.
export async function gateSpawn(
  $: EngineInterface,
  e: AgentSpawnInput,
): Promise<{ deny?: string; model?: ModelFamily; isCounted: boolean }> {
  if (!isMainDelegation(e) || !(await read($, isOrchestrateOn))) return { isCounted: false }

  const allowed = await allowedModels($)
  // Không chọn model nào: không ép gì.
  if (allowed.length === 0) return { isCounted: true }
  const isAllowed = (model: string) => {
    const family = familyOf(model)

    return family !== undefined && allowed.includes(family)
  }

  if (e.model !== undefined) {
    if (isAllowed(e.model)) return { isCounted: true }

    return {
      isCounted: false,
      deny:
        `Maestro (Orchestrate): model "${e.model}" không được phép giao việc. ` +
        `Gọi lại tool Agent với model: ${allowed.join(', ')}.`,
    }
  }
  if (!INHERITING.includes(e.subagentType) || isAllowed(e.parentModel)) return { isCounted: true }

  return { isCounted: true, model: FALLBACK.find(f => allowed.includes(f)) }
}

export async function countDelegation($: EngineInterface) {
  await update($, gateDelegated, n => n + 1)
}

export async function toggleGateModel($: EngineInterface, family: ModelFamily) {
  await update($, gateModels, models => ({ ...models, [family]: !models[family] }))
}
