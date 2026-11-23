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

// Orchestrate bật sẵn nên luôn có mục của nó; chỉ xem mục critical-thinking.
const criticalIds = async (
  $: Parameters<TestBody>[0],
  tools: string[],
  traits: ('teammate' | 'skills')[] = [],
) =>
  (await $.prompt.compose(compose(tools, traits))).sections
    .map(s => s.id)
    .filter(id => id === 'maestro:critical-thinking')

for (const surface of SURFACES)
  test(`${surface}: Critical thinking tắt sẵn; bật trong panel thì thêm mục phản biện`, async ($, on) => {
    mock.clock(on, { now: 1000 })
    const stored = new Map<string, unknown>()
    fakeEngine(on, stored)
    await $.session.start({ cwd: '/', surface, isInteractive: true })

    const view = await $.ui.mount(pane(surface))
    await view.press({ key: 'tab-tools' })
    // Mặc định tắt: system prompt không có mục critical-thinking.
    expect((await view.find({ key: 'critical' }))?.text).toBe('○ Tắt')
    expect(await criticalIds($, ['Agent', 'Skill'])).toEqual([])

    // Bật: có mục critical-thinking, scope session, nhắc phản biện khi planning.
    await view.press({ key: 'critical' })
    expect((await view.find({ key: 'critical' }))?.text).toBe('● Bật')
    const sections = (await $.prompt.compose(compose(['Agent', 'Skill']))).sections
    const critical = sections.find(s => s.id === 'maestro:critical-thinking')
    expect(critical?.scope).toBe('session')
    expect(critical?.text).toMatch(/lập kế hoạch/)
    expect(critical?.text).toMatch(/Pre-mortem/)

    // Luồng không có tool Agent (subagent) hoặc teammate: không thêm.
    expect(await criticalIds($, ['Read', 'Bash'])).toEqual([])
    expect(await criticalIds($, ['Agent'], ['teammate'])).toEqual([])

    // Bấm lần nữa: tắt, system prompt không còn mục critical-thinking.
    await view.press({ key: 'critical' })
    expect((await view.find({ key: 'critical' }))?.text).toBe('○ Tắt')
    expect(await criticalIds($, ['Agent'])).toEqual([])
    await view.unmount()
  })

// Công tắc nằm trong $.state (bộ nhớ của session): bật rồi không để lại gì trong
// $.store, nên session/tiến trình mới luôn bắt đầu ở mặc định (tắt).
test('bật Critical thinking không ghi vào $.store', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const stored = new Map<string, unknown>()
  fakeEngine(on, stored)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const view = await $.ui.mount(pane('desktop'))
  await view.press({ key: 'tab-tools' })
  await view.press({ key: 'critical' })
  expect((await view.find({ key: 'critical' }))?.text).toBe('● Bật')
  expect(stored.size).toBe(0)
  await view.unmount()
})
