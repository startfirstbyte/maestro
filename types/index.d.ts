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
}

declare module 'claude-code' {
  interface PluginState {
    maestro: {
      agents: Shaped<AgentRecord[]>
      isAgentsOpen: boolean
      // Mốc của lần cập nhật mỗi giây gần nhất; chỉ để vẽ lại banner.
      agentsTick: number
      // Công tắc Orchestrate của session: mỗi session mới bắt đầu là bật.
      isOrchestrateOn: boolean
      // Công tắc Critical thinking: mặc định tắt; bật thì Claude phản biện kế hoạch khi planning.
      isCriticalOn: boolean
      // Công tắc Auto review PR: bật thì mỗi PR Claude tạo được review ngay.
      isAutoReviewOn: boolean
      // URL các PR đã gắn yêu cầu review trong session (mới nhất cuối).
      reviewedPrs: string[]
      // Tab đang chọn của panel Maestro.
      paneTab: 'tools' | 'agents'
    }
  }
}
