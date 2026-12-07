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

// Một mục của $.agent.list().
const info = (over: Record<string, unknown> = {}) => ({
  id: 'a1',
  description: 'Việc',
  type: 'Explore',
  status: 'running' as 'running' | 'completed' | 'failed',
  kind: 'local_agent' as const,
  taskStatus: 'running' as 'running' | 'completed' | 'failed',
  label: 'Explore',
  startTime: 1000,
  cwd: '/',
  hasRow: true,
  tokenCount: 0,
  tokenSamples: [],
  ...over,
})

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
  expect(await full.find({ type: 'Text', text: /^1:0\d$/ })).toBeDefined()
  expect(await full.find({ type: 'Text', text: '1 running' })).toBeDefined()

  agentStatus = 'completed'
  await clock.advance(1000)
  // Xong: thời lượng đứng lại, không còn agent nào đang chạy.
  expect(await full.find({ type: 'Text', text: '0 running' })).toBeDefined()
  await clock.advance(60_000)
  expect(await full.find({ type: 'Text', text: /^1:0\d$/ })).toBeDefined()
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
  // Tiêu đề dòng (bỏ tooltip).
  const texts = (await view.findAll({ type: 'Text', text: /^Việc/ })).map(n => n.text)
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

for (const surface of SURFACES) test(`${surface}: header, nút refresh, tab Agents đứng trước và mặc định`, async ($, on) => {
  mock.clock(on, { now: 1000 })
  let status: 'running' | 'completed' = 'running'
  on('agent.spawn', () => ({ model: 'm', agentId: 'a1' }))
  on('agent.list', () => ({ value: [info({ status, taskStatus: status })] }))
  await $.agent.spawn({ ...SPAWN, description: 'Việc A' })
  const view = await $.ui.mount(pane(surface))
  expect(await view.find({ type: 'Text', text: 'Maestro' })).toBeDefined()
  const keys = (await view.findAll({ type: 'Button' })).map(n => n.key)
  expect(keys.indexOf('tab-agents')).toBeLessThan(keys.indexOf('tab-tools'))

  // Mặc định tab Agents: có danh sách, không có công tắc.
  expect(await view.find({ type: 'Text', text: 'Việc A' })).toBeDefined()
  expect(await view.find({ key: 'orchestrate' })).toBeUndefined()

  // Refresh đối chiếu lại ngay, không cần chờ nhịp timer.
  status = 'completed'
  expect(await view.find({ type: 'Text', text: '1 running' })).toBeDefined()
  await view.press({ key: 'refresh' })
  expect(await view.find({ type: 'Text', text: '0 running' })).toBeDefined()

  await view.press({ key: 'tab-tools' })
  expect((await view.find({ key: 'orchestrate' }))?.text).toBe('● On')
  expect(await view.find({ type: 'Text', text: 'Việc A' })).toBeUndefined()
  await view.press({ key: 'tab-agents' })
  expect(await view.find({ type: 'Text', text: 'Việc A' })).toBeDefined()
  await view.unmount()
})

for (const surface of SURFACES) test(`${surface}: khối Main session: trạng thái, đồng hồ lượt, việc, chi tiết`, async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  on('agent.list', () => ({ value: [] }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.usage', () => ({
    value: { startedAt: 1000, context: { window: 200_000 }, rateLimits: [] },
  }))

  const view = await $.ui.mount(pane(surface))
  const has = async (text: string | RegExp) =>
    (await view.find({ type: 'Text', text })) !== undefined
  expect(await has('Main session')).toBe(true)
  expect(await has(/● Idle/)).toBe(true)
  expect(await has('0:00')).toBe(true)
  expect(await has('Chưa có agent nào.')).toBe(true)

  await $.prompt.submit({ text: 'Vẽ lại panel', origin: { kind: 'composer' }, wait: false })
  await $.turn.start({ text: 'Vẽ lại panel', turnId: 'u1' })
  await clock.advance(65_000)
  expect(await has(/● Running/)).toBe(true)
  expect(await has('1:05')).toBe(true)
  expect(await has('Vẽ lại panel')).toBe(true)
  // Tooltip có sẵn trong cây (hiện khi rê chuột); bấm ⓘ thì thành một dòng.
  expect((await view.find({ type: 'Text', text: /up 0:01:05/ }))?.text).toBe(
    ' opus-5-5 · up 0:01:05 ',
  )
  await view.press({ key: 'main-info' })
  expect((await view.find({ type: 'Text', text: /up 0:01:05/ }))?.text).toBe(
    'opus-5-5 · up 0:01:05',
  )

  await $.turn.complete({ turnId: 'u1', answer: 'x', durationMs: 4200, isAborted: false, reason: 'answer' })
  expect(await has(/● Idle/)).toBe(true)
  expect(await has('0:04')).toBe(true)
  await view.unmount()
})

