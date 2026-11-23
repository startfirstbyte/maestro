import { expect, mock, test } from 'claude-code/testing'

const SURFACES = ['terminal', 'desktop'] as const
type Surface = (typeof SURFACES)[number]

// Khu nhãn chế độ ở mép phải dòng footer dưới ô nhập.
const footer = (surface: Surface, modes: string[] = []) =>
  ({
    plugin: 'maestro',
    surface,
    component: 'SessionMode',
    props: { modes },
  }) as const

const pane = (surface: Surface, placement: 'dock' | 'widget' = 'dock') =>
  ({
    plugin: 'maestro',
    surface,
  component: 'Pane',
  requestId: 'maestro-agents',
    props: {
    title: 'Maestro',
    isFocused: false,
    bodyColumns: 60,
    placement,
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
  }) as const

for (const surface of SURFACES) test(`${surface}: nút ở góc dưới phải mở/đóng panel Agents`, async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  let agentStatus: 'running' | 'completed' = 'running'
  // Engine giả: ghi lại pane nào đang mở.
  const panes = new Set<string>()
  on('ui.open', (_, e) => {
    panes.add(e.id)

    return { value: { isPlaced: true } }
  })
  on('ui.close', (_, e) => {
    panes.delete(e.id)

    return { value: undefined }
  })
  on('agent.spawn', () => ({ model: 'm', agentId: 'a1' }))
  on('agent.list', () => ({
    value: [
      {
        id: 'a1',
        description: 'Tìm file cấu hình',
        type: 'Explore',
        status: agentStatus,
        kind: 'local_agent',
        taskStatus: agentStatus,
        label: 'Explore',
        startTime: 1000,
        cwd: '/',
        hasRow: true,
        tokenCount: 0,
        tokenSamples: [],
      },
    ],
  }))

  await $.agent.spawn({
    tool_use_id: 'toolu_1',
    prompt: 'tìm',
    subagentType: 'Explore',
    description: 'Tìm file cấu hình',
    provider: { plugin: 'test', tier: 'user' },
    parentModel: 'm',
    background: false,
    fork: false,
  })

  const foot = await $.ui.mount(footer(surface))
  const toggle = async () => (await foot.find({ key: 'toggle' }))?.text
  expect(await toggle()).toBe('Maestro')

  // Bấm nút ở footer: panel mở, nút đổi sang "ẩn".
  await foot.press({ key: 'toggle' })
  expect(panes.has('maestro-agents')).toBe(true)
  expect(await toggle()).toBe('Maestro')

  const full = await $.ui.mount(pane(surface))
  await clock.advance(65_000)
  // label chỉ nhắc lại loại agent: detail là tên tác vụ.
  expect(await full.find({ type: 'Text', text: /Tìm file cấu hình/ })).toBeDefined()
  expect((await full.find({ type: 'Text', text: /1m 0\ds/ }))?.text).toMatch(/1m 0\ds/)

  agentStatus = 'completed'
  await clock.advance(1000)
  const done = await full.find({ type: 'Text', text: /xong 1m/ })
  expect(done?.text).toMatch(/xong 1m 0\ds/)
  expect(await toggle()).toBe('Maestro')

  // Bấm lần nữa thì đóng panel.
  await foot.press({ key: 'toggle' })
  expect(panes.has('maestro-agents')).toBe(false)
  expect(await toggle()).toBe('Maestro')
  await full.unmount()
  await foot.unmount()
})

test('footer giữ nhãn chế độ của engine; nút hiện mờ cả khi chưa có agent', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('agent.spawn', () => ({ model: 'm', agentId: 'a1' }))
  on('agent.list', () => ({ value: [] }))
  const empty = await $.ui.mount(footer('terminal', ['focus']))
  expect((await empty.find({ key: 'toggle' }))?.text).toBe('Maestro')
  await empty.unmount()

  await $.agent.spawn({
    tool_use_id: 'toolu_1',
    prompt: 'tìm',
    subagentType: 'Explore',
    description: 'Tìm',
    provider: { plugin: 'test', tier: 'user' },
    parentModel: 'm',
    background: false,
    fork: false,
  })
  const foot = await $.ui.mount(footer('terminal', ['focus']))
  // Nhãn của engine (next(e)) đứng trước, ngăn bằng dấu ·.
  expect(await foot.find({ type: 'Text', text: / · / })).toBeDefined()
  expect(await foot.find({ key: 'toggle' })).toBeDefined()
  await foot.unmount()
})

