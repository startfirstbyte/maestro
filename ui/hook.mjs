import fs from 'node:fs';
import { loadState, updateState } from './state-store.mjs';

const MAX_AGENTS = 50;
const MAX_SESSIONS = 50;
const TRANSCRIPT_CHUNK_BYTES = 16384;
const TRANSCRIPT_MAX_BYTES = 524288;

const CRITICAL_SECTION = [
  '# Chế độ Critical thinking (Maestro)',
  'Người dùng đã bật Critical thinking. Khi bạn đang lập kế hoạch (plan mode, bước lập kế hoạch của skill orchestrate, hoặc chọn hướng làm cho yêu cầu nhiều bước hay có rủi ro), hãy phản biện chính bản nháp kế hoạch TRƯỚC khi trình bày cho người dùng hoặc bắt tay làm:',
  '1. Giả định ẩn: nêu 3–5 điều kế hoạch ngầm coi là đúng; đánh dấu điều dễ sai nhất và hậu quả nếu nó sai.',
  '2. Pre-mortem: giả sử kế hoạch hỏng, nêu 2–3 nguyên nhân gốc (edge case, phụ thuộc, chi phí ẩn, bước khó quay lại) và cách giảm thiểu.',
  '3. Phương án khác: ít nhất một hướng ngược lại, kèm lý do vẫn chọn hướng hiện tại (hoặc đổi hướng).',
  '4. Câu hỏi chặn: chỉ hỏi người dùng khi câu trả lời làm đổi kế hoạch; mỗi câu nói rõ trả lời thế nào thì chọn hướng nào.',
  'Mỗi ý phải gắn với yêu cầu đang làm (tên file, thành phần, luồng dữ liệu), không nêu rủi ro chung chung. Sửa kế hoạch theo phản biện rồi trình bày bản đã sửa kèm mục "Đã phản biện" 3–6 dòng. Nếu kế hoạch lớn, có thể giao một subagent chỉ đọc kế hoạch để phản biện độc lập.',
  'Câu hỏi ngắn, lỗi nhỏ hoặc việc chỉ vài lệnh thì bỏ qua, làm trực tiếp.',
].join('\n');

const CRITICAL_DISABLED_MSG =
  'Maestro: Người dùng đã tắt chế độ Critical thinking. Không cần thực hiện bước phản biện kế hoạch nữa trừ khi được yêu cầu trực tiếp.';

const ORCHESTRATE_DISABLED_MSG =
  'Maestro: Người dùng đang TẮT chế độ Orchestrate trong Maestro Panel. Hãy thực hiện trực tiếp yêu cầu mà không cần chia task cho subagent theo quy trình orchestrate (trừ khi người dùng yêu cầu rõ trong câu lệnh).';

const ORCHESTRATE_ENABLED_MSG =
  'Maestro: Người dùng đã BẬT lại chế độ Orchestrate trong Maestro Panel. Với yêu cầu nhiều bước, hãy áp dụng lại skill orchestrate.';

function readStdin() {
  if (process.stdin.readableEnded) {
    return Promise.resolve('');
  }
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', () => resolve(''));
  });
}

function readFirstLine(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const chunks = [];
    let totalRead = 0;
    const buf = Buffer.alloc(TRANSCRIPT_CHUNK_BYTES);
    while (totalRead < TRANSCRIPT_MAX_BYTES) {
      const toRead = Math.min(TRANSCRIPT_CHUNK_BYTES, TRANSCRIPT_MAX_BYTES - totalRead);
      const bytes = fs.readSync(fd, buf, 0, toRead, totalRead);
      if (bytes <= 0) break;
      const slice = buf.subarray(0, bytes);
      const nlIndex = slice.indexOf(0x0a);
      if (nlIndex >= 0) {
        chunks.push(Buffer.from(slice.subarray(0, nlIndex)));
        break;
      }
      chunks.push(Buffer.from(slice));
      totalRead += bytes;
    }
    return Buffer.concat(chunks).toString('utf8').replace(/\r$/, '');
  } finally {
    fs.closeSync(fd);
  }
}

