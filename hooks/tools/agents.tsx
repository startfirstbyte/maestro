import { atom, read, update } from 'claude-code'
import type { AgentInfo, EngineInterface, On, Timer } from 'claude-code'

import type { AgentRecord } from '../../types'
import { countDelegation, gateSpawn, isMainDelegation } from './gate'
import { judgeSubagent, noteDelegation } from './judge'
import { agentsTab } from './pane-agents'
import { toolsTab } from './pane-tools'
import { isMainRunning, noteSession, noteTurnEnd, noteTurnStart } from './session'

// Đổi tag khi trường của AgentRecord đổi: giá trị cũ còn sau reload sẽ bị bỏ.
const agents = atom({ plugin: 'maestro', key: 'agents' } as const, [], {
  shape: 'agents-3',
})
const isOpen = atom({ plugin: 'maestro', key: 'isAgentsOpen' } as const, false)
const tick = atom({ plugin: 'maestro', key: 'agentsTick' } as const, 0)
// Trùng khóa và mặc định với orchestrate.ts. KHÔNG import được: bộ quét của
// engine (claude plugin validate/test) chỉ đọc atom khai báo ngay trong file gọi
// `read`, import từ file khác thì cả module không nạp.
const isOrchestrateOn = atom({ plugin: 'maestro', key: 'isOrchestrateOn' } as const, true)
// Tab đang chọn của panel: Agents (session chính và sub agent) hoặc Tools (công tắc).
type PaneTab = 'tools' | 'agents'
const paneTab = atom({ plugin: 'maestro', key: 'paneTab' } as const, 'agents' as PaneTab)
const TABS: { id: PaneTab; label: string }[] = [
  { id: 'agents', label: 'Agents' },
  { id: 'tools', label: 'Tools' },
]

const PANE = 'maestro-agents'
export const AGENTS_COMMAND = {
  // Không đặt là "agents": Claude Code đã có lệnh /agents, đăng ký sẽ bị từ chối.
  name: 'maestro-agents',
  description: 'Mở panel Maestro',
}
async function openPane($: EngineInterface) {
  const opened = await $.ui.open({ id: PANE, title: 'Maestro', closeOnEscape: true })
  await update($, isOpen, () => opened.isPlaced)
}

async function closePane($: EngineInterface) {
  await $.ui.close({ id: PANE })
  await update($, isOpen, () => false)
}

// Trạng thái còn chạy; idle/completed/failed/killed coi là đã xong.
const ACTIVE = ['pending', 'running', 'waiting']

const isRunning = (r: AgentRecord) => r.endedAt === undefined

// Bản ghi spawn chưa có agentId (agent.spawn lỗi giữa chừng) không bao giờ được
// đối chiếu với $.agent.list(): quá hạn này thì coi là xong, để panel và timer
// không kẹt ở "đang chạy". Nếu agentId về muộn, bản ghi được mở lại.
const NO_ID_TTL_MS = 120_000

// Agent bị trả về làm lại: list không còn thấy nó chạy quá hạn này thì mới coi là xong.
const RETRY_GRACE_MS = 60_000

// Timer chỉ chạy khi có agent hoặc lượt chính đang chạy; hot reload tự dừng nó.
let timer: Timer | undefined

// Model và effort thật của agent: lấy từ request gần nhất (model đã trả lời,
// effort đã gửi), chưa có request thì lấy cái đặt cho agent.
const modelOf = (info: AgentInfo): Pick<AgentRecord, 'model' | 'effort'> => {
  const model = info.lastRequest?.model ?? info.model
  const effort = info.lastRequest?.effort ?? info.effort

  return {
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort: String(effort) }),
  }
}

// Agent đang làm gì: tóm tắt tiến độ của engine (AgentInfo.label), gộp về một dòng.
const labelOf = (info: AgentInfo): Pick<AgentRecord, 'label'> => {
  const label = info.label.replace(/\s+/g, ' ').trim()

  return label === '' ? {} : { label }
}