test('desktop: panel thu thành widget ở góc thì hiện một dòng tóm tắt', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('agent.spawn', () => ({ model: 'm', agentId: 'a1' }))
  on('agent.list', () => ({ value: [] }))
  await $.agent.spawn({
    tool_use_id: 'toolu_1',
    prompt: 'tìm',
    subagentType: 'Explore',
    description: 'Tìm',
    provider: { plugin: 'test', tier: 'user' },
    parentModel: 'm',
    background: false,
    fork: false,
  })
  const widget = await $.ui.mount(pane('desktop', 'widget'))
  expect((await widget.find({ type: 'Text', text: /xong/ }))?.text).toMatch(/1 đang chạy · 0 xong/)
  await widget.unmount()
})

test('panel: agent đang chạy xếp trước agent đã xong', async ($, on) => {
  mock.clock(on, { now: 1000 })
  let calls = 0
  on('agent.spawn', () => (calls++ === 0 ? { model: 'm' } : { model: 'm', agentId: 'a2' }))
  on('agent.list', () => ({ value: [] }))
  const spawn = (id: string, description: string) =>
    $.agent.spawn({
      tool_use_id: id,
      prompt: 'x',
      subagentType: 'Explore',
      description,
      provider: { plugin: 'test', tier: 'user' },
      parentModel: 'm',
      background: false,
      fork: false,
    })
  await spawn('t1', 'Việc cũ') // không có agentId: ghi xong ngay
  await spawn('t2', 'Việc mới')
  const view = await $.ui.mount(pane('terminal'))
  const texts = (await view.findAll({ type: 'Text', text: /Việc/ })).map(n => n.text)
  expect(texts).toEqual(['Việc mới', 'Việc cũ'])
  await view.unmount()
})

const SPAWN = {
  tool_use_id: 'toolu_x',
  prompt: 'x',
  subagentType: 'Explore',
  description: 'Việc hỏng',
  provider: { plugin: 'test', tier: 'user' },
  parentModel: 'm',
  background: false,
  fork: false,
} as const

test('agent.spawn lỗi: bản ghi không kẹt ở "đang chạy"', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('agent.spawn', () => {
    throw new Error('boom')
  })
  on('agent.list', () => ({ value: [] }))
  await $.agent.spawn(SPAWN).catch(() => undefined)

  const widget = await $.ui.mount(pane('desktop', 'widget'))
  expect((await widget.find({ type: 'Text', text: /xong/ }))?.text).toMatch(/0 đang chạy · 1 xong/)
  await widget.unmount()
})

test('spawn treo không có agentId: quá hạn thì tính là xong, timer dừng', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  on('agent.spawn', () => new Promise(() => undefined))
  on('agent.list', () => ({ value: [] }))
  void $.agent.spawn(SPAWN)
  await clock.advance(1000)

  const widget = await $.ui.mount(pane('desktop', 'widget'))
  expect((await widget.find({ type: 'Text', text: /xong/ }))?.text).toMatch(/1 đang chạy · 0 xong/)
  await clock.advance(121_000)
  expect((await widget.find({ type: 'Text', text: /xong/ }))?.text).toMatch(/0 đang chạy · 1 xong/)
  await widget.unmount()
})

for (const surface of SURFACES) test(`${surface}: panel có 2 tab Tools và Agents`, async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('agent.spawn', () => ({ model: 'm' }))
  on('agent.list', () => ({ value: [] }))
  await $.agent.spawn({
    tool_use_id: 't1',
    prompt: 'x',
    subagentType: 'Explore',
    description: 'Việc A',
    provider: { plugin: 'test', tier: 'user' },
    parentModel: 'm',
    background: false,
    fork: false,
  })
  const view = await $.ui.mount(pane(surface))
  expect(await view.find({ key: 'tab-tools' })).toBeDefined()
  expect(await view.find({ key: 'tab-agents' })).toBeDefined()

  // Mặc định tab Agents: có danh sách, không có công tắc.
  expect(await view.find({ type: 'Text', text: /Việc A/ })).toBeDefined()
  expect(await view.find({ key: 'orchestrate' })).toBeUndefined()

  // Tab Tools: chỉ công tắc Orchestrate.
  await view.press({ key: 'tab-tools' })
  expect((await view.find({ key: 'orchestrate' }))?.text).toBe('● Bật')
  expect(await view.find({ type: 'Text', text: /Việc A/ })).toBeUndefined()

  await view.press({ key: 'tab-agents' })
  expect(await view.find({ type: 'Text', text: /Việc A/ })).toBeDefined()
  await view.unmount()
})

