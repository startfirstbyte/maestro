import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const SURFACES = ['terminal', 'desktop'] as const
type Surface = (typeof SURFACES)[number]

const pane = (surface: Surface) =>
  ({
    plugin: 'maestro',
    surface,
    component: 'Pane',
    requestId: 'maestro-agents',
    props: {
      title: 'Maestro',
      isFocused: false,
      bodyColumns: 60,
      placement: 'dock',
      scroll: { offset: 0, bodyRows: 20 },
      view: {},
    },
  }) as const

const footer = (surface: Surface) =>
  ({ plugin: 'maestro', surface, component: 'SessionMode', props: { modes: [] } }) as const

const ENGINE_SECTIONS = [
  { id: 'intro', text: 'intro', scope: 'shared' as const },
  { id: 'env', text: 'env', scope: 'session' as const },
]

const compose = (tools: string[], traits: ('teammate' | 'skills')[] = []) => ({
  model: 'claude-opus-5-5',
  promptModel: 'claude-opus-5-5',
  surfaces: ['desktop' as const],
  tools,
  outputStyle: null,
  traits,
})

// Engine giả: $.store nhớ giá trị như qua các session.
function fakeEngine(on: Parameters<TestBody>[1], stored: Map<string, unknown>) {
  on('store.get', (_, e) => ({ value: stored.get(e.key) }))
  on('store.set', (_, e) => (stored.set(e.key, e.value), { value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('agent.list', () => ({ value: [] }))
  on('prompt.compose', () => ({ sections: ENGINE_SECTIONS }))
}

for (const surface of SURFACES)
  test(`${surface}: session mới bật sẵn Orchestrate; tắt trong panel thì bỏ mục orchestrate`, async ($, on) => {
    mock.clock(on, { now: 1000 })
    const stored = new Map<string, unknown>()
    fakeEngine(on, stored)
    await $.session.start({ cwd: '/', surface, isInteractive: true })

    const view = await $.ui.mount(pane(surface))
    const foot = await $.ui.mount(footer(surface))
    // Công tắc nằm ở tab Tools; mặc định panel mở tab Agents.
    expect(await view.find({ key: 'orchestrate' })).toBeUndefined()
    await view.press({ key: 'tab-tools' })
    // Bật sẵn: có chấm ở footer và mục orchestrate trong system prompt.
    expect((await view.find({ key: 'orchestrate' }))?.text).toBe('● Bật')
    expect(await foot.find({ type: 'Text', text: /●/ })).toBeDefined()

    const sections = (await $.prompt.compose(compose(['Agent', 'Skill']))).sections
    // Critical thinking cũng bật sẵn nên có mục của nó, đứng sau mục orchestrate.
    expect(sections.map(s => s.id)).toEqual([
      'intro',
      'env',
      'maestro:orchestrate',
      'maestro:critical-thinking',
    ])
    expect(sections[2]?.scope).toBe('session')
    // Tên có tiền tố plugin: `orchestrate` trần trùng skill cấp user.
    expect(sections[2]?.text).toMatch(/skill `maestro:orchestrate`/)

    // Luồng không có tool Agent (subagent) hoặc teammate: không thêm.
    expect((await $.prompt.compose(compose(['Read', 'Bash']))).sections).toEqual(ENGINE_SECTIONS)
    expect((await $.prompt.compose(compose(['Agent'], ['teammate']))).sections).toEqual(ENGINE_SECTIONS)

    // Tắt: không còn mục orchestrate (mục critical-thinking là công tắc khác).
    await view.press({ key: 'orchestrate' })
    expect((await view.find({ key: 'orchestrate' }))?.text).toBe('○ Tắt')
    expect(await foot.find({ type: 'Text', text: /●/ })).toBeUndefined()
    expect((await $.prompt.compose(compose(['Agent']))).sections.map(s => s.id)).toEqual([
      'intro',
      'env',
      'maestro:critical-thinking',
    ])

    // Bấm lần nữa: bật lại.
    await view.press({ key: 'orchestrate' })
    expect((await view.find({ key: 'orchestrate' }))?.text).toBe('● Bật')
    await view.unmount()
    await foot.unmount()
  })

// Công tắc nằm trong $.state (bộ nhớ của session): tắt rồi không để lại gì trong
// $.store, nên session/tiến trình mới luôn bắt đầu ở mặc định (bật).
test('tắt Orchestrate không ghi vào $.store', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const stored = new Map<string, unknown>()
  fakeEngine(on, stored)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const view = await $.ui.mount(pane('desktop'))
  await view.press({ key: 'tab-tools' })
  await view.press({ key: 'orchestrate' })
  expect((await view.find({ key: 'orchestrate' }))?.text).toBe('○ Tắt')
  expect(stored.size).toBe(0)
  await view.unmount()
})
