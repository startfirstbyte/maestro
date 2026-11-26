import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadState, updateState } from './state-store.mjs';

const MAX_AGENTS = 50;
const MAX_SESSIONS = 50;
const MAX_PENDING_SPAWNS = 20;
const PENDING_SPAWN_TTL_MS = 60_000;
const TRANSCRIPT_CHUNK_BYTES = 16384;
const TRANSCRIPT_MAX_BYTES = 524288;
const TRANSCRIPT_TAIL_BYTES = 65536;
const TRANSCRIPT_HEAD_MAX_LINES = 15;
const PLACEHOLDER_TITLE = 'Đang khởi tạo subagent…';

const WEAK_MODEL_NAMES = new Set(['', 'unknown', 'auto', 'inherit', 'default']);
const TIER_ALIASES = new Set(['flash', 'flash_lite', 'flash-lite', 'pro', 'sonnet', 'haiku', 'opus']);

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

function modelRank(name) {
  const norm = typeof name === 'string' ? name.trim().toLowerCase() : '';
  if (!norm || WEAK_MODEL_NAMES.has(norm)) return 0;
  if (TIER_ALIASES.has(norm)) return 1;
  return 2;
}

export function pickModelName(incoming, existing) {
  const inc = typeof incoming === 'string' ? incoming.trim() : '';
  const ext = typeof existing === 'string' ? existing.trim() : '';
  const incRank = modelRank(inc);
  const extRank = modelRank(ext);
  if (incRank === 0 && extRank === 0) return 'unknown';
  if (incRank >= extRank) return inc;
  return ext;
}

export function extractPromptTitle(rawPrompt) {
  if (typeof rawPrompt !== 'string') return '';
  const firstLine =
    rawPrompt
      .split(/\r?\n/)
      .map((l) => l.replace(/^#+\s*/, '').trim())
      .find((l) => l.length > 0) || '';
  if (!firstLine) return '';
  return firstLine.length > 110 ? `${firstLine.slice(0, 107)}…` : firstLine;
}

export function buildAgentTitle(role, promptTitle, fallback = PLACEHOLDER_TITLE) {
  const cleanRole = typeof role === 'string' ? role.trim() : '';
  const cleanPrompt =
    typeof promptTitle === 'string' && promptTitle.trim() !== PLACEHOLDER_TITLE ? promptTitle.trim() : '';

  let combined = '';
  if (cleanRole && cleanPrompt) {
    combined = cleanPrompt.toLowerCase().startsWith(cleanRole.toLowerCase())
      ? cleanPrompt
      : `${cleanRole} — ${cleanPrompt}`;
  } else {
    combined = cleanRole || cleanPrompt;
  }

  if (!combined) {
    return fallback;
  }
  return combined.length > 130 ? `${combined.slice(0, 127)}…` : combined;
}

function parseSubagentSystemMessage(content) {
  if (typeof content !== 'string') return null;
  const match = content.match(
    /\[Message\][^\n]*?\bsender=([^\s]+)[^\n]*?\bcontent=([\s\S]*?)(?:\n<\/SYSTEM_MESSAGE>|$)/,
  );
  if (!match) return null;
  const sender = match[1].trim();
  // Ignore background command notifications like "<conversationId>/task-7".
  if (!sender || sender.includes('/')) return null;
  const promptTitle = extractPromptTitle(match[2]) || 'Subagent task';
  return { parentId: sender, promptTitle };
}

function readHeadLines(filePath, maxLines = TRANSCRIPT_HEAD_MAX_LINES) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const lines = [];
    let leftover = Buffer.alloc(0);
    let totalRead = 0;
    const buf = Buffer.alloc(TRANSCRIPT_CHUNK_BYTES);

    while (totalRead < TRANSCRIPT_MAX_BYTES && lines.length < maxLines) {
      const toRead = Math.min(TRANSCRIPT_CHUNK_BYTES, TRANSCRIPT_MAX_BYTES - totalRead);
      const bytes = fs.readSync(fd, buf, 0, toRead, totalRead);
      if (bytes <= 0) break;
      totalRead += bytes;

      const combined = leftover.length > 0 ? Buffer.concat([leftover, buf.subarray(0, bytes)]) : buf.subarray(0, bytes);
      let start = 0;
      while (lines.length < maxLines) {
        const nlIndex = combined.indexOf(0x0a, start);
        if (nlIndex < 0) break;
        lines.push(combined.subarray(start, nlIndex).toString('utf8').replace(/\r$/, ''));
        start = nlIndex + 1;
      }
      leftover = start < combined.length ? Buffer.from(combined.subarray(start)) : Buffer.alloc(0);
    }

    if (lines.length < maxLines && leftover.length > 0) {
      lines.push(leftover.toString('utf8').replace(/\r$/, ''));
    }
    return lines;
  } finally {
    fs.closeSync(fd);
  }
}

