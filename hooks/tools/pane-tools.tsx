import { atom, read, update } from 'claude-code'
import type { ElementTable, EngineInterface, RenderElement } from 'claude-code'

import type { JudgeMode, JudgeModel, ModelFamily } from '../../types'
import { toggleGateModel } from './gate'
import { setJudgeMode, setJudgeModel, toggleJudge } from './judge'
import { toggleOrchestrate } from './orchestrate'

// Tab Tools của panel: Orchestrator gate và Critical thinking, mỗi cái một dòng
// gấp/mở được, công tắc ở bên phải.

// Các atom trùng khóa và mặc định với orchestrate.ts, gate.ts, judge.ts. KHÔNG
// import chúng được: bộ quét của engine (claude plugin validate/test) chỉ đọc
// atom khai báo ngay trong file gọi `read`. Đổi khóa hay mặc định thì sửa cả hai
// nơi; test panel ↔ hành vi bắt lệch.
const isOrchestrateOn = atom({ plugin: 'maestro', key: 'isOrchestrateOn' } as const, true)
const gateModels = atom({ plugin: 'maestro', key: 'gateModels' } as const, {
  haiku: true,
  sonnet: true,
  opus: false,
})
const gateDelegated = atom({ plugin: 'maestro', key: 'gateDelegated' } as const, 0)
const isJudgeOn = atom({ plugin: 'maestro', key: 'isJudgeOn' } as const, true)
const judgeMode = atom({ plugin: 'maestro', key: 'judgeMode' } as const, 'shadow' as JudgeMode)
const judgeModel = atom({ plugin: 'maestro', key: 'judgeModel' } as const, 'sonnet' as JudgeModel)
const judgeTotals = atom({ plugin: 'maestro', key: 'judgeTotals' } as const, { runs: 0, failed: 0 })

// Mục đang mở: mỗi lúc một mục.
type ToolId = 'gate' | 'judge'
const openTool = atom({ plugin: 'maestro', key: 'openTool' } as const, 'gate' as ToolId | '')

type Ui = Pick<ElementTable, 'Box' | 'Text' | 'Button'>

const FAMILIES: ModelFamily[] = ['haiku', 'sonnet', 'opus']
const MODES: JudgeMode[] = ['shadow', 'enforce']
const JUDGES: JudgeModel[] = ['sonnet', 'opus']
const title = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

export async function toolsTab($: EngineInterface, { Box, Text, Button }: Ui, columns: number) {
  const open = await read($, openTool)
  const gateOn = await read($, isOrchestrateOn)
  const models = await read($, gateModels)
  const delegated = await read($, gateDelegated)
  const judgeOn = await read($, isJudgeOn)
  const mode = await read($, judgeMode)
  const judge = await read($, judgeModel)
  const totals = await read($, judgeTotals)
  const allowed = FAMILIES.filter(f => models[f])

  // Một lựa chọn. Button không có trạng thái disabled: công cụ tắt thì vẽ chữ mờ.
  const choice = (
    key: string,
    name: string,
    isSelected: boolean,
    isEnabled: boolean,
    onPress: () => void,
  ) => {
    const label = isSelected ? `✓ ${name}` : name

    return isEnabled ? (
      <Button
        key={key}
        label={label}
        variant={isSelected ? 'primary' : 'secondary'}
        onPress={onPress}
      />
    ) : (
      <Text dimColor>[ {label} ]</Text>
    )
  }

  const row = (tool: {
    id: ToolId
    name: string
    isOn: boolean
    status: string
    switchKey: string
    onSwitch: () => void
    body: RenderElement
  }) => (
    <Box flexDirection="column">
      <Box flexDirection="row" justifyContent="space-between" gap={2}>
        <Box flexDirection="column" flexShrink={1}>
          <Button
            key={`open-${tool.id}`}
            label={tool.name}
            plain
            onPress={() => void update($, openTool, v => (v === tool.id ? '' : tool.id))}
          >
            {open === tool.id ? '▾ ' : '▸ '}
            <Text bold>{tool.name}</Text>
          </Button>
          <Box paddingLeft={2}>
            <Text dimColor wrap="truncate-end">
              <Text color={tool.isOn ? 'success' : undefined}>●</Text> {tool.status}
            </Text>
          </Box>
        </Box>
        <Button
          key={tool.switchKey}
          label={`${tool.isOn ? 'Disable' : 'Enable'} ${tool.name}`}
          plain
          dimColor={!tool.isOn}
          onPress={tool.onSwitch}
        >
          <Text color={tool.isOn ? 'success' : undefined}>{tool.isOn ? '● On' : '○ Off'}</Text>
        </Button>
      </Box>
      {open === tool.id && (
        <Box flexDirection="column" paddingLeft={2} marginTop={1}>
          {tool.body}
        </Box>
      )}
      <Text dimColor wrap="clip">
        {'─'.repeat(Math.max(1, columns - 2))}
      </Text>
    </Box>
  )

  return (
    <Box flexDirection="column">
      {row({
        id: 'gate',
        name: 'Orchestrator gate',
        isOn: gateOn,
        status: !gateOn ? 'Off' : allowed.length === 0 ? 'No model' : allowed.map(title).join(' · '),
        switchKey: 'orchestrate',
        onSwitch: () => void toggleOrchestrate($),
        body: (
          <Box flexDirection="column">
            <Text dimColor={!gateOn}>Delegate to</Text>
            <Box flexDirection="row" flexWrap="wrap" gap={1}>
              {FAMILIES.map(f =>
                choice(`model-${f}`, title(f), models[f], gateOn, () => void toggleGateModel($, f)),
              )}
            </Box>
            {gateOn && allowed.length === 0 && <Text color="error">Select at least one model</Text>}
            <Text dimColor>{delegated} delegated · session-scoped</Text>
          </Box>
        ),
      })}
      {row({
        id: 'judge',
        name: 'Critical thinking',
        isOn: judgeOn,
        status: judgeOn ? `${title(mode)} · ${title(judge)}` : 'Off',
        switchKey: 'critical',
        onSwitch: () => void toggleJudge($),
        body: (
          <Box flexDirection="column">
            <Text dimColor={!judgeOn}>On fail</Text>
            <Box flexDirection="row" flexWrap="wrap" gap={1}>
              {MODES.map(m =>
                choice(`mode-${m}`, title(m), mode === m, judgeOn, () => void setJudgeMode($, m)),
              )}
            </Box>
            <Text dimColor={!judgeOn}>Judge</Text>
            <Box flexDirection="row" flexWrap="wrap" gap={1}>
              {JUDGES.map(m =>
                choice(`judge-${m}`, title(m), judge === m, judgeOn, () => void setJudgeModel($, m)),
              )}
            </Box>
            <Text dimColor>
              {totals.runs} runs · {totals.failed} failed
            </Text>
          </Box>
        ),
      })}
    </Box>
  )
}
