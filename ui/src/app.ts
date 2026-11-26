import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

interface AgentEntry {
  id: string;
  parentId?: string;
  title: string;
  modelName: string;
  status: 'running' | 'done';
  startedAt: number;
  endedAt?: number;
  updatedAt?: number;
}

interface MaestroState {
  orchestrateEnabled: boolean;
  criticalThinkingEnabled: boolean;
  autoReviewEnabled: boolean;
  lastReviewedPr: string;
  agents: AgentEntry[];
  updatedAt?: number;
  activeTab: 'agents' | 'tools';
  canCallTools: boolean;
  statusNote: string;
}

// Do ui/build.mjs thay lúc build, từ ui/package.json.
declare const __MAESTRO_VERSION__: string;

const app = new App({ name: 'Maestro', version: __MAESTRO_VERSION__ }, {});

let state: MaestroState = {
  orchestrateEnabled: true,
  criticalThinkingEnabled: true,
  autoReviewEnabled: true,
  lastReviewedPr: '',
  agents: [],
  activeTab: 'agents',
  canCallTools: false,
  statusNote: '',
};
let toastMsg = '';
let isRefreshing = false;
let writeSeq = 0;
let pendingWrites = 0;
let lastRenderKey = '';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(total / 60);
  const sec = total % 60;
  return min === 0 ? `${total}s` : `${min}m ${sec < 10 ? '0' : ''}${sec}s`;
}

function formatDuration(startedAt: number, endedAt?: number, now = Date.now()): string {
  const end = typeof endedAt === 'number' ? endedAt : now;
  return formatElapsed(end - startedAt);
}

// Parse exact Antigravity modelName e.g.:
// "gemini-4-hydrogen-tiered-high" -> { modelLabel: "Gemini 4 Hydrogen", effortLabel: "High" }
// "gemini-4-neon-xhigh"           -> { modelLabel: "Gemini 4 Neon", effortLabel: "Extra High" }
// "gemini-4-argon-medium"         -> { modelLabel: "Gemini 4 Argon", effortLabel: "Medium" }
function parseModelName(rawName: string): { modelLabel: string; effortLabel: string } {
  const raw = (rawName || '').trim();
  const lower = raw.toLowerCase();
  if (!raw || lower === 'unknown' || lower === 'auto' || lower === 'default') {
    return { modelLabel: 'Đang nhận diện…', effortLabel: '—' };
  }
  if (lower === 'inherit') {
    return { modelLabel: 'Theo phiên', effortLabel: '—' };
  }

  const effMap: Record<string, string> = {
    xhigh: 'Extra High',
    high: 'High',
    medium: 'Medium',
    low: 'Low',
    minimal: 'Minimal',
  };

  let effortLabel = 'Mặc định';
  let base = raw;

  const effMatch = base.match(/-(xhigh|high|medium|low|minimal)$/i);
  if (effMatch) {
    effortLabel = effMap[effMatch[1].toLowerCase()] || effMatch[1];
    base = base.slice(0, -effMatch[0].length);
  }

  // Strip internal suffixes like "-tiered" or date stamps "-20250929"
  base = base.replace(/-tiered$/i, '').replace(/-\d{8}$/, '');

  // Format tokens nicely: "gemini-4-hydrogen" -> "Gemini 4 Hydrogen", "flash_lite" -> "Flash Lite"
  const modelLabel = base
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => (/^\d+(\.\d+)?$/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1)))
    .join(' ');

  return { modelLabel, effortLabel };
}

function applyStructured(raw: unknown, fromToolResult = false): void {
  if (!raw || typeof raw !== 'object') return;
  const d = raw as Partial<MaestroState>;
  state = {
    ...state,
    orchestrateEnabled: d.orchestrateEnabled ?? state.orchestrateEnabled,
    criticalThinkingEnabled: d.criticalThinkingEnabled ?? state.criticalThinkingEnabled,
    autoReviewEnabled: d.autoReviewEnabled ?? state.autoReviewEnabled,
    lastReviewedPr: typeof d.lastReviewedPr === 'string' ? d.lastReviewedPr : state.lastReviewedPr,
    agents: Array.isArray(d.agents) ? d.agents : state.agents,
    updatedAt: d.updatedAt ?? Date.now(),
    activeTab:
      fromToolResult && (d.activeTab === 'agents' || d.activeTab === 'tools')
        ? d.activeTab
        : state.activeTab,
  };
  render();
}