const ended = ({ retryingSince: _retry, ...r }: AgentRecord, at: number): AgentRecord => ({
  ...r,
  endedAt: at,
})

// Đối chiếu bản ghi với $.agent.list(): agent hết trong list hoặc có status
// kết thúc thì đánh dấu xong tại thời điểm hiện tại.
async function sync($: EngineInterface) {
  const now = await $.clock.now()
  const live = await $.agent.list()
  await update($, agents, list => {
    const marked = list.map(r => {
      if (!isRunning(r)) return r
      if (r.agentId === undefined) return now - r.startedAt > NO_ID_TTL_MS ? { ...r, endedAt: now } : r
      const info = live.find(a => a.id === r.agentId)
      // Đang làm lại: list có thể còn báo lượt cũ đã xong.
      const isRetrying = r.retryingSince !== undefined && now - r.retryingSince < RETRY_GRACE_MS
      if (!info) return isRetrying ? r : ended(r, now)
      const withModel = { ...r, ...modelOf(info), ...labelOf(info) }
      if (info.status === 'failed' || info.status === 'killed')
        return { ...ended(withModel, now), isError: true }
      if (!ACTIVE.includes(info.status)) return isRetrying ? withModel : ended(withModel, now)

      return r.retryingSince === undefined ? withModel : { ...withModel, retryingSince: now }
    })
    // Agent đang chạy mà không qua agent.spawn của mod (mod vừa reload, fork
    // của skill): lấy từ list, tính giờ từ lúc thấy. Bỏ qua spawn chưa có agentId.
    const unseen = live
      .filter(a => ACTIVE.includes(a.status))
      .filter(a => !list.some(r => r.agentId === a.id))
      .filter(
        a =>
          !list.some(
            r =>
              r.agentId === undefined &&
              r.type === a.type &&
              r.description === a.description,
          ),
      )
      .map(
        (a): AgentRecord => ({
          key: a.id,
          agentId: a.id,
          type: a.type,
          description: a.description,
          ...modelOf(a),
          ...labelOf(a),
          startedAt: now,
        }),
      )

    return [...marked, ...unseen].slice(-50)
  })
  await update($, tick, () => now)

  if (!(await read($, agents)).some(isRunning) && !(await isMainRunning($))) {
    timer?.cancel()
    timer = undefined
  }
}

function ensureTimer($: EngineInterface) {
  // Lỗi của một nhịp (agent.list hỏng) không được làm rơi lời hứa không ai bắt.
  timer ??= $.clock.every(1000, () => void sync($).catch(() => undefined))
}

// Nút refresh của panel: đối chiếu lại ngay, không chờ nhịp timer.
async function refresh($: EngineInterface) {
  await noteSession($)
  await sync($)
}

// Sửa bản ghi mới nhất của một agent (resume tạo thêm bản ghi cùng agentId).
async function updateLatest(
  $: EngineInterface,
  agentId: string,
  change: (r: AgentRecord) => AgentRecord,
) {
  await update($, agents, list => {
    const at = list.map(r => r.agentId).lastIndexOf(agentId)

    return list.map((r, i) => (i === at ? change(r) : r))
  })
}

// Agent bị trả về làm lại: hiện lại là đang chạy.
async function reopen($: EngineInterface, agentId: string) {
  const now = await $.clock.now()
  await updateLatest($, agentId, ({ endedAt: _end, isError: _error, ...r }) => ({
    ...r,
    retryingSince: now,
  }))
  ensureTimer($)
}

// Đóng các bản ghi spawn của một tool_use_id mà chưa có agentId (spawn lỗi).
async function closeUnstarted($: EngineInterface, toolUseId: string) {
  const prefix = `${toolUseId || 'spawn'}@`
  const now = await $.clock.now()
  await update($, agents, list =>
    list.map(r =>
      r.key.startsWith(prefix) && r.agentId === undefined && isRunning(r)
        ? { ...r, endedAt: now }
        : r,
    ),
  )
}

