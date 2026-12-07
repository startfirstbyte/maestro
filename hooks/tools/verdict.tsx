import { atom, read, update } from 'claude-code'
import type { On } from 'claude-code'

import { MAX_RETRIES } from './judge'

// Dòng phán quyết của trọng tài trong transcript: nằm dưới dòng của lời gọi tool
// Agent đã giao việc (khớp theo tool_use_id). Dòng của engine giữ nguyên.

// Trùng khóa, mặc định và shape với judge.ts (atom phải khai báo trong file đọc nó).
const judgeVerdicts = atom({ plugin: 'maestro', key: 'judgeVerdicts' } as const, [], {
  shape: 'judge-1',
})
// tool_use_id của các phán quyết đang mở danh sách khẳng định.
const openVerdicts = atom({ plugin: 'maestro', key: 'openVerdicts' } as const, [] as string[])

export const registerVerdict = (on: On) => {
  on('ui.render', { component: 'ToolUse', props: { tool: 'Agent' } }, async ($, e, next) => {
    const id = e.props.tool_use_id
    // Đọc trước khi quyết định: có phán quyết sau này thì dòng được vẽ lại.
    const record = (await read($, judgeVerdicts)).findLast(r => r.tool_use_id === id)
    if (record === undefined) return next(e)

    const isDecided = record.status === 'pass' || record.status === 'fail'
    // Xem đầy đủ (ctrl+o, --verbose) thì mở sẵn: nơi đó có thể không bấm được.
    const isOpen =
      isDecided && ((await read($, openVerdicts)).includes(id) || e.props.isExpanded === true)
    const total = record.claims.length
    const unsupported = record.claims.filter(c => !c.ok).length
    const headline = {
      judging: 'Judging…',
      pass: `✓ Pass · ${total}/${total} claims`,
      fail: `✕ Fail · ${unsupported}/${total} claims unsupported`,
      error: 'Not judged',
    }[record.status]
    const color = record.status === 'pass' ? 'success' : record.status === 'fail' ? 'error' : undefined
    const { Box, Button, Text } = $.ui.resolve(e)

    return (
      <Box flexDirection="column">
        {await next(e)}
        <Box flexDirection="column" paddingLeft={2}>
          <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
            {isDecided ? (
              <Button
                key="verdict"
                label={headline}
                plain
                onPress={() =>
                  void update($, openVerdicts, list =>
                    list.includes(id) ? list.filter(i => i !== id) : [...list, id].slice(-50),
                  )
                }
              >
                <Text color={color}>{headline}</Text>
              </Button>
            ) : (
              <Text dimColor>{headline}</Text>
            )}
            <Text dimColor>
              Critical thinking · {record.model === 'opus' ? 'Opus' : 'Sonnet'}
              {isDecided ? (isOpen ? ' ▾' : ' ▸') : ''}
            </Text>
          </Box>
          {isOpen && (
            <Box flexDirection="column" paddingLeft={2}>
              {record.claims.map(claim => (
                <Box flexDirection="row" gap={1}>
                  <Text color={claim.ok ? 'success' : 'error'}>{claim.ok ? '✓' : '✕'}</Text>
                  <Box flexShrink={1}>
                    <Text wrap="wrap">{claim.text.replace(/\s+/g, ' ').trim()}</Text>
                  </Box>
                </Box>
              ))}
              {record.status === 'fail' && (
                <Text dimColor={!record.isReturned}>
                  {record.isReturned
                    ? `↩ Returned to sub agent · retry ${record.retries}/${MAX_RETRIES}`
                    : 'Logged · report passed through'}
                </Text>
              )}
            </Box>
          )}
        </Box>
      </Box>
    )
  }).catch(($, e, next) => next(e))
}