function readTranscriptTail(filePath, maxBytes = TRANSCRIPT_TAIL_BYTES) {
  if (!filePath || !fs.existsSync(filePath)) return '';
  const fd = fs.openSync(filePath, 'r');
  try {
    const stat = fs.fstatSync(fd);
    if (stat.size <= 0) return '';
    const toRead = Math.min(stat.size, maxBytes);
    const offset = stat.size - toRead;
    const buf = Buffer.alloc(toRead);
    const bytes = fs.readSync(fd, buf, 0, toRead, offset);
    if (bytes <= 0) return '';
    const text = buf.subarray(0, bytes).toString('utf8');
    if (offset > 0) {
      const firstNl = text.indexOf('\n');
      return firstNl >= 0 ? text.slice(firstNl + 1) : text;
    }
    return text;
  } finally {
    fs.closeSync(fd);
  }
}

export function readTranscriptStepContent(transcriptPath, stepIdx) {
  try {
    const tail = readTranscriptTail(transcriptPath);
    if (!tail) return '';
    const lines = tail.split(/\r?\n/).filter(Boolean);

    if (typeof stepIdx === 'number' && Number.isFinite(stepIdx)) {
      for (let i = lines.length - 1; i >= 0; i--) {
        try {
          const step = JSON.parse(lines[i]);
          if (step && step.step_index === stepIdx && typeof step.content === 'string') {
            return step.content;
          }
        } catch {
          // Ignore malformed/partial lines.
        }
      }
      // Strict match when stepIdx is given so parallel tool calls never cross-bind.
      return '';
    }

    // Fallback only when host omitted stepIdx.
    for (let i = lines.length - 1; i >= Math.max(0, lines.length - 6); i--) {
      try {
        const step = JSON.parse(lines[i]);
        if (step && step.type === 'GENERIC' && typeof step.content === 'string') {
          return step.content;
        }
      } catch {
        // Ignore malformed/partial lines.
      }
    }
    return '';
  } catch {
    return '';
  }
}

/**
 * Inspect the head of a transcript (skipping hook-injected SYSTEM_SDK steps)
 * and classify the conversation as:
 * - { kind: 'main' }
 * - { kind: 'subagent', parentId, promptTitle, title }
 * - { kind: 'subagent-init' } (empty/pre-message subagent on invocation #1)
 * - { kind: 'unknown' }
 */