for (const surface of SURFACES) test(`${surface}: dòng agent có chấm trạng thái, tiêu đề, m:ss; bấm để xem type · model · effort`, async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  let status: 'running' | 'completed' | 'failed' = 'running'
  let lastRequest: { at: number; model: string; effort?: 'high' } | undefined
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'a1' }))
  on('agent.list', () => ({
    value: [
      info({
        status,
        taskStatus: status,
        label: 'Đang đọc\nlib/auth.ts',
        model: 'claude-sonnet-5-5',
        ...(lastRequest ? { lastRequest } : {}),
      }),
    ],
  }))
  await $.agent.spawn({ ...SPAWN, description: 'Rà code' })
  const view = await $.ui.mount(pane(surface))
  const detail = async () => (await view.find({ type: 'Text', text: /Explore ·/ }))?.text
  const dots = async () =>
    (await view.findAll({ type: 'Text', text: /^●$/ })).map(n => n.props.color)
  await clock.advance(65_000)
  expect((await view.find({ key: `row-toolu_x@1000` }))?.text).toBe('Rà code')
  expect(await view.find({ type: 'Text', text: '1:05' })).toBeDefined()
  expect(await dots()).toContain('warning')
  // Chưa có request: model lúc spawn, effort theo session. Tooltip khi rê chuột.
  expect(await detail()).toBe(' Explore · sonnet-5-5 · session effort ')

  // Bấm dòng: chi tiết và việc đang làm hiện ngay dưới.
  lastRequest = { at: 1500, model: 'claude-haiku-5-5-20261001', effort: 'high' }
  await clock.advance(1000)
  await view.press({ key: `row-toolu_x@1000` })
  expect(await detail()).toBe('Explore · haiku-5-5 · high')
  expect(await view.find({ type: 'Text', text: 'Đang đọc lib/auth.ts' })).toBeDefined()
  await view.press({ key: `row-toolu_x@1000` })
  expect(await detail()).toBe(' Explore · haiku-5-5 · high ')
  expect(await view.find({ type: 'Text', text: 'Đang đọc lib/auth.ts' })).toBeUndefined()

  status = 'failed'
  await clock.advance(1000)
  expect(await dots()).toContain('error')
  expect(await dots()).not.toContain('warning')
  await view.unmount()
})

test('panel: tối đa 6 agent đã xong, danh sách vừa số dòng của panel', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('agent.spawn', () => ({ model: 'm' }))
  on('agent.list', () => ({ value: [] }))
  for (let i = 1; i <= 9; i++)
    await $.agent.spawn({ ...SPAWN, tool_use_id: `t${i}`, description: `Việc ${i}` })
  const tall = await $.ui.mount(pane('terminal'))
  expect(await tall.findAll({ type: 'Text', text: /^Việc/ })).toHaveLength(6)
  expect(await tall.find({ type: 'Text', text: '+3 agent cũ hơn' })).toBeDefined()
  await tall.unmount()

  const base = pane('terminal')
  const short = await $.ui.mount({ ...base, props: { ...base.props, scroll: { offset: 0, bodyRows: 10 } } })
  expect(await short.findAll({ type: 'Text', text: /^Việc/ })).toHaveLength(2)
  await short.unmount()
})

for (const surface of SURFACES) test(`${surface}: tab Tools: mở từng mục, chọn model, tắt thì khóa lựa chọn`, async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('agent.list', () => ({ value: [] }))
  on('ui.toast', () => ({ value: undefined }))
  const view = await $.ui.mount(pane(surface))
  await view.press({ key: 'tab-tools' })
  const has = async (text: string | RegExp) =>
    (await view.find({ type: 'Text', text })) !== undefined
  const button = async (key: string) => (await view.find({ key }))?.text
  expect(await view.find({ type: 'Text', text: /Auto review|^Orchestrate$/ })).toBeUndefined()

  // Cổng mở sẵn, Critical thinking đang gấp.
  expect(await has(/● Haiku · Sonnet/)).toBe(true)
  expect(await has('Delegate to')).toBe(true)
  expect(await button('model-haiku')).toBe('✓ Haiku')
  expect(await button('model-opus')).toBe('Opus')
  expect(await has(/0 delegated · session-scoped/)).toBe(true)
  expect(await has('On fail')).toBe(false)

  await view.press({ key: 'model-haiku' })
  await view.press({ key: 'model-sonnet' })
  expect(await has(/● No model/)).toBe(true)
  expect(await has('Select at least one model')).toBe(true)

  // Tắt cổng: không báo lỗi, không còn nút chọn.
  await view.press({ key: 'orchestrate' })
  expect(await button('orchestrate')).toBe('○ Off')
  expect(await has(/● Off/)).toBe(true)
  expect(await has('Select at least one model')).toBe(false)
  expect(await button('model-haiku')).toBeUndefined()
  expect((await view.find({ type: 'Text', text: /Haiku \]/ }))?.props.dimColor).toBe(true)

  // Mở Critical thinking thì cổng gấp lại.
  await view.press({ key: 'open-judge' })
  expect(await has('Delegate to')).toBe(false)
  expect(await has(/● Shadow · Sonnet/)).toBe(true)
  expect(await has('On fail')).toBe(true)
  expect(await has('Judge')).toBe(true)
  expect(await has(/0 runs · 0 failed/)).toBe(true)
  await view.press({ key: 'mode-enforce' })
  await view.press({ key: 'judge-opus' })
  expect(await has(/● Enforce · Opus/)).toBe(true)
  expect(await button('mode-enforce')).toBe('✓ Enforce')
  expect(await button('judge-sonnet')).toBe('Sonnet')

  await view.press({ key: 'critical' })
  expect(await button('mode-enforce')).toBeUndefined()
  expect(await button('judge-opus')).toBeUndefined()

  await view.press({ key: 'open-judge' })
  expect(await has('On fail')).toBe(false)
  await view.unmount()
})
