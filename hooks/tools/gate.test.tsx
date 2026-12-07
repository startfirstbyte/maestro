import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { spyState } from './spy-state'

type Engine = Parameters<TestBody>[0]
let state: ReturnType<typeof spyState>

// Engine giả: ghi lại model của từng spawn lọt tới engine.
function fakeEngine(on: Parameters<TestBody>[1]) {
  const started: (string | undefined)[] = []
  mock.clock(on, { now: 1000 })
  state = spyState(on)
  on('agent.list', () => ({ value: [] }))
  on('ui.toast', () => ({ value: undefined }))
  on('prompt.compose', () => ({ sections: [] }))
  on('agent.spawn', (_, e) => {
    started.push(e.model)

    return { model: e.model ?? 'm', agentId: `a${started.length}` }
  })

  return started
}

const spawn = ($: Engine, over: Record<string, unknown> = {}) =>
  $.agent.spawn({
    tool_use_id: 'toolu_1',
    prompt: 'x',
    subagentType: 'general-purpose',
    description: 'Việc',
    provider: { plugin: 'engine', tier: 'core' },
    parentModel: 'claude-opus-5-5',
    background: false,
    fork: false,
    ...over,
  })

const count = () => state.get<number | undefined>('gateDelegated') ?? 0
const listed = () => state.get<unknown[] | undefined>('agents')?.length ?? 0

test('model ngoài danh sách bị từ chối, không vào danh sách agent, không đếm', async ($, on) => {
  const started = fakeEngine(on)
  for (const model of ['opus', 'claude-opus-5-5', 'fable']) {
    const result = await spawn($, { model })
    expect(result.deny).toMatch(/haiku, sonnet/)
  }
  expect(started).toEqual([])
  expect(listed()).toBe(0)
  expect(count()).toBe(0)

  expect((await spawn($, { model: 'claude-haiku-5-5-20261001' })).deny).toBeUndefined()
  expect((await spawn($, { model: 'sonnet' })).deny).toBeUndefined()
  expect(count()).toBe(2)
})

test('không nêu model: general-purpose theo cha không được phép thì đổi sang sonnet', async ($, on) => {
  const started = fakeEngine(on)
  await spawn($)
  await spawn($, { subagentType: 'claude' })
  // Loại agent khác tự định model; cha được phép thì để nguyên.
  await spawn($, { subagentType: 'Explore' })
  await spawn($, { parentModel: 'claude-sonnet-5-5' })
  expect(started).toEqual(['sonnet', 'sonnet', undefined, undefined])

  // Bỏ sonnet khỏi danh sách: đổi sang haiku.
  state.seed('gateModels', { haiku: true, sonnet: false, opus: false })
  await spawn($)
  expect(started.at(-1)).toBe('haiku')
})

test('spawn không phải của session chính qua tool Agent thì để nguyên', async ($, on) => {
  const started = fakeEngine(on)
  const others = [
    { tool_use_id: '' },
    { parentAgentId: 'p1' },
    { fork: true },
    { resume: { agentId: 'a9' } },
    { workflow: { runId: 'wf_1', agentIndex: 1 } },
    { isTeammate: true },
  ]
  for (const over of others) await spawn($, { ...over, model: 'opus' })
  expect(started).toEqual(others.map(() => 'opus'))
  expect(count()).toBe(0)
})

test('cổng tắt hoặc không chọn model nào thì không ép; chỉ đếm khi cổng bật', async ($, on) => {
  const started = fakeEngine(on)
  state.seed('isOrchestrateOn', false)
  await spawn($, { model: 'opus' })
  expect(count()).toBe(0)

  state.seed('isOrchestrateOn', true)
  state.seed('gateModels', { haiku: false, sonnet: false, opus: false })
  await spawn($, { model: 'fable' })
  await spawn($)
  expect(started).toEqual(['opus', 'fable', undefined])
  expect(count()).toBe(2)
})

test('mục system prompt Orchestrate nêu model đang được phép', async ($, on) => {
  fakeEngine(on)
  const section = async () =>
    (
      await $.prompt.compose({
        model: 'claude-opus-5-5',
        promptModel: 'claude-opus-5-5',
        surfaces: ['desktop'],
        tools: ['Agent'],
        outputStyle: null,
        traits: [],
      })
    ).sections.find(s => s.id === 'maestro:orchestrate')?.text

  expect(await section()).toMatch(/Model được phép khi gọi tool Agent: haiku, sonnet\./)
  state.seed('gateModels', { haiku: false, sonnet: false, opus: false })
  expect(await section()).not.toMatch(/Model được phép/)
})
