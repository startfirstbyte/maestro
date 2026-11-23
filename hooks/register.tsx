import type { Register } from 'claude-code'

import { registerAgents } from './tools/agents'
import { registerMaestro } from './tools/maestro'
import { registerReview } from './tools/review'

// Maestro: mỗi công cụ là một file trong hooks/tools/, đăng ký ở đây.
export const register: Register = (on, options) => {
  registerMaestro(on)
  registerAgents(on)
  registerReview(on, options)
}