export function classifyConversation(transcriptPath, lastUserInput = '') {
  const hasExplicitUserInput = typeof lastUserInput === 'string' && lastUserInput.trim().length > 0;

  if (!transcriptPath || !fs.existsSync(transcriptPath)) {
    return hasExplicitUserInput ? { kind: 'main' } : { kind: 'subagent-init' };
  }

  let lines = [];
  try {
    lines = readHeadLines(transcriptPath);
  } catch {
    return hasExplicitUserInput ? { kind: 'main' } : { kind: 'unknown' };
  }

  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  if (nonEmpty.length === 0) {
    return hasExplicitUserInput ? { kind: 'main' } : { kind: 'subagent-init' };
  }

  let sawModelTurn = false;
  for (const line of nonEmpty) {
    let step;
    try {
      step = JSON.parse(line);
    } catch {
      if (line.includes('"type":"USER_INPUT"') || line.includes('"source":"USER_EXPLICIT"')) {
        return { kind: 'main' };
      }
      continue;
    }

    if (!step || typeof step !== 'object') continue;

    if (step.type === 'USER_INPUT' || step.source === 'USER_EXPLICIT') {
      return { kind: 'main' };
    }

    if (step.type === 'SYSTEM_MESSAGE') {
      const sub = parseSubagentSystemMessage(step.content);
      if (sub) {
        return {
          kind: 'subagent',
          parentId: sub.parentId,
          promptTitle: sub.promptTitle,
          title: buildAgentTitle('', sub.promptTitle),
        };
      }
      continue;
    }

    if (step.type === 'PLANNER_RESPONSE' || step.source === 'MODEL') {
      sawModelTurn = true;
    }
  }

  if (hasExplicitUserInput) {
    return { kind: 'main' };
  }
  return sawModelTurn ? { kind: 'unknown' } : { kind: 'subagent-init' };
}

export function readSubagentMeta(transcriptPath) {
  const info = classifyConversation(transcriptPath, '');
  if (info.kind === 'subagent') {
    return { parentId: info.parentId, promptTitle: info.promptTitle, title: info.title };
  }
  return null;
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

function prunePendingSpawns(pendingSpawns, now) {
  if (!Array.isArray(pendingSpawns)) return [];
  return pendingSpawns
    .filter((s) => s && typeof s.createdAt === 'number' && now - s.createdAt <= PENDING_SPAWN_TTL_MS)
    .slice(-MAX_PENDING_SPAWNS);
}

function claimPendingSpawn(state, meta, now) {
  state.pendingSpawns = prunePendingSpawns(state.pendingSpawns, now);
  if (state.pendingSpawns.length === 0 || !meta?.promptTitle) return null;

  const idx = state.pendingSpawns.findIndex(
    (s) =>
      s.promptTitle === meta.promptTitle &&
      (!meta.parentId || !s.parentId || s.parentId === meta.parentId),
  );
  if (idx < 0) return null;

  const [claimed] = state.pendingSpawns.splice(idx, 1);
  return claimed || null;
}

function upsertRunningAgent(state, { id, parentId, role, promptTitle, modelName, now }) {
  const idx = state.agents.findIndex((a) => a.id === id);
  if (idx >= 0) {
    const prev = state.agents[idx];
    const nextRole = role || prev.role || '';
    const nextPromptTitle = promptTitle || prev.promptTitle || '';
    const fallbackTitle =
      prev.title && prev.title !== PLACEHOLDER_TITLE ? prev.title : PLACEHOLDER_TITLE;
    const nextAgent = {
      ...prev,
      parentId: parentId || prev.parentId,
      role: nextRole || undefined,
      promptTitle: nextPromptTitle || undefined,
      title: buildAgentTitle(nextRole, nextPromptTitle, fallbackTitle),
      modelName: pickModelName(modelName, prev.modelName),
      status: 'running',
      updatedAt: now,
    };
    delete nextAgent.endedAt;
    state.agents[idx] = nextAgent;
  } else {
    state.agents.push({
      id,
      ...(parentId ? { parentId } : {}),
      ...(role ? { role } : {}),
      ...(promptTitle ? { promptTitle } : {}),
      title: buildAgentTitle(role, promptTitle, PLACEHOLDER_TITLE),
      modelName: pickModelName(modelName, ''),
      status: 'running',
      startedAt: now,
      updatedAt: now,
    });
  }
  state.agents = trimAgents(state.agents);
  // Ensure subagent IDs never linger in main-session arrays.
  state.criticalInjectedSessions = state.criticalInjectedSessions.filter((sid) => sid !== id);
  state.orchestrateDisabledSessions = state.orchestrateDisabledSessions.filter((sid) => sid !== id);
}

function handleSessionStart(conversationId, transcriptPath, lastUserInput, storeOptions) {
  if (!conversationId) return;
  const info = classifyConversation(transcriptPath, lastUserInput);
  if (info.kind !== 'main') {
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
  }, storeOptions);
}