for (const surface of SURFACES) test(`${surface}: panel hiện model và effort agent đang dùng`, async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  let lastRequest: { at: number; model: string; effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max' } | undefined
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'a1' }))
  on('agent.list', () => ({
    value: [
      {
        id: 'a1',
        description: 'Rà code',
        type: 'Explore',
        status: 'running',
        kind: 'local_agent',
        taskStatus: 'running',
        label: 'Explore',
        startTime: 1000,
        cwd: '/',
        hasRow: true,
        tokenCount: 0,
        tokenSamples: [],
        model: 'claude-sonnet-5-5',
        ...(lastRequest ? { lastRequest } : {}),
      },
    ],
  }))
  await $.agent.spawn({
    tool_use_id: 'toolu_1',
    prompt: 'rà',
    subagentType: 'Explore',
    description: 'Rà code',
    provider: { plugin: 'test', tier: 'user' },
    parentModel: 'claude-opus-5-5',
    background: false,
    fork: false,
  })
  const view = await $.ui.mount(pane(surface))
  // Chưa có request: model lúc spawn, effort theo session.
  expect((await view.find({ type: 'Text', text: /sonnet/ }))?.text).toBe('sonnet-5-5')
  expect(await view.find({ type: 'Text', text: 'theo phiên' })).toBeDefined()

  // Request đầu tiên đã gửi: model đã trả lời và effort đã gửi.
  lastRequest = { at: 1500, model: 'claude-haiku-5-5-20261001', effort: 'high' }
  await clock.advance(1000)
  expect((await view.find({ type: 'Text', text: /haiku/ }))?.text).toBe('haiku-5-5')
  expect(await view.find({ type: 'Text', text: 'high' })).toBeDefined()
  await view.unmount()
})

for (const surface of SURFACES) test(`${surface}: dòng agent là <model> <effort> <detail> <thời gian>`, async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  let status: 'running' | 'completed' = 'running'
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'a1' }))
  on('agent.list', () => ({
    value: [
      {
        id: 'a1',
        description: 'Rà code',
        type: 'Explore',
        status,
        kind: 'local_agent',
        taskStatus: status,
        label: 'Đang đọc\nlib/auth.ts',
        startTime: 1000,
        cwd: '/',
        hasRow: true,
        tokenCount: 0,
        tokenSamples: [],
        model: 'claude-sonnet-5-5',
        effort: 'high',
      },
    ],
  }))
  await $.agent.spawn({
    tool_use_id: 'toolu_1',
    prompt: 'rà',
    subagentType: 'Explore',
    description: 'Rà code',
    provider: { plugin: 'test', tier: 'user' },
    parentModel: 'claude-opus-5-5',
    background: false,
    fork: false,
  })
  const view = await $.ui.mount(pane(surface))
  await clock.advance(65_000)
  const texts = (await view.findAll({ type: 'Text' })).map(n => n.text)
  const row = ['sonnet-5-5', 'high', 'Đang đọc lib/auth.ts']
  const at = texts.indexOf('sonnet-5-5')
  expect(texts.slice(at, at + 3)).toEqual(row)
  expect(texts[at + 3]).toMatch(/^1m 0\ds$/)
  // Không còn loại agent và badge số trên tab.
  expect(await view.find({ type: 'Text', text: 'Explore' })).toBeUndefined()

  // Xong: detail quay về tên tác vụ.
  status = 'completed'
  await clock.advance(1000)
  expect(await view.find({ type: 'Text', text: 'Rà code' })).toBeDefined()
  expect(await view.find({ type: 'Text', text: /Đang đọc/ })).toBeUndefined()
  await view.unmount()
})
