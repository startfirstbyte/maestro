import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { spyState } from './spy-state'

type Engine = Parameters<TestBody>[0]

const SURFACES = ['terminal', 'desktop'] as const
type Surface = (typeof SURFACES)[number]

// Dòng của một lời gọi tool Agent trong transcript.
const row = (surface: Surface, id = 'toolu_1', isExpanded = false) =>
  ({
    plugin: 'maestro',
    surface,
    component: 'ToolUse',
    requestId: id,
    props: {
      tool_use_id: id,
      tool: 'Agent',
      input: { description: 'Chạy test' },
      isRunning: true,
      isErrored: false,
      isInterrupted: false,
      isExpanded,
    },
  }) as const

const claims = (...oks: boolean[]) =>
  JSON.stringify({ claims: oks.map((ok, i) => ({ ok, text: `khẳng định ${i + 1}` })) })

// Engine giả: trọng tài trả `judge.text` sau khi `judge.gate` mở.
function fakeEngine(on: Parameters<TestBody>[1]) {
  mock.clock(on, { now: 1000 })
  const judge = {
    text: claims(true, true) as string | null,
    gate: Promise.resolve(),
    asked: () => undefined as void,
    state: spyState(on),
  }
  const usage = {
    input_tokens: 0,
    output_tokens: 0,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  }
  const transcript = JSON.stringify({ type: 'user', message: { role: 'user', content: 'Chạy test' } })
  on('agent.spawn', () => ({ model: 'm', agentId: 'a1' }))
  on('agent.list', () => ({ value: [] }))
  on('classic.SubagentStop', () => ({}))
  on('fs.stat', () => ({
    value: { kind: 'file', size: transcript.length, mtimeMs: 0, isLink: false },
  }))
  on('fs.read', () => ({ value: transcript }))
  on('model.complete', async () => {
    judge.asked()
    await judge.gate

    return {
      value:
        judge.text === null
          ? { isAnswered: false, reason: 'aborted', usage }
          : { isAnswered: true, text: judge.text, usage },
    }
  })

  return judge
}

const delegate = ($: Engine) =>
  $.agent.spawn({
    tool_use_id: 'toolu_1',
    prompt: 'chạy npm test',
    subagentType: 'general-purpose',
    description: 'Chạy test',
    provider: { plugin: 'engine', tier: 'core' },
    parentModel: 'claude-sonnet-5-5',
    background: false,
    fork: false,
  })

const stop = ($: Engine) =>
  $.classic.SubagentStop({
    stop_hook_active: false,
    agent_id: 'a1',
    agent_transcript_path: '/t/agent-a1.jsonl',
    agent_type: 'general-purpose',
    last_assistant_message: 'Đã chạy test.',
  })

for (const surface of SURFACES)
  test(`${surface}: Judging… rồi Pass, giữ dòng của engine, bấm để xem khẳng định`, async ($, on) => {
    const judge = fakeEngine(on)
    await delegate($)
    const view = await $.ui.mount(row(surface))
    const other = await $.ui.mount(row(surface, 'toolu_khac'))
    const has = async (text: string | RegExp) =>
      (await view.find({ type: 'Text', text })) !== undefined
    // Chưa có phán quyết: không thêm gì.
    expect(await has(/Critical thinking/)).toBe(false)

    let release = () => undefined as void
    judge.gate = new Promise<void>(resolve => (release = resolve))
    const asked = new Promise<void>(resolve => (judge.asked = resolve))
    const stopped = stop($)
    await asked
    expect(await has('Judging…')).toBe(true)
    expect(await has(/Critical thinking · Sonnet/)).toBe(true)
    expect(await view.find({ key: 'verdict' })).toBeUndefined()

    release()
    await stopped
    expect((await view.find({ key: 'verdict' }))?.text).toBe('✓ Pass · 2/2 claims')
    expect(await view.keepsBeneath()).toBe(true)
    expect(await has('khẳng định 1')).toBe(false)
    await view.press({ key: 'verdict' })
    expect(await has('khẳng định 1')).toBe(true)
    expect(await has(/Returned|Logged/)).toBe(false)
    await view.press({ key: 'verdict' })
    expect(await has('khẳng định 1')).toBe(false)

    // Lời gọi khác không dính phán quyết này.
    expect(await other.find({ type: 'Text', text: /Critical thinking/ })).toBeUndefined()
    await view.unmount()
    await other.unmount()
  })

for (const surface of SURFACES)
  test(`${surface}: Fail: ghi lại (shadow) hoặc trả về (enforce)`, async ($, on) => {
    const judge = fakeEngine(on)
    judge.text = claims(true, false, false)
    await delegate($)
    const view = await $.ui.mount(row(surface))
    const has = async (text: string | RegExp) =>
      (await view.find({ type: 'Text', text })) !== undefined

    await stop($)
    expect((await view.find({ key: 'verdict' }))?.text).toBe('✕ Fail · 2/3 claims unsupported')
    await view.press({ key: 'verdict' })
    expect(await view.findAll({ type: 'Text', text: /^✕$/ })).toHaveLength(2)
    expect(await view.findAll({ type: 'Text', text: /^✓$/ })).toHaveLength(1)
    expect(await has('Logged · report passed through')).toBe(true)

    judge.state.seed('judgeMode', 'enforce')
    judge.state.seed('judgeModel', 'opus')
    await stop($)
    expect(await has('↩ Returned to sub agent · retry 1/2')).toBe(true)
    expect(await has(/Critical thinking · Opus/)).toBe(true)
    await view.unmount()
  })

test('trọng tài hỏng: Not judged, không bấm được', async ($, on) => {
  const judge = fakeEngine(on)
  judge.text = null
  await delegate($)
  await stop($)
  const view = await $.ui.mount(row('desktop', 'toolu_1', true))
  expect(await view.find({ type: 'Text', text: 'Not judged' })).toBeDefined()
  expect(await view.find({ key: 'verdict' })).toBeUndefined()
  await view.unmount()
})

test('xem đầy đủ (ctrl+o): danh sách khẳng định mở sẵn', async ($, on) => {
  fakeEngine(on)
  await delegate($)
  await stop($)
  const view = await $.ui.mount(row('terminal', 'toolu_1', true))
  expect(await view.find({ type: 'Text', text: 'khẳng định 1' })).toBeDefined()
  await view.unmount()
})