function showToast(msg: string): void {
  toastMsg = msg;
  render();
  setTimeout(() => {
    if (toastMsg === msg) {
      toastMsg = '';
      render();
    }
  }, 2400);
}

async function refreshState(): Promise<void> {
  if (!state.canCallTools || isRefreshing || pendingWrites > 0) return;
  isRefreshing = true;
  const seqBefore = writeSeq;
  try {
    const res = await app.callServerTool({ name: 'get_state', arguments: {} });
    if (writeSeq !== seqBefore || pendingWrites > 0) return;
    if (res?.structuredContent) applyStructured(res.structuredContent, false);
  } catch {
    // Ignore transient abort on view close/reload
  } finally {
    isRefreshing = false;
  }
}

async function updateToggles(args: Record<string, unknown>, feedback?: string): Promise<void> {
  if (!state.canCallTools) return;
  writeSeq++;
  pendingWrites++;
  const seqAtStart = writeSeq;
  try {
    const res = await app.callServerTool({ name: 'set_toggles', arguments: args });
    if (writeSeq === seqAtStart && res?.structuredContent) {
      applyStructured(res.structuredContent, false);
    }
    if (feedback) showToast(feedback);
  } catch {
    showToast('Không thể cập nhật trạng thái.');
  } finally {
    pendingWrites--;
  }
}

function computeRenderKey(s: MaestroState, now: number): string {
  const agentSig = s.agents
    .map((a) => {
      const dur = s.activeTab === 'agents' && a.status === 'running'
        ? formatDuration(a.startedAt, a.endedAt, now)
        : a.endedAt ?? '';
      return `${a.id}:${a.status}:${a.title}:${a.modelName}:${dur}`;
    })
    .join('|');
  return [
    s.activeTab,
    s.canCallTools ? '1' : '0',
    s.statusNote,
    toastMsg,
    s.orchestrateEnabled ? '1' : '0',
    s.criticalThinkingEnabled ? '1' : '0',
    s.autoReviewEnabled ? '1' : '0',
    s.lastReviewedPr,
    agentSig,
  ].join('||');
}

function renderAgents(now: number): string {
  const running = state.agents.filter((a) => a.status === 'running').reverse();

  if (running.length === 0) {
    return `
      <div class="empty">
        <p>Không có agent nào đang chạy.</p>
      </div>
    `;
  }

  const rows = running
    .map((a) => {
      const { modelLabel, effortLabel } = parseModelName(a.modelName);
      const duration = formatDuration(a.startedAt, a.endedAt, now);

      return `
        <div class="task-item">
          <div class="task-top">
            <div class="task-left">
              <span class="task-title" title="${escapeHtml(a.title)}">${escapeHtml(a.title)}</span>
            </div>
            <span class="badge running">
              <span class="dot pulse" style="margin-right:4px"></span>${escapeHtml(duration)}
            </span>
          </div>
          <div class="task-meta">
            <span><strong>${escapeHtml(modelLabel)}</strong> · Effort: <strong>${escapeHtml(effortLabel)}</strong></span>
            <span title="${escapeHtml(a.modelName)}">${escapeHtml(a.id.slice(0, 8))}</span>
          </div>
        </div>
      `;
    })
    .join('');

  return `<div class="task-list">${rows}</div>`;
}

function renderTools(): string {
  return `
    <div class="card">
      <div class="toggle-row">
        <div>
          <div class="toggle-title">Chế độ Orchestrate</div>
          <div class="toggle-desc">Master lập kế hoạch và chia task con cho model rẻ hơn.</div>
        </div>
        <label class="switch">
          <input type="checkbox" data-toggle="orchestrate" ${state.orchestrateEnabled ? 'checked' : ''} ${state.canCallTools ? '' : 'disabled'} />
          <span class="slider"></span>
        </label>
      </div>
      <div class="toggle-row">
        <div>
          <div class="toggle-title">Critical thinking</div>
          <div class="toggle-desc">Phản biện kế hoạch trước khi làm (giả định ẩn, pre-mortem).</div>
        </div>
        <label class="switch">
          <input type="checkbox" data-toggle="critical" ${state.criticalThinkingEnabled ? 'checked' : ''} ${state.canCallTools ? '' : 'disabled'} />
          <span class="slider"></span>
        </label>
      </div>
      <div class="toggle-row">
        <div>
          <div class="toggle-title">Auto review PR</div>
          <div class="toggle-desc">
            Mỗi PR tạo ra được review ngay bằng <code>/review-pr</code>.${
              state.lastReviewedPr ? ` Gần nhất: <strong>${escapeHtml(state.lastReviewedPr)}</strong>.` : ''
            }
          </div>
        </div>
        <label class="switch">
          <input type="checkbox" data-toggle="autoreview" ${state.autoReviewEnabled ? 'checked' : ''} ${state.canCallTools ? '' : 'disabled'} />
          <span class="slider"></span>
        </label>
      </div>
    </div>
  `;
}

