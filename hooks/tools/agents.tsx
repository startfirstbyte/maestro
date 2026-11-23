import { atom, read, update } from 'claude-code'
import type { AgentInfo, EngineInterface, On, Timer } from 'claude-code'

import type { AgentRecord } from '../../types'
import { toggleCritical } from './critical'
import { toggleOrchestrate } from './orchestrate'
import { prNumberOf, toggleAutoReview } from './review'

// Đổi tag khi trường của AgentRecord đổi: giá trị cũ còn sau reload sẽ bị bỏ.
const agents = atom({ plugin: 'maestro', key: 'agents' } as const, [], {
  shape: 'agents-2',
})
const isOpen = atom({ plugin: 'maestro', key: 'isAgentsOpen' } as const, false)
const tick = atom({ plugin: 'maestro', key: 'agentsTick' } as const, 0)
// Các atom dưới đây trùng khóa và mặc định với orchestrate.ts, critical.ts,
// review.ts. KHÔNG import chúng được: bộ quét của engine (claude plugin
// validate/test) chỉ đọc atom khai báo ngay trong file gọi `read`, import từ file
// khác thì cả module không nạp. Đổi khóa hay mặc định thì sửa cả hai nơi; test
// panel ↔ system prompt (orchestrate.test, critical.test, review.test) bắt lệch.
const isOrchestrateOn = atom({ plugin: 'maestro', key: 'isOrchestrateOn' } as const, true)
const isCriticalOn = atom({ plugin: 'maestro', key: 'isCriticalOn' } as const, false)
const isAutoReviewOn = atom({ plugin: 'maestro', key: 'isAutoReviewOn' } as const, true)
const reviewedPrs = atom({ plugin: 'maestro', key: 'reviewedPrs' } as const, [] as string[])
// Tab đang chọn của panel: Tools (công tắc) hoặc Agents (danh sách agent).
type PaneTab = 'tools' | 'agents'
const paneTab = atom({ plugin: 'maestro', key: 'paneTab' } as const, 'agents' as PaneTab)
const TABS: { id: PaneTab; label: string }[] = [
  { id: 'tools', label: 'Tools' },
  { id: 'agents', label: 'Agents' },
]