function handleMainPreInvocation(conversationId, storeOptions) {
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
  }, storeOptions);

  if (messages.length > 0) {
    return {
      injectSteps: [{ systemMessage: { systemMessage: messages.join('\n\n') } }],
    };
  }
  return {};
}

function getToolArgs(payload) {
  return payload.toolCall?.args ?? payload.toolInput ?? payload.tool_input ?? {};
}

function getToolResultText(payload, transcriptPath) {
  const direct = payload.toolResponse ?? payload.toolResult;
  const parts = [];
  if (typeof direct === 'string' && direct.length > 0) {
    parts.push(direct);
  } else if (direct && typeof direct === 'object') {
    parts.push(JSON.stringify(direct));
  }
  const fromTranscript = readTranscriptStepContent(transcriptPath, payload.stepIdx);
  if (fromTranscript) {
    parts.push(fromTranscript);
  }
  return parts.join('\n');
}

function handleInvokeSubagentPostToolUse(payload, parentId, transcriptPath, now, storeOptions) {
  if (payload.error) return;
  const args = getToolArgs(payload);
  const role = typeof args.Role === 'string' ? args.Role.trim() : '';
  const promptTitle = extractPromptTitle(typeof args.Prompt === 'string' ? args.Prompt : '');
  const modelHint = typeof args.Model === 'string' ? args.Model.trim() : '';

  const resultText = getToolResultText(payload, transcriptPath);
  const idMatch = resultText.match(/"conversationId"\s*:\s*"([0-9a-fA-F-]{36})"/);
  const childId = idMatch ? idMatch[1] : '';

  updateState((state) => {
    state.pendingSpawns = prunePendingSpawns(state.pendingSpawns, now);
    if (childId) {
      upsertRunningAgent(state, {
        id: childId,
        parentId,
        role,
        promptTitle,
        modelName: modelHint,
        now,
      });
      return true;
    }

    // Transcript step not flushed yet: queue spawn metadata briefly for PreInvocation to claim.
    state.pendingSpawns.push({
      parentId,
      role,
      promptTitle,
      modelName: modelHint,
      createdAt: now,
    });
    state.pendingSpawns = state.pendingSpawns.slice(-MAX_PENDING_SPAWNS);
    return true;
  }, storeOptions);
}

function handleManageSubagentsPostToolUse(payload, parentId, now, storeOptions) {
  if (payload.error) return;
  const args = getToolArgs(payload);
  const action = typeof args.Action === 'string' ? args.Action : '';
  if (action !== 'kill' && action !== 'kill_all') return;

  const targetIds =
    action === 'kill' && Array.isArray(args.ConversationIds)
      ? new Set(args.ConversationIds.filter((id) => typeof id === 'string'))
      : null;

  updateState((state) => {
    let changed = false;
    state.agents = state.agents.map((agent) => {
      if (!agent || agent.status !== 'running') return agent;
      const shouldKill =
        action === 'kill_all'
          ? !parentId || !agent.parentId || agent.parentId === parentId
          : Boolean(targetIds && targetIds.has(agent.id));
      if (!shouldKill) return agent;
      changed = true;
      return {
        ...agent,
        status: 'done',
        endedAt: now,
        updatedAt: now,
      };
    });
    return changed;
  }, storeOptions);
}

