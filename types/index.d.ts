// Bản ghi một agent mà Maestro theo dõi trong session.
export type AgentRecord = {
  // Khóa nội bộ của bản ghi (có ngay khi spawn, trước khi biết agentId).
  key: string
  // Id engine cấp (AgentSpawnResult.agentId); chưa có khi spawn đang chờ.
  agentId?: string
  // subagentType / AgentInfo.type (vd "Explore").
  type: string
  description: string
  // Model agent chạy (id engine trả về, vd "claude-sonnet-5-5"); chưa có khi spawn đang chờ.
  model?: string
  // Effort của request gần nhất hoặc effort đặt cho agent ("high", "max" hoặc
  // một con số); không có nghĩa là theo effort của session.
  effort?: string
  // Agent đang làm gì: tóm tắt tiến độ mới nhất của engine (AgentInfo.label), một dòng.
  label?: string
  // Mốc theo $.clock.now(), tính bằng ms.
  startedAt: number
  // Có giá trị khi agent đã xong.
  endedAt?: number
  // Agent kết thúc vì lỗi: failed/killed, hoặc lượt cuối error/aborted/refusal.
  isError?: boolean
  // Có giá trị khi agent bị trả về làm lại (SubagentStop chặn) và chưa dừng lại:
  // mốc gần nhất còn thấy nó làm việc.
  retryingSince?: number
}

// Họ model của cổng Orchestrate.
export type ModelFamily = 'haiku' | 'sonnet' | 'opus'

export type JudgeMode = 'shadow' | 'enforce'
export type JudgeModel = 'sonnet' | 'opus'
export type JudgeClaim = { ok: boolean; text: string }

// Phán quyết mới nhất của trọng tài cho một agent.
export type JudgeRecord = {
  agentId: string
  // Lời gọi tool Agent đã giao việc cho agent này.
  tool_use_id: string
  status: 'judging' | 'pass' | 'fail' | 'error'
  model: JudgeModel
  // Khẳng định không có căn cứ đứng trước.
  claims: JudgeClaim[]
  // Số lần đã trả agent về làm lại.
  retries: number
  // true: lần chấm này trả agent về; false: chỉ ghi lại.
  isReturned: boolean
}

// Một agent do session chính giao qua tool Agent.
export type Delegation = { agentId: string; toolUseId: string; task: string }

// Session chính. Mốc theo $.clock.now(), tính bằng ms.
export type MainSession = {
  isRunning: boolean
  startedAt?: number
  turnStartedAt?: number
  lastDurationMs?: number
  // Prompt gần nhất của người dùng, một dòng.
  task?: string
  model?: string
  effort?: string
}

declare module 'claude-code' {
  interface PluginState {
    maestro: {
      agents: Shaped<AgentRecord[]>
      isAgentsOpen: boolean
      // Mốc của lần cập nhật mỗi giây gần nhất; chỉ để vẽ lại banner.
      agentsTick: number
      // Công tắc Orchestrate của session (cũng là công tắc của cổng model).
      isOrchestrateOn: boolean
      // Model được phép giao việc.
      gateModels: Record<ModelFamily, boolean>
      // Số subagent đã giao trong lúc cổng bật.
      gateDelegated: number
      // Công tắc Critical thinking (trọng tài kiểm báo cáo sub agent): mặc định bật.
      isJudgeOn: boolean
      judgeMode: JudgeMode
      judgeModel: JudgeModel
      judgeVerdicts: Shaped<JudgeRecord[]>
      judgeTotals: { runs: number; failed: number }
      delegations: Shaped<Delegation[]>
      mainSession: Shaped<MainSession>
      // Công tắc Auto review PR: bật thì mỗi PR Claude tạo được review ngay.
      isAutoReviewOn: boolean
      // URL các PR đã gắn yêu cầu review trong session (mới nhất cuối).
      reviewedPrs: string[]
      // Tab đang chọn của panel Maestro.
      paneTab: 'tools' | 'agents'
      // Mục đang mở ở tab Tools ('' là không mục nào).
      openTool: 'gate' | 'judge' | ''
      // Dòng đang mở chi tiết ở tab Agents: key bản ghi, 'main', hoặc ''.
      openRow: string
      // tool_use_id của các phán quyết đang mở trong transcript.
      openVerdicts: string[]
    }
  }
}