const PANE = 'maestro-agents'
export const AGENTS_COMMAND = {
  name: 'agents',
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

const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`)

export const formatElapsed = (ms: number) => {
  const total = Math.max(0, Math.floor(ms / 1000))
  const min = Math.floor(total / 60)

  return min === 0 ? `${total}s` : `${min}m ${pad(total % 60)}s`
}

const isRunning = (r: AgentRecord) => r.endedAt === undefined

const MAX_DONE = 6

// Bản ghi spawn chưa có agentId (agent.spawn lỗi giữa chừng) không bao giờ được
// đối chiếu với $.agent.list(): quá hạn này thì coi là xong, để panel và timer
// không kẹt ở "đang chạy". Nếu agentId về muộn, bản ghi được mở lại.
const NO_ID_TTL_MS = 120_000

// Timer chỉ chạy khi có agent đang chạy; hot reload tự dừng nó.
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

// "claude-opus-5-5" → "opus-5-5"; bỏ đuôi ngày kiểu "-20250929".
export const shortModel = (model: string) =>
  model.replace(/^claude-/, '').replace(/-\d{8}$/, '')

// Các cột của một dòng agent: <model> <effort> <detail> <thời gian>.
const modelCol = (r: AgentRecord) => (r.model === undefined ? '…' : shortModel(r.model))
// Không có effort riêng thì agent theo effort của session.
const effortCol = (r: AgentRecord) => r.effort ?? 'theo phiên'
// Đang chạy: việc đang làm lúc này (label, nếu engine có tóm tắt thật, không
// chỉ nhắc lại loại agent); đã xong hoặc chưa có tóm tắt: tên tác vụ.
const detailCol = (r: AgentRecord) =>
  isRunning(r) && r.label !== undefined && r.label !== r.type ? r.label : r.description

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
      if (!info) return { ...r, endedAt: now }
      const withModel = { ...r, ...modelOf(info), ...labelOf(info) }

      return ACTIVE.includes(info.status) ? withModel : { ...withModel, endedAt: now }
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

  if (!(await read($, agents)).some(isRunning)) {
    timer?.cancel()
    timer = undefined
  }
}

function ensureTimer($: EngineInterface) {
  // Lỗi của một nhịp (agent.list hỏng) không được làm rơi lời hứa không ai bắt.
  timer ??= $.clock.every(1000, () => void sync($).catch(() => undefined))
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
    const startedAt = await $.clock.now()
    const record: AgentRecord = {
      key: `${e.tool_use_id || 'spawn'}@${startedAt}`,
      type: e.subagentType ?? 'general-purpose',
      description: e.description,
      startedAt,
    }
    await update($, agents, list => [...list, record].slice(-50))
    ensureTimer($)

    const result = await next(e)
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

    return result
  }).catch(async ($, e, next) => {
    // Hook hỏng: spawn vẫn chạy như không có Maestro; chỉ đóng bản ghi chưa có agentId.
    await closeUnstarted($, e.tool_use_id).catch(() => undefined)

    return next(e)
  })

  // Lượt cuối của một agent: ghi xong ngay, không chờ nhịp timer.
  on('turn.complete', async ($, e, next) => {
    const agentId = e.agentId

    if (agentId) {
      const now = await $.clock.now()
      await update($, agents, list =>
        list.map(r =>
          r.agentId === agentId && isRunning(r) ? { ...r, endedAt: now } : r,
        ),
      )
    }

    return next(e)
  })

  // Lối mở thứ hai, dùng được cả khi chưa có agent nào: /agents
  // (đăng ký trong session.start của maestro.ts).
  on('command.run', { command: 'agents' }, async $ => {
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
    if (running > 0) ensureTimer($)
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

  // Panel: danh sách agent, đang chạy lên trước, mới nhất trên cùng.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const list = await read($, agents)
    await read($, tick)
    const now = await $.clock.now()
    const running = list.filter(isRunning).length
    if (running > 0) ensureTimer($)
    const orchestrating = await read($, isOrchestrateOn)
    const tab = await read($, paneTab)
    const critical = await read($, isCriticalOn)
    const autoReview = await read($, isAutoReviewOn)
    const lastPr = (await read($, reviewedPrs)).at(-1)
    const { Box, Button, Text } = $.ui.resolve(e)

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

    // Đang chạy trước, rồi agent xong mới nhất trước; tối đa MAX_DONE agent xong.
    const newest = [...list].reverse()
    const live = newest.filter(isRunning)
    const done = newest.filter(r => !isRunning(r))
    const shownDone = done.slice(0, MAX_DONE)
    const older = done.length - shownDone.length
    // Trừ 2 dòng: thanh tab và đường kẻ dưới nó.
    const rows = [...live, ...shownDone].slice(0, Math.max(1, e.props.scroll.bodyRows - 2))
    const modelWidth = Math.min(16, Math.max(6, ...rows.map(r => modelCol(r).length)))
    const effortWidth = Math.min(10, Math.max(4, ...rows.map(r => effortCol(r).length)))

    return (
      <Box flexDirection="column" paddingX={1}>
        {/* Thanh tab: tab đang chọn màu nhấn, đậm, gạch chân. */}
        <Box flexDirection="row" justifyContent="space-between">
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
        </Box>
        <Text dimColor wrap="clip">
          {'─'.repeat(Math.max(1, e.props.bodyColumns - 2))}
        </Text>
        {tab === 'tools' && (
          <Box flexDirection="row" justifyContent="space-between" gap={2}>
            <Box flexDirection="column" flexShrink={1}>
              <Text bold>Orchestrate</Text>
              <Text dimColor wrap="wrap">
                Opus lập kế hoạch, giao task con cho model rẻ hơn.
              </Text>
            </Box>
            <Button
              key="orchestrate"
              label={orchestrating ? 'Bật' : 'Tắt'}
              plain
              dimColor={!orchestrating}
              onPress={() => toggleOrchestrate($)}
            >
              <Text color={orchestrating ? 'success' : undefined}>
                {orchestrating ? '● Bật' : '○ Tắt'}
              </Text>
            </Button>
          </Box>
        )}
        {tab === 'tools' && (
          <Box flexDirection="row" justifyContent="space-between" gap={2}>
            <Box flexDirection="column" flexShrink={1}>
              <Text bold>Critical thinking</Text>
              <Text dimColor wrap="wrap">
                Phản biện kế hoạch trước khi làm (giả định ẩn, pre-mortem). Tắt mặc định.
              </Text>
            </Box>
            <Button
              key="critical"
              label={critical ? 'Bật' : 'Tắt'}
              plain
              dimColor={!critical}
              onPress={() => toggleCritical($)}
            >
              <Text color={critical ? 'success' : undefined}>
                {critical ? '● Bật' : '○ Tắt'}
              </Text>
            </Button>
          </Box>
        )}
        {tab === 'tools' && (
          <Box flexDirection="row" justifyContent="space-between" gap={2}>
            <Box flexDirection="column" flexShrink={1}>
              <Text bold>Auto review PR</Text>
              <Text dimColor wrap="wrap">
                {lastPr === undefined
                  ? 'Mỗi PR Claude tạo được review ngay bằng /code-review.'
                  : `Mỗi PR Claude tạo được review ngay · gần nhất: #${prNumberOf(lastPr) ?? lastPr}`}
              </Text>
            </Box>
            <Button
              key="auto-review"
              label={autoReview ? 'Bật' : 'Tắt'}
              plain
              dimColor={!autoReview}
              onPress={() => toggleAutoReview($)}
            >
              <Text color={autoReview ? 'success' : undefined}>
                {autoReview ? '● Bật' : '○ Tắt'}
              </Text>
            </Button>
          </Box>
        )}
        {tab === 'agents' && rows.length === 0 && <Text dimColor>Chưa có agent nào.</Text>}
        {/* Mỗi agent một dòng: <model> <effort> <detail> <thời gian>; đã xong thì mờ. */}
        {tab === 'agents' && rows.map(r => (
          <Box key={r.key} flexDirection="row" gap={2}>
            <Box width={modelWidth}>
              <Text bold={isRunning(r)} dimColor={!isRunning(r)} wrap="truncate-end">
                {modelCol(r)}
              </Text>
            </Box>
            <Box width={effortWidth}>
              <Text dimColor wrap="truncate-end">
                {effortCol(r)}
              </Text>
            </Box>
            <Box flexGrow={1} flexShrink={1}>
              <Text dimColor={!isRunning(r)} wrap="truncate-end">
                {detailCol(r)}
              </Text>
            </Box>
            <Box minWidth={11} justifyContent="flex-end">
              <Text color={isRunning(r) ? 'warning' : undefined} dimColor={!isRunning(r)}>
                {isRunning(r)
                  ? formatElapsed(now - r.startedAt)
                  : `xong ${formatElapsed(r.endedAt! - r.startedAt)}`}
              </Text>
            </Box>
          </Box>
        ))}
        {tab === 'agents' && older > 0 && <Text dimColor>+{older} agent cũ hơn</Text>}
      </Box>
    )
  })
}