function handleRunCommandPostToolUse(payload, transcriptPath, storeOptions) {
  const args = getToolArgs(payload);
  const commandText = args.CommandLine || args.command || '';

  if (typeof commandText !== 'string' || !/\bgh\s+pr\s+create\b/.test(commandText)) {
    return;
  }

  const resultText = getToolResultText(payload, transcriptPath) || JSON.stringify(payload);
  const prMatch = resultText.match(/https:\/\/github\.com\/[^\s"'\\]+\/pull\/\d+/);
  if (!prMatch) {
    return;
  }

  const prUrl = prMatch[0];
  const current = loadState(storeOptions);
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
  }, storeOptions);
}

function handlePostToolUse(payload, conversationId, transcriptPath, now, storeOptions) {
  const toolName = payload.toolCall?.name || payload.toolName || payload.tool_name || '';
  if (toolName === 'invoke_subagent') {
    handleInvokeSubagentPostToolUse(payload, conversationId, transcriptPath, now, storeOptions);
    return;
  }
  if (toolName === 'manage_subagents') {
    handleManageSubagentsPostToolUse(payload, conversationId, now, storeOptions);
    return;
  }
  handleRunCommandPostToolUse(payload, transcriptPath, storeOptions);
}

function unwrapTranscriptArg(val) {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === 'string') return parsed.trim();
    } catch {
      // Fall back to raw string.
    }
  }
  return trimmed;
}

export function lookupRoleFromParentTranscript(subTranscriptPath, subId, parentId, promptTitle) {
  if (!subTranscriptPath || !subId || !parentId || !promptTitle || !subTranscriptPath.includes(subId)) {
    return '';
  }
  const baseParentPath = subTranscriptPath.replace(subId, parentId);
  if (baseParentPath === subTranscriptPath) {
    return '';
  }
  const fullParentPath = baseParentPath.replace(/transcript\.jsonl$/i, 'transcript_full.jsonl');
  const candidates =
    fullParentPath !== baseParentPath ? [baseParentPath, fullParentPath] : [baseParentPath];

  for (const candidatePath of candidates) {
    if (!fs.existsSync(candidatePath)) continue;
    try {
      const tail = readTranscriptTail(candidatePath, 262144);
      if (!tail) continue;
      const lines = tail.split(/\r?\n/).filter(Boolean);
      for (let i = lines.length - 1; i >= 0; i--) {
        let step;
        try {
          step = JSON.parse(lines[i]);
        } catch {
          continue;
        }
        if (!step || !Array.isArray(step.tool_calls)) continue;
        for (const tc of step.tool_calls) {
          if (!tc || tc.name !== 'invoke_subagent' || !tc.args) continue;
          const role = unwrapTranscriptArg(tc.args.Role);
          const prompt = unwrapTranscriptArg(tc.args.Prompt);
          if (role && extractPromptTitle(prompt) === promptTitle) {
            return role;
          }
        }
      }
    } catch {
      // Ignore parent transcript read errors.
    }
  }
  return '';
}

function handlePreInvocation(payload, conversationId, transcriptPath, modelName, now, storeOptions) {
  const lastUserInput = typeof payload.lastUserInput === 'string' ? payload.lastUserInput : '';
  const current = loadState(storeOptions);
  const knownAgent = current.agents.find((a) => a.id === conversationId);
  const info = classifyConversation(transcriptPath, lastUserInput);

  if (knownAgent || info.kind === 'subagent' || info.kind === 'subagent-init') {
    const subMeta = info.kind === 'subagent' ? info : null;
    const parentRole =
      !knownAgent?.role && subMeta?.parentId && subMeta?.promptTitle
        ? lookupRoleFromParentTranscript(transcriptPath, conversationId, subMeta.parentId, subMeta.promptTitle)
        : '';

    updateState((state) => {
      const existing = state.agents.find((a) => a.id === conversationId);
      const claimed =
        !existing?.role && !parentRole && subMeta?.promptTitle
          ? claimPendingSpawn(state, subMeta, now)
          : null;

      upsertRunningAgent(state, {
        id: conversationId,
        parentId: subMeta?.parentId || claimed?.parentId,
        role: parentRole || claimed?.role,
        promptTitle: subMeta?.promptTitle || claimed?.promptTitle,
        modelName: modelName || claimed?.modelName,
        now,
      });
      return true;
    }, storeOptions);
    return {};
  }

  if (info.kind === 'main') {
    return handleMainPreInvocation(conversationId, storeOptions);
  }

  return {};
}