export const registerAgents = (on: On) => {
  on('agent.spawn', async ($, e, next) => {
    // Cổng Orchestrate: bị từ chối thì không ghi vào danh sách.
    const gate = await gateSpawn($, e)
    if (gate.deny !== undefined) return { deny: gate.deny }
    const startedAt = await $.clock.now()
    const record: AgentRecord = {
      key: `${e.tool_use_id || 'spawn'}@${startedAt}`,
      type: e.subagentType ?? 'general-purpose',
      description: e.description,
      startedAt,
    }
    await update($, agents, list => [...list, record].slice(-50))
    ensureTimer($)

    const result = await next(gate.model === undefined ? e : { ...e, model: gate.model })
    // Plugin bên dưới từ chối: agent không hề chạy.
    if (result.deny !== undefined) {
      await update($, agents, list => list.filter(r => r.key !== record.key))

      return result
    }
    const agentId = 'agentId' in result ? result.agentId : undefined
    const endedAt = agentId === undefined ? await $.clock.now() : undefined
    await update($, agents, list =>
      list.map(r => {
        if (r.key !== record.key) return r
        // Bản ghi có thể đã bị TTL đóng khi spawn chờ lâu: có agentId thì mở lại.
        const { endedAt: _closed, ...open } = r
        const withId = {
          ...open,
          agentId,
          ...('model' in result && result.model ? { model: result.model } : {}),
        }

        return endedAt === undefined ? withId : { ...withId, endedAt }
      }),
    )

    if (agentId !== undefined) {
      if (gate.isCounted) await countDelegation($)
      if (isMainDelegation(e))
        await noteDelegation($, agentId, e.tool_use_id, `${e.description}\n\n${e.prompt}`)
    }

    return result
  }).catch(async ($, e, next) => {
    // Hook hỏng: spawn vẫn chạy như không có Maestro; chỉ đóng bản ghi chưa có agentId.
    await closeUnstarted($, e.tool_use_id).catch(() => undefined)

    return next(e)
  })

  // Lượt của session chính bắt đầu: giữ nhịp 1 giây cho panel.
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      await noteTurnStart($)
      ensureTimer($)
    }

    return next(e)
  }).catch(($, e, next) => next(e))

  // Lượt cuối của một agent: ghi xong ngay, không chờ nhịp timer.
  on('turn.complete', async ($, e, next) => {
    const agentId = e.agentId

    if (agentId) {
      const now = await $.clock.now()
      await updateLatest($, agentId, r => {
        if (e.reason !== 'answer') return { ...ended(r, r.endedAt ?? now), isError: true }

        // Đang làm lại sau khi bị trả về: lượt này chưa phải lượt cuối.
        return r.retryingSince === undefined && isRunning(r) ? ended(r, now) : r
      })
    } else {
      await noteTurnEnd($, e.durationMs)
    }

    return next(e)
  })

  // Agent sắp dừng: trọng tài chấm báo cáo (judge.ts); bị trả về thì danh sách
  // hiện nó đang chạy tiếp.
  on('classic.SubagentStop', async ($, e, next) => {
    const below = await next(e)
    // Hook khác đã trả agent về hoặc dừng session thì không chấm.
    const verdict =
      below.block === undefined && !below.preventContinuation ? await judgeSubagent($, e) : {}
    const block = below.block ?? verdict.block

    if (block === undefined) {
      await updateLatest($, e.agent_id, ({ retryingSince: _retry, ...r }) => r)

      return below
    }
    await reopen($, e.agent_id)

    return { ...below, block }
  }).catch(($, e, next) => next(e))

  // Lối mở thứ hai, dùng được cả khi chưa có agent nào: /maestro-agents
  // (đăng ký trong session.start của maestro.ts).
  on('command.run', { command: 'maestro-agents' }, async $ => {
    await openPane($)

    return { text: 'Đã mở panel Agents.' }
  }).catch(() => ({ text: 'Không mở được panel Maestro.' }))

  // Người dùng đóng pane (dấu x, Esc, ctrl+x x): trả nút ở footer về "mở".
  on('ui.close', { id: PANE }, async ($, e, next) => {
    const result = await next(e)
    if (!('deny' in result && result.deny)) await update($, isOpen, () => false)

    return result
  }).catch(($, e, next) => next(e))

  // Nút mở panel ở góc dưới bên phải: khu nhãn chế độ ở mép phải dòng footer
  // dưới ô nhập (SessionMode), cùng chỗ trên terminal và Claude desktop.
  // Nhãn chế độ của engine (focus, memory paused...) vẫn giữ, nút đứng sau.
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    // Nút luôn hiện (mờ khi chưa có agent), để lúc nào cũng tìm thấy.
    const list = await read($, agents)
    await read($, tick) // đăng ký đọc để mỗi nhịp timer vẽ lại nút
    const open = await read($, isOpen)
    const orchestrating = await read($, isOrchestrateOn)
    const running = list.filter(isRunning).length
    // Mod vừa reload giữa lúc agent chạy: timer của module cũ đã dừng.
    if (running > 0 || (await isMainRunning($))) ensureTimer($)
    const { Box, Button, Text } = $.ui.resolve(e)

    return (
      <Box flexDirection="row">
        {await next(e)}
        {e.props.modes.length > 0 && <Text dimColor> · </Text>}
        <Button
          key="toggle"
          plain
          dimColor={running === 0}
          onPress={() => (open ? closePane($) : openPane($))}
        >
          Maestro
        </Button>
        {orchestrating && <Text color="success"> ●</Text>}
      </Box>
    )
  })

  // Panel: header, hai tab Agents (pane-agents.tsx) và Tools (pane-tools.tsx).
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const list = await read($, agents)
    await read($, tick)
    const now = await $.clock.now()
    const running = list.filter(isRunning).length
    if (running > 0 || (await isMainRunning($))) ensureTimer($)
    const tab = await read($, paneTab)
    const ui = $.ui.resolve(e)
    const { Box, Button, Text } = ui

    // Desktop thu nhỏ panel thành widget ở góc dưới bên phải: một dòng
    // nhìn lướt, vì widget có thể không nhận click.
    if (e.props.placement === 'widget') {
      return (
        <Text dimColor={running === 0}>
          <Text color={running > 0 ? 'success' : undefined}>●</Text> {running}{' '}
          đang chạy · {list.length - running} xong
        </Text>
      )
    }

    const columns = e.props.bodyColumns

    return (
      <Box flexDirection="column" paddingX={1}>
        {/* Engine không vẽ tiêu đề khi chỉ có một panel, nên tự vẽ. */}
        <Box flexDirection="row" justifyContent="space-between">
          <Text bold>Maestro</Text>
          <Button key="refresh" label="Refresh" plain dimColor onPress={() => void refresh($).catch(() => undefined)}>
            ↻
          </Button>
        </Box>
        {/* Thanh tab: tab đang chọn màu nhấn, đậm, gạch chân. */}
        <Box flexDirection="row" gap={3}>
          {TABS.map(t => {
            const active = tab === t.id

            return (
              <Button
                key={`tab-${t.id}`}
                label={t.label}
                plain
                dimColor={!active}
                onPress={() => void update($, paneTab, () => t.id)}
              >
                <Text bold={active} underline={active} color={active ? 'claude' : undefined}>
                  {t.label}
                </Text>
              </Button>
            )
          })}
        </Box>
        <Text dimColor wrap="clip">
          {'─'.repeat(Math.max(1, columns - 2))}
        </Text>
        {tab === 'agents'
          ? await agentsTab($, ui, { list, now, columns, bodyRows: e.props.scroll.bodyRows })
          : await toolsTab($, ui, columns)}
      </Box>
    )
  })
}