function readSubagentMeta(transcriptPath) {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) return null;
  try {
    const firstLine = readFirstLine(transcriptPath);
    if (!firstLine) return null;
    const step0 = JSON.parse(firstLine);
    if (step0.type !== 'SYSTEM_MESSAGE' || typeof step0.content !== 'string') {
      return null;
    }
    const match = step0.content.match(
      /\[Message\][^\n]*?sender=([^\s]+)[^\n]*?content=([\s\S]*?)(?:\n<\/SYSTEM_MESSAGE>|$)/,
    );
    if (!match) return null;
    const parentId = match[1];
    const rawPrompt = match[2].trim();
    const firstPromptLine =
      rawPrompt
        .split(/\r?\n/)
        .map((l) => l.replace(/^#+\s*/, '').trim())
        .find((l) => l.length > 0) || 'Subagent task';
    const title = firstPromptLine.length > 110 ? `${firstPromptLine.slice(0, 107)}…` : firstPromptLine;
    return { parentId, title };
  } catch {
    return null;
  }
}

function trimAgents(agents) {
  if (agents.length <= MAX_AGENTS) return agents;
  let toRemove = agents.length - MAX_AGENTS;
  const trimmed = [];
  for (const agent of agents) {
    if (toRemove > 0 && agent.status !== 'running') {
      toRemove--;
      continue;
    }
    trimmed.push(agent);
  }
  return trimmed;
}

function handleSessionStart(conversationId, transcriptPath) {
  if (!conversationId || readSubagentMeta(transcriptPath) !== null) {
    return;
  }
  updateState((state) => {
    const hasCritical = state.criticalInjectedSessions.includes(conversationId);
    const hasOrchestrate = state.orchestrateDisabledSessions.includes(conversationId);
    if (!hasCritical && !hasOrchestrate) {
      return false;
    }
    state.criticalInjectedSessions = state.criticalInjectedSessions.filter((id) => id !== conversationId);
    state.orchestrateDisabledSessions = state.orchestrateDisabledSessions.filter((id) => id !== conversationId);
    return true;
  });
}

function handleSubagentPreInvocation(conversationId, sub, modelName, now) {
  updateState((state) => {
    const idx = state.agents.findIndex((a) => a.id === conversationId);
    if (idx >= 0) {
      const prev = state.agents[idx];
      const nextAgent = {
        ...prev,
        modelName: modelName || prev.modelName,
        title: prev.title || sub.title,
        status: 'running',
        updatedAt: now,
      };
      delete nextAgent.endedAt;
      state.agents[idx] = nextAgent;
    } else {
      state.agents.push({
        id: conversationId,
        parentId: sub.parentId,
        title: sub.title,
        modelName: modelName || 'unknown',
        status: 'running',
        startedAt: now,
        updatedAt: now,
      });
    }
    state.agents = trimAgents(state.agents);
    return true;
  });
}

function handleMainPreInvocation(conversationId) {
  const messages = [];
  updateState((state) => {
    let changed = false;

    if (state.orchestrateEnabled === false) {
      if (!state.orchestrateDisabledSessions.includes(conversationId)) {
        state.orchestrateDisabledSessions.push(conversationId);
        state.orchestrateDisabledSessions = state.orchestrateDisabledSessions.slice(-MAX_SESSIONS);
        messages.push(ORCHESTRATE_DISABLED_MSG);
        changed = true;
      }
    } else if (state.orchestrateDisabledSessions.includes(conversationId)) {
      state.orchestrateDisabledSessions = state.orchestrateDisabledSessions.filter((id) => id !== conversationId);
      messages.push(ORCHESTRATE_ENABLED_MSG);
      changed = true;
    }

    if (state.criticalThinkingEnabled === true) {
      if (!state.criticalInjectedSessions.includes(conversationId)) {
        state.criticalInjectedSessions.push(conversationId);
        state.criticalInjectedSessions = state.criticalInjectedSessions.slice(-MAX_SESSIONS);
        messages.push(CRITICAL_SECTION);
        changed = true;
      }
    } else if (state.criticalInjectedSessions.includes(conversationId)) {
      state.criticalInjectedSessions = state.criticalInjectedSessions.filter((id) => id !== conversationId);
      messages.push(CRITICAL_DISABLED_MSG);
      changed = true;
    }

    if (state.pendingReviewPr) {
      const prRef = state.pendingReviewPr;
      state.pendingReviewPr = '';
      changed = true;
      if (state.autoReviewEnabled === true) {
        messages.push(
          `Maestro: Phát hiện Pull Request vừa được tạo (${prRef}) và công tắc Auto review PR đang BẬT. Hãy đọc và thực hiện ngay skill review-pr cho ${prRef} trước khi trả lời người dùng (chỉ báo kết quả, không tự đăng comment).`,
        );
      } else {
        messages.push(
          `Maestro: Công tắc Auto review PR đang TẮT, không tự động chạy review-pr cho PR vừa tạo (${prRef}).`,
        );
      }
    }

    return changed;
  });

  if (messages.length > 0) {
    return {
      injectSteps: [{ systemMessage: { systemMessage: messages.join('\n\n') } }],
    };
  }
  return {};
}

function handlePostToolUse(payload) {
  const commandText =
    payload.toolCall?.args?.CommandLine ||
    payload.toolCall?.args?.command ||
    payload.toolInput?.CommandLine ||
    payload.toolInput?.command ||
    payload.tool_input?.CommandLine ||
    payload.tool_input?.command ||
    '';

  if (typeof commandText !== 'string' || !/\bgh\s+pr\s+create\b/.test(commandText)) {
    return;
  }

  const rawResult = payload.toolResponse ?? payload.toolResult ?? payload;
  const resultText = typeof rawResult === 'string' ? rawResult : JSON.stringify(rawResult);
  const prMatch = resultText.match(/https:\/\/github\.com\/[^\s"'\\]+\/pull\/\d+/);
  if (!prMatch) {
    return;
  }

  const prUrl = prMatch[0];
  const current = loadState();
  if (prUrl === current.lastReviewedPr) {
    return;
  }

  updateState((state) => {
    if (prUrl === state.lastReviewedPr) {
      return false;
    }
    state.lastReviewedPr = prUrl;
    state.pendingReviewPr = prUrl;
    return true;
  });
}

function handleStop(conversationId, modelName, now) {
  updateState((state) => {
    const idx = state.agents.findIndex((a) => a.id === conversationId);
    if (idx < 0 || state.agents[idx].status !== 'running') {
      return false;
    }
    state.agents[idx] = {
      ...state.agents[idx],
      modelName: modelName || state.agents[idx].modelName,
      status: 'done',
      endedAt: now,
      updatedAt: now,
    };
    return true;
  });
}

const raw = await readStdin();
let payload = {};
try {
  payload = raw ? JSON.parse(raw) : {};
} catch {
  payload = {};
}

const event = payload.hookEventName || '';
const conversationId = typeof payload.conversationId === 'string' ? payload.conversationId : '';
const modelName = typeof payload.modelName === 'string' ? payload.modelName.trim() : '';
const transcriptPath = typeof payload.transcriptPath === 'string' ? payload.transcriptPath : '';
const now = Date.now();

let output = {};

try {
  if (event === 'SessionStart') {
    handleSessionStart(conversationId, transcriptPath);
  } else if (event === 'PostToolUse') {
    handlePostToolUse(payload);
  } else if (conversationId) {
    if (event === 'PreInvocation') {
      const sub = readSubagentMeta(transcriptPath);
      if (sub !== null) {
        handleSubagentPreInvocation(conversationId, sub, modelName, now);
      } else {
        output = handleMainPreInvocation(conversationId);
      }
    } else if (event === 'Stop') {
      handleStop(conversationId, modelName, now);
    }
  }
} catch {
  // Never fail the agent loop from a telemetry hook.
  output = {};
}

try {
  process.stdout.write(`${JSON.stringify(output)}\n`);
} catch {
  process.stdout.write('{}\n');
}