function render(force = false): void {
  const root = document.getElementById('root');
  if (!root) return;

  const now = Date.now();
  const nextKey = computeRenderKey(state, now);
  if (!force && nextKey === lastRenderKey) return;
  lastRenderKey = nextKey;

  const runningCount = state.agents.filter((a) => a.status === 'running').length;
  const doneCount = state.agents.filter((a) => a.status === 'done').length;

  root.innerHTML = `
    <div class="header">
      <div class="brand">
        <span class="brand-title">Maestro</span>
        <span class="status-pill ${state.orchestrateEnabled ? 'on' : ''}">
          <span class="dot ${runningCount > 0 ? 'pulse' : ''}"></span>
          ${state.orchestrateEnabled ? 'Orchestrate: Bật' : 'Orchestrate: Tắt'}
        </span>
      </div>
      <div class="header-right">
        <span>${runningCount} đang chạy · ${doneCount} xong</span>
        ${state.canCallTools ? `<button class="icon-btn" data-action="refresh" title="Làm mới">↻</button>` : ''}
      </div>
    </div>

    ${state.statusNote ? `<div class="status-note">${escapeHtml(state.statusNote)}</div>` : ''}

    <div class="tabs">
      <div class="tab-list">
        <button class="tab-btn ${state.activeTab === 'agents' ? 'active' : ''}" data-tab="agents">
          Agents${runningCount > 0 ? ` (${runningCount})` : ''}
        </button>
        <button class="tab-btn ${state.activeTab === 'tools' ? 'active' : ''}" data-tab="tools">
          Tools
        </button>
      </div>
      <div class="toast">${escapeHtml(toastMsg)}</div>
    </div>

    ${state.activeTab === 'agents' ? renderAgents(now) : renderTools()}
  `;

  root.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.tab;
      if (next === 'agents' || next === 'tools') {
        state.activeTab = next;
        render();
      }
    });
  });

  root.querySelector<HTMLInputElement>('[data-toggle="orchestrate"]')?.addEventListener('change', (e) => {
    const checked = (e.target as HTMLInputElement).checked;
    state.orchestrateEnabled = checked;
    render();
    void updateToggles({ orchestrateEnabled: checked }, checked ? 'Đã bật Orchestrate' : 'Đã tắt Orchestrate');
  });

  root.querySelector<HTMLInputElement>('[data-toggle="critical"]')?.addEventListener('change', (e) => {
    const checked = (e.target as HTMLInputElement).checked;
    state.criticalThinkingEnabled = checked;
    render();
    void updateToggles({ criticalThinkingEnabled: checked }, checked ? 'Đã bật Critical thinking' : 'Đã tắt Critical thinking');
  });

  root.querySelector<HTMLInputElement>('[data-toggle="autoreview"]')?.addEventListener('change', (e) => {
    const checked = (e.target as HTMLInputElement).checked;
    state.autoReviewEnabled = checked;
    render();
    void updateToggles({ autoReviewEnabled: checked }, checked ? 'Đã bật Auto review PR' : 'Đã tắt Auto review PR');
  });

  root.querySelector('[data-action="refresh"]')?.addEventListener('click', () => {
    void refreshState();
  });
}

// Register handlers BEFORE connect() so no host notification is missed.
app.ontoolinput = ({ arguments: args }) => {
  if (args && typeof args === 'object' && (args.tab === 'agents' || args.tab === 'tools')) {
    state.activeTab = args.tab;
  }
  render();
};

app.ontoolresult = (result) => {
  if (result?.structuredContent) {
    applyStructured(result.structuredContent, true);
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);
};

async function init(): Promise<void> {
  render(true);
  try {
    await app.connect();
  } catch {
    state.statusNote = 'Không thể kết nối với Maestro MCP host.';
    render(true);
    return;
  }

  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx?.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);

  const caps = app.getHostCapabilities();
  state.canCallTools = Boolean(caps?.serverTools);

  render();
  await refreshState();

  // Poll every 1.5s when visible so live subagents appear & vanish immediately.
  setInterval(() => {
    if (state.canCallTools && !document.hidden) {
      void refreshState();
    }
  }, 1500);
}

void init();
