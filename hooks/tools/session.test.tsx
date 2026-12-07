import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import type { AgentRecord, MainSession } from '../../types'
import { spyState } from './spy-state'

type Engine = Parameters<TestBody>[0]
let state: ReturnType<typeof spyState>

function fakeEngine(on: Parameters<TestBody>[1]) {
  const fake = {
    status: 'running' as 'running' | 'failed' | 'killed',
    clock: mock.clock(on, { now: 5000 }),
    lists: 0,
  }
  let spawned = 0
  state = spyState(on)
  on('agent.spawn', () => ({ model: 'm', agentId: `a${++spawned}` }))
  on('agent.list', () => {
    fake.lists++

    // Chỉ có agent trong list sau khi đã spawn.
    return {
      value: (spawned === 0 ? [] : [
        {
          id: 'a1',
          description: 'Việc',
          type: 'Explore',
          status: 'running' as const,
          kind: 'local_agent' as const,
          taskStatus: 'running' as const,
          label: 'Việc',
          startTime: 5000,
          cwd: '/',
          hasRow: true,
          tokenCount: 0,
          tokenSamples: [],
        },
      ]).map(a => ({ ...a, status: fake.status, taskStatus: fake.status })),
    }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('turn.step', async function* (_, e) {
    return {
      turnId: e.turnId,
      index: e.index,
      answer: '',
      toolUses: [],
      stopReason: 'end_turn' as const,
      usage: null,
    }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.usage', () => ({
    value: { startedAt: 100, context: { window: 200_000 }, rateLimits: [] },
  }))

  return fake
}

const spawn = ($: Engine, id = 'toolu_1') =>
  $.agent.spawn({
    tool_use_id: id,
    prompt: 'x',
    subagentType: 'Explore',
    description: 'Việc',
    provider: { plugin: 'engine', tier: 'core' },
    parentModel: 'm',
    background: false,
    fork: false,
  })

const complete = ($: Engine, reason: 'answer' | 'aborted' | 'error', agentId?: string) =>
  $.turn.complete({
    turnId: 'u1',
    answer: 'x',
    durationMs: 4200,
    isAborted: reason === 'aborted',
    reason,
    ...(agentId === undefined ? {} : { agentId }),
  })

const agents = () => state.get<AgentRecord[]>('agents')
const main = () => state.get<MainSession>('mainSession')

test('lỗi của sub agent: theo reason của turn.complete', async ($, on) => {
  fakeEngine(on)
  await spawn($, 't1')
  await spawn($, 't2')
  await spawn($, 't3')
  await complete($, 'answer', 'a1')
  await complete($, 'error', 'a2')
  await complete($, 'aborted', 'a3')
  const list = agents()
  expect(list.map(r => r.isError === true)).toEqual([false, true, true])
  expect(list.every(r => r.endedAt !== undefined)).toBe(true)
})

for (const status of ['failed', 'killed'] as const)
  test(`lỗi của sub agent: status ${status} trong $.agent.list()`, async ($, on) => {
    const fake = fakeEngine(on)
    await spawn($)
    fake.status = status
    await fake.clock.advance(1000)
    expect((agents())[0]).toMatchObject({ isError: true, endedAt: 6000 })
  })

test('session chính: đang chạy, việc, model, effort, thời lượng; giữ nhịp khi lượt chạy', async ($, on) => {
  const fake = fakeEngine(on)
  await $.prompt.submit({ text: 'Sửa lỗi\n  đăng nhập', origin: { kind: 'composer' }, wait: false })
  await $.turn.start({ text: 'Sửa lỗi', turnId: 'u1' })
  expect(main()).toEqual({
    isRunning: true,
    task: 'Sửa lỗi đăng nhập',
    turnStartedAt: 5000,
    startedAt: 100,
    model: 'claude-opus-5-5',
  })

  const step = $.turn.step({ turnId: 'u1', index: 0, model: 'claude-sonnet-5-5', effort: 'high', messageCount: 1 })
  for await (const _ of step) void _
  expect(main()).toMatchObject({ model: 'claude-sonnet-5-5', effort: 'high' })

  // Không có agent nào nhưng nhịp 1 giây vẫn chạy khi lượt chính còn chạy.
  await fake.clock.advance(3000)
  expect(fake.lists).toBe(3)

  // Thông báo task nền không thay việc hiện tại; lượt của subagent không đụng tới.
  await $.prompt.submit({ text: '<task-notification>', origin: { kind: 'task-notification' }, wait: false })
  await complete($, 'answer', 'khac')
  expect(main()).toMatchObject({ isRunning: true, task: 'Sửa lỗi đăng nhập' })

  await complete($, 'answer')
  const done = main()
  expect(done).toMatchObject({ isRunning: false, lastDurationMs: 4200 })
  expect(done.turnStartedAt).toBeUndefined()

  await fake.clock.advance(3000)
  expect(fake.lists).toBe(4)
})