function handleStop(payload, conversationId, transcriptPath, modelName, now, storeOptions) {
  // Keep subagent marked running if it only paused its turn to wait on a background command.
  if (
    payload.fullyIdle === false &&
    !payload.error &&
    payload.terminationReason === 'NO_TOOL_CALL'
  ) {
    return;
  }

  const subMeta = readSubagentMeta(transcriptPath);
  const current = loadState(storeOptions);
  const knownAgent = current.agents.find((a) => a.id === conversationId);
  const parentRole =
    knownAgent?.status === 'running' && !knownAgent.role && subMeta?.parentId && subMeta?.promptTitle
      ? lookupRoleFromParentTranscript(transcriptPath, conversationId, subMeta.parentId, subMeta.promptTitle)
      : '';

  updateState((state) => {
    const idx = state.agents.findIndex((a) => a.id === conversationId);
    if (idx < 0 || state.agents[idx].status !== 'running') {
      return false;
    }
    const prev = state.agents[idx];
    const claimed =
      !prev.role && !parentRole && subMeta?.promptTitle
        ? claimPendingSpawn(state, subMeta, now)
        : null;
    const nextRole = prev.role || parentRole || claimed?.role || '';
    const nextPromptTitle = subMeta?.promptTitle || prev.promptTitle || claimed?.promptTitle || '';
    const fallbackTitle =
      prev.title && prev.title !== PLACEHOLDER_TITLE ? prev.title : 'Subagent task';

    state.agents[idx] = {
      ...prev,
      parentId: subMeta?.parentId || prev.parentId || claimed?.parentId,
      ...(nextRole ? { role: nextRole } : {}),
      ...(nextPromptTitle ? { promptTitle: nextPromptTitle } : {}),
      title: buildAgentTitle(nextRole, nextPromptTitle, fallbackTitle),
      modelName: pickModelName(modelName || claimed?.modelName, prev.modelName),
      status: 'done',
      endedAt: now,
      updatedAt: now,
    };
    return true;
  }, storeOptions);
}

export function processHookPayload(payload = {}, options = {}) {
  const event = payload.hookEventName || '';
  const conversationId = typeof payload.conversationId === 'string' ? payload.conversationId : '';
  const modelName = typeof payload.modelName === 'string' ? payload.modelName.trim() : '';
  const transcriptPath = typeof payload.transcriptPath === 'string' ? payload.transcriptPath : '';
  const lastUserInput = typeof payload.lastUserInput === 'string' ? payload.lastUserInput : '';
  const now = typeof options.now === 'number' ? options.now : Date.now();
  const storeOptions = options.dataDir ? { dataDir: options.dataDir } : {};

  try {
    if (event === 'SessionStart') {
      handleSessionStart(conversationId, transcriptPath, lastUserInput, storeOptions);
      return {};
    }
    if (event === 'PostToolUse') {
      handlePostToolUse(payload, conversationId, transcriptPath, now, storeOptions);
      return {};
    }
    if (conversationId) {
      if (event === 'PreInvocation') {
        return handlePreInvocation(payload, conversationId, transcriptPath, modelName, now, storeOptions);
      }
      if (event === 'Stop') {
        handleStop(payload, conversationId, transcriptPath, modelName, now, storeOptions);
        return {};
      }
    }
  } catch {
    // Never fail the agent loop from a telemetry hook.
  }
  return {};
}

const isMain =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const raw = await readStdin();
  let payload = {};
  try {
    payload = raw ? JSON.parse(raw) : {};
  } catch {
    payload = {};
  }

  const output = processHookPayload(payload);
  try {
    process.stdout.write(`${JSON.stringify(output)}\n`);
  } catch {
    process.stdout.write('{}\n');
  }
}
