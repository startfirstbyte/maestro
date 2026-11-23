import { atom, read, update } from 'claude-code'
import type { CommandInfo, EngineInterface, On, PluginOptions } from 'claude-code'

// Auto review PR: mỗi lần Claude tạo PR (gh pr create qua Bash/PowerShell, hoặc
// một tool MCP tạo pull request), lấy URL của PR trong output rồi gắn một
// reminder sau kết quả tool, bảo Claude review PR đó ngay. Chỉ báo kết quả cho
// người dùng, không tự đăng comment lên PR.
//
// Skill dùng để review, theo thứ tự ưu tiên:
// 1. Option `reviewSkill` của mod (người dùng đặt trong cấu hình plugin).
// 2. Skill review riêng của project/user hoặc plugin khác: skill có chữ
//    "review" trong tên (của project/user trước, rồi của plugin).
// 3. Skill `code-review` có sẵn của Claude Code.

export const isAutoReviewOn = atom(
  { plugin: 'maestro', key: 'isAutoReviewOn' } as const,
  true,
)
// URL các PR đã gắn yêu cầu review trong session (mới nhất cuối), để không
// review lặp một PR.
export const reviewedPrs = atom({ plugin: 'maestro', key: 'reviewedPrs' } as const, [] as string[])

// Mức review của skill code-review (low|medium|high|xhigh); max/ultra chỉ khi
// người dùng tự yêu cầu.
export const REVIEW_LEVEL = 'medium'

const GH_PR_CREATE = /\bgh(\.exe)?\s+pr\s+create\b/
const MCP_CREATE_PR = /create_pull_request|create_pr\b|pull_request_create/i
// Chỉ nhận URL có dạng host/owner/repo/pull/<số> với ký tự an toàn: URL này được
// nhét vào reminder cho Claude, và output của tool (nhất là tool MCP) có thể do
// người khác viết.
const PR_URL = /https?:\/\/[A-Za-z0-9.-]+(?::\d+)?(?:\/[A-Za-z0-9._~-]+)+\/pull\/\d+/g

// Lệnh của tool shell, nếu đây là lần gọi Bash/PowerShell.
const commandOf = (e: { tool: string } & Record<string, unknown>) =>
  (e.tool === 'Bash' || e.tool === 'PowerShell') && typeof e.command === 'string'
    ? e.command
    : undefined

export const isCreatePrCall = (e: { tool: string } & Record<string, unknown>) => {
  const command = commandOf(e)
  if (command !== undefined) return GH_PR_CREATE.test(command)

  return e.tool.startsWith('mcp__') && MCP_CREATE_PR.test(e.tool)
}

// URL PR cuối cùng trong output (gh in URL ở dòng cuối).
export const prUrlOf = (text: string) => text.match(PR_URL)?.at(-1)

export const prNumberOf = (url: string) => url.match(/\/pull\/(\d+)/)?.[1]

export const DEFAULT_SKILL = 'code-review'

// Skill review sẽ dùng: `kind` nói nó từ đâu ra; `others` là các skill review
// khác của project tìm thấy, để Claude chọn nếu cái đầu không hợp.
export type ReviewSkill = {
  name: string
  kind: 'configured' | 'project' | 'default'
  others: string[]
}

// Skill có sẵn của Claude Code: không tính là skill review riêng của project.
const BUILTIN_REVIEWS = new Set([DEFAULT_SKILL, 'security-review', 'simplify'])

export function pickReviewSkill(
  commands: readonly Pick<CommandInfo, 'name' | 'source' | 'plugin'>[],
  configured: string,
): ReviewSkill {
  const name = configured.trim().replace(/^\//, '')
  if (name !== '') return { name, kind: 'configured', others: [] }

  const found = commands
    .filter(c => c.source === 'user' || c.source === 'plugin')
    .filter(c => c.plugin !== 'maestro' && !BUILTIN_REVIEWS.has(c.name))
    .filter(c => /review/i.test(c.name))
    // Của project/user trước plugin; trong cùng nhóm, tên có "pr"/"code" trước.
    .map(c => ({
      name: c.name,
      rank: (c.source === 'user' ? 0 : 2) + (/(^|[^a-z])pr([^a-z]|$)|pull|code/i.test(c.name) ? 0 : 1),
    }))
    .sort((a, b) => a.rank - b.rank)
    .map(c => c.name)
  const [first, ...others] = [...new Set(found)]

  return first === undefined
    ? { name: DEFAULT_SKILL, kind: 'default', others: [] }
    : { name: first, kind: 'project', others }
}

export const reviewReminder = (url: string, skill: ReviewSkill) => {
  const fallback = `skill \`${DEFAULT_SKILL}\` với args \`${REVIEW_LEVEL} ${url}\``
  const how =
    skill.kind === 'default'
      ? [
          `gọi tool Skill với ${fallback}. Không thêm --comment hay --fix (không đăng`,
          `comment, không sửa code) trừ khi người dùng đã yêu cầu.`,
        ]
      : [
          `gọi tool Skill với skill \`${skill.name}\` (skill review ${
            skill.kind === 'configured' ? 'người dùng chọn cho Maestro' : 'riêng của project'
          }), truyền PR ${url} theo cách skill đó nhận tham số.`,
          ...(skill.others.length > 0
            ? [
                `Còn các skill review khác: ${skill.others.map(n => `\`${n}\``).join(', ')};`,
                `nếu \`${skill.name}\` không phải để review PR/code thì dùng cái hợp hơn.`,
              ]
            : []),
          `Không đăng comment lên PR hay sửa code trừ khi skill đó hoặc người dùng yêu cầu.`,
          `Nếu không có skill đó, dùng ${fallback}.`,
        ]

  return [
    `Maestro (Auto review PR): vừa tạo PR ${url}.`,
    `Ngay bây giờ, trước khi trả lời người dùng, review PR này:`,
    ...how,
    `Nếu không có skill nào dùng được, tự review: đọc \`gh pr diff ${prNumberOf(url) ?? url}\``,
    `và tìm lỗi đúng đắn trong thay đổi.`,
    `Rồi báo ngắn gọn các phát hiện (hoặc "không thấy lỗi") cho người dùng.`,
  ].join('\n')
}

export async function toggleAutoReview($: EngineInterface) {
  const on = !(await read($, isAutoReviewOn))
  await update($, isAutoReviewOn, () => on)
  $.ui.toast(on ? 'Maestro: đã bật Auto review PR' : 'Maestro: đã tắt Auto review PR')
}

export const registerReview = (on: On, options: PluginOptions) => {
  const configured = typeof options.reviewSkill === 'string' ? options.reviewSkill : ''

  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    if (!isCreatePrCall(e)) return ran
    // Lệnh lỗi (vd PR đã tồn tại) hoặc bị chặn: không review.
    if (ran.deny !== undefined || ran.isError === true) return ran
    if (!(await read($, isAutoReviewOn))) return ran

    const url = prUrlOf(ran.text ?? (typeof ran.result === 'string' ? ran.result : JSON.stringify(ran.result ?? '')))
    if (url === undefined) return ran
    if ((await read($, reviewedPrs)).includes(url)) return ran

    await update($, reviewedPrs, list => [...list, url].slice(-20))
    $.ui.toast(`Maestro: tự động review PR #${prNumberOf(url) ?? ''}`)

    const skill = pickReviewSkill(await $.command.list(), configured)

    return { ...ran, context: [...(ran.context ?? []), reviewReminder(url, skill)] }
  }).catch(($, e, next) => next(e))
}
