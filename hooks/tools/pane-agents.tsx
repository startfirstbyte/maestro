import { atom, read, update } from 'claude-code'
import type { ElementTable, EngineInterface } from 'claude-code'

import type { AgentRecord } from '../../types'

// Tab Agents của panel: khối session chính và danh sách sub agent. Panel và việc
// theo dõi agent nằm ở agents.tsx.

// Trùng khóa, mặc định và shape với session.ts (atom phải khai báo trong file đọc nó).
const mainSession = atom({ plugin: 'maestro', key: 'mainSession' } as const, { isRunning: false }, {
  shape: 'main-1',
})
// Dòng đang mở chi tiết: key của bản ghi agent, 'main', hoặc '' (không mở).
const openRow = atom({ plugin: 'maestro', key: 'openRow' } as const, '')

type Ui = Pick<ElementTable, 'Box' | 'Text' | 'Button'>

const MAX_DONE = 6
// Số dòng panel dùng cho phần không phải danh sách: header, tab, đường kẻ, ba
// dòng session chính, dòng trống và tiêu đề "Sub agents".
const CHROME_ROWS = 8

const pad = (n: number) => String(n).padStart(2, '0')
const seconds = (ms: number) => Math.max(0, Math.floor(ms / 1000))

// m:ss
export const formatClock = (ms: number) => {
  const total = seconds(ms)

  return `${Math.floor(total / 60)}:${pad(total % 60)}`
}

// h:mm:ss
export const formatUptime = (ms: number) => {
  const total = seconds(ms)

  return `${Math.floor(total / 3600)}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`
}

// "claude-opus-5-5" → "opus-5-5"; bỏ đuôi ngày kiểu "-20250929".
export const shortModel = (model: string) =>
  model.replace(/^claude-/, '').replace(/-\d{8}$/, '')

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()
const fit = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, Math.max(1, max - 1))}…` : text

// "type · model · effort"; không có effort riêng thì agent theo effort của session.
const detailOf = (r: AgentRecord) =>
  [r.type, r.model === undefined ? '…' : shortModel(r.model), r.effort ?? 'session effort'].join(' · ')

export async function agentsTab(
  $: EngineInterface,
  { Box, Text, Button }: Ui,
  view: { list: readonly AgentRecord[]; now: number; columns: number; bodyRows: number },
) {
  const { list, now, columns, bodyRows } = view
  const main = await read($, mainSession)
  const opened = await read($, openRow)
  const toggle = (id: string) => void update($, openRow, v => (v === id ? '' : id))

  // Đang chạy trước, rồi agent xong mới nhất trước; tối đa MAX_DONE agent xong.
  const newest = [...list].reverse()
  const live = newest.filter(r => r.endedAt === undefined)
  const done = newest.filter(r => r.endedAt !== undefined)
  const shownDone = done.slice(0, MAX_DONE)
  const older = done.length - shownDone.length
  const detailRows = opened === '' ? 0 : 1
  const rows = [...live, ...shownDone].slice(0, Math.max(1, bodyRows - CHROME_ROWS - detailRows))

  const turnMs = main.isRunning
    ? now - (main.turnStartedAt ?? now)
    : (main.lastDurationMs ?? 0)
  const mainDetail = [
    main.model === undefined ? '…' : shortModel(main.model),
    main.effort,
    main.startedAt === undefined ? undefined : `up ${formatUptime(now - main.startedAt)}`,
  ]
    .filter(part => part !== undefined)
    .join(' · ')

  return (
    <Box flexDirection="column">
      <Box key="main" flexDirection="column">
        {/* Box có key: tooltip chỉ hiện khi rê chuột trên dòng này. */}
        <Box key="main-head" flexDirection="row" justifyContent="space-between">
          <Box flexDirection="row" gap={1}>
            <Text dimColor>Main session</Text>
            <Button key="main-info" label="Main session details" plain dimColor onPress={() => toggle('main')}>
              ⓘ
            </Button>
          </Box>
          <Text dimColor={!main.isRunning}>
            <Text color={main.isRunning ? 'warning' : undefined}>●</Text>{' '}
            {main.isRunning ? 'Running' : 'Idle'}
          </Text>
          {/* Tooltip khi rê chuột, nằm cùng dòng để không bị dòng sau vẽ đè. */}
          {opened !== 'main' && (
            <Box position="absolute" top={0} left={15} display="none" hover={{ display: 'flex' }}>
              <Text inverse> {mainDetail} </Text>
            </Box>
          )}
        </Box>
        {opened === 'main' && <Text dimColor>{mainDetail}</Text>}
        <Text bold>{formatClock(turnMs)}</Text>
        <Text dimColor={!main.task} wrap="truncate-end">
          {main.task ? fit(main.task, Math.max(8, columns - 2)) : '—'}
        </Text>
      </Box>

      <Box flexDirection="row" justifyContent="space-between" marginTop={1}>
        <Text bold>Sub agents</Text>
        <Text dimColor>{live.length} running</Text>
      </Box>
      {rows.length === 0 && <Text dimColor>Chưa có agent nào.</Text>}
      {rows.map(r => {
        const isRunning = r.endedAt === undefined
        const title = oneLine(r.description)
        const activity =
          isRunning && r.label !== undefined && r.label !== r.type && r.label !== title
            ? r.label
            : undefined

        return (
          <Box key={`agent-${r.key}`} flexDirection="column">
            <Box flexDirection="row" gap={1}>
              <Text
                color={isRunning ? 'warning' : r.isError ? 'error' : undefined}
                dimColor={!isRunning && !r.isError}
              >
                ●
              </Text>
              <Box flexGrow={1} flexShrink={1}>
                {/* Bấm dòng: mở chi tiết, cho nơi không rê chuột được. */}
                <Button key={`row-${r.key}`} label={title} plain onPress={() => toggle(r.key)}>
                  <Text dimColor={!isRunning} wrap="truncate-end">
                    {fit(title, Math.max(8, columns - 12))}
                  </Text>
                </Button>
              </Box>
              <Text dimColor={!isRunning}>{formatClock((r.endedAt ?? now) - r.startedAt)}</Text>
            </Box>
            {opened === r.key && (
              <Box flexDirection="column" paddingLeft={2}>
                <Text dimColor wrap="truncate-end">
                  {detailOf(r)}
                </Text>
                {activity !== undefined && (
                  <Text dimColor wrap="truncate-end">
                    {activity}
                  </Text>
                )}
              </Box>
            )}
            {/* Tooltip vẽ lên trên dòng: chỉ đè được những dòng đã vẽ trước nó. */}
            {opened !== r.key && (
              <Box position="absolute" top={-1} left={2} display="none" hover={{ display: 'flex' }}>
                <Text inverse> {detailOf(r)} </Text>
              </Box>
            )}
          </Box>
        )
      })}
      {older > 0 && <Text dimColor>+{older} agent cũ hơn</Text>}
    </Box>
  )
}
