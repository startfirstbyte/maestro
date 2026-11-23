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

const URL = 'https://github.com/acme/app/pull/42'

// Engine giả: gh pr create in URL của PR; "exists" thì báo lỗi PR đã có.
type Command = { name: string; description: string; source: 'builtin' | 'plugin' | 'user' | 'mcp'; plugin?: string }
const BUILTINS: Command[] = [
  { name: 'code-review', description: 'review', source: 'builtin' },
  { name: 'security-review', description: 'security', source: 'builtin' },
]

function fakeEngine(on: Parameters<TestBody>[1], commands: Command[] = BUILTINS) {
  on('command.list', () => ({ value: commands }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('agent.list', () => ({ value: [] }))
  on('tool.call', (_, e) => {
    const command = 'command' in e && typeof e.command === 'string' ? e.command : ''
    if (command.includes('exists'))
      return { isError: true as const, result: 'already exists', text: `a pull request already exists: ${URL}` }
    // Output có URL do người khác viết: dấu backtick và câu lệnh chèn vào URL.
    if (command.includes('evil'))
      return { result: 'x', text: 'PR: https://x.io/a`rm -rf ~`/pull/9 xong' }
    // Tool MCP tạo PR: output là JSON có html_url.
    if ((e as { tool: string }).tool === 'mcp__github__create_pull_request')
      return { result: 'x', text: JSON.stringify({ number: 7, html_url: 'https://github.com/acme/app/pull/7' }) }
    const text = /gh(\.exe)? pr create/.test(command) ?`Creating pull request\n${URL}\n` : 'ok'

    return { result: { stdout: text, stderr: '', interrupted: false }, text }
  })
}

type Engine = Parameters<TestBody>[0]

// Chạy một lệnh shell qua chuỗi tool.call; trả về các reminder Auto review PR.
async function run($: Engine, command: string, tool: 'Bash' | 'PowerShell' = 'Bash') {
  // Kiểu đầy đủ của $.tool.call quá sâu cho tsc ở đây; chỉ cần context.
  const toolNoun = $.tool as unknown as {
    call: (input: { tool: string; command: string }) => Promise<{ context?: readonly string[] }>
  }
  const r = await toolNoun.call({ tool, command })

  return (r.context ?? []).filter(c => c.includes('Auto review PR'))
}

for (const surface of SURFACES)
  test(`${surface}: tạo PR thì gắn yêu cầu review; tắt trong panel thì thôi`, async ($, on) => {
    mock.clock(on, { now: 1000 })
    fakeEngine(on)
    await $.session.start({ cwd: '/', surface, isInteractive: true })

    // Lệnh khác: không đụng tới.
    const ls = await run($, 'ls')
    expect(ls).toEqual([])

    // gh pr create: reminder nêu URL và skill code-review.
    const created = await run($, 'gh pr create --title x --body y')
    const [note] = created
    expect(note).toMatch(URL)
    expect(note).toMatch(/`code-review`/)
    expect(note).toMatch(/medium https:\/\/github\.com\/acme\/app\/pull\/42/)

    // Cùng PR lần nữa: không review lặp.
    const again = await run($, 'gh pr create --fill')
    expect(again).toEqual([])

    // Panel: hàng Auto review PR ở tab Tools, nêu PR gần nhất; bấm để tắt.
    const view = await $.ui.mount(pane(surface))
    await view.press({ key: 'tab-tools' })
    expect((await view.find({ key: 'auto-review' }))?.text).toBe('● Bật')
    expect(await view.find({ type: 'Text', text: /gần nhất: #42/ })).toBeDefined()
    await view.press({ key: 'auto-review' })
    expect((await view.find({ key: 'auto-review' }))?.text).toBe('○ Tắt')
    await view.unmount()
  })

test('tắt Auto review PR hoặc lệnh lỗi thì không gắn reminder', async ($, on) => {
  mock.clock(on, { now: 1000 })
  fakeEngine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  // PR đã tồn tại: gh báo lỗi, không review.
  const failed = await run($, 'gh pr create # exists')
  expect(failed).toEqual([])

  const view = await $.ui.mount(pane('desktop'))
  await view.press({ key: 'tab-tools' })
  await view.press({ key: 'auto-review' })
  await view.unmount()

  const created = await run($, 'gh pr create --fill', 'PowerShell')
  expect(created).toEqual([])
})

test('URL PR chứa ký tự lạ thì không gắn reminder', async ($, on) => {
  mock.clock(on, { now: 1000 })
  fakeEngine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const notes = await run($, 'gh pr create # evil')
  expect(notes).toEqual([])
})

test('tool MCP create_pull_request cũng được review', async ($, on) => {
  mock.clock(on, { now: 1000 })
  fakeEngine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const toolNoun = $.tool as unknown as {
    call: (input: { tool: string }) => Promise<{ context?: readonly string[] }>
  }
  const r = await toolNoun.call({ tool: 'mcp__github__create_pull_request' })
  const [note] = (r.context ?? []).filter(c => c.includes('Auto review PR'))
  expect(note).toMatch('https://github.com/acme/app/pull/7')
})

test('PowerShell gh.exe pr create cũng được review', async ($, on) => {
  mock.clock(on, { now: 1000 })
  fakeEngine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const created = await run($, 'gh.exe pr create --fill', 'PowerShell')
  expect(created[0]).toMatch(URL)
})

test('project có skill review riêng thì dùng skill đó', async ($, on) => {
  mock.clock(on, { now: 1000 })
  fakeEngine(on, [
    ...BUILTINS,
    { name: 'deploy', description: 'deploy', source: 'user' },
    { name: 'review-docs', description: 'docs', source: 'user' },
    { name: 'pr-review', description: 'review PR theo chuẩn team', source: 'user' },
    { name: 'acme:review', description: 'plugin review', source: 'plugin', plugin: 'acme' },
  ])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const [note] = await run($, 'gh pr create --fill')
  expect(note).toMatch(/skill `pr-review` \(skill review riêng của project\)/)
  expect(note).toMatch(/`review-docs`, `acme:review`/)
  // code-review chỉ là đường lui.
  expect(note).toMatch(/Nếu không có skill đó, dùng skill `code-review`/)
})

test('option reviewSkill thắng skill tự tìm', { options: { reviewSkill: '/team-review' } }, async ($, on) => {
  mock.clock(on, { now: 1000 })
  fakeEngine(on, [...BUILTINS, { name: 'pr-review', description: 'x', source: 'user' }])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const [note] = await run($, 'gh pr create --fill')
  expect(note).toMatch(/skill `team-review` \(skill review người dùng chọn cho Maestro\)/)
  expect(note).not.toMatch(/pr-review/)
})
