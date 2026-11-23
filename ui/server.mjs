import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadState, pruneStaleAgents, updateState } from './state-store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_URI = 'ui://maestro/panel.html';
const MIME_TYPE = 'text/html;profile=mcp-app';

const htmlFile = process.env.MAESTRO_APP_HTML || path.join(__dirname, 'dist', 'app.html');

function readCurrentState() {
  return pruneStaleAgents(loadState()).state;
}

function summarizeState(state) {
  const running = state.agents.filter((a) => a.status === 'running').length;
  const done = state.agents.filter((a) => a.status === 'done').length;
  return [
    `Maestro Panel:`,
    `- Orchestrate: ${state.orchestrateEnabled ? 'Bật' : 'Tắt'}`,
    `- Critical thinking: ${state.criticalThinkingEnabled ? 'Bật' : 'Tắt'}`,
    `- Auto review PR: ${state.autoReviewEnabled ? 'Bật' : 'Tắt'}${state.lastReviewedPr ? ` (gần nhất: ${state.lastReviewedPr})` : ''}`,
    `- Agents: ${running} đang chạy, ${done} xong.`,
  ].join('\n');
}

// Phiên bản lấy từ package.json (do scripts/sync-version.mjs đồng bộ).
const { version } = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));

const server = new Server(
  { name: 'maestro-panel', version },
  { capabilities: { tools: {}, resources: {} } },
);

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: APP_URI,
      name: 'Maestro Panel',
      description: 'Giao diện theo dõi subagent thực thi trực tiếp và công tắc Maestro trong Antigravity',
      mimeType: MIME_TYPE,
      _meta: { ui: { prefersBorder: false } },
    },
  ],
}));

server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
  if (req.params.uri !== APP_URI) {
    throw new Error(`Unknown resource: ${req.params.uri}`);
  }
  const html = fs.existsSync(htmlFile)
    ? fs.readFileSync(htmlFile, 'utf8')
    : '<!doctype html><html><body><p>Maestro UI chưa được build. Hãy chạy <code>npm run build</code> trong thư mục <code>maestro/ui</code>.</p></body></html>';
  return {
    contents: [
      {
        uri: APP_URI,
        mimeType: MIME_TYPE,
        text: html,
        _meta: { ui: { prefersBorder: false } },
      },
    ],
  };
});

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'open_panel',
      title: 'Maestro',
      description: 'Mở bảng điều khiển Maestro (công tắc Orchestrate, Critical thinking, Auto review PR và danh sách subagent đang chạy).',
      inputSchema: {
        type: 'object',
        properties: {
          tab: {
            type: 'string',
            enum: ['agents', 'tools'],
            description: 'Tab mặc định muốn mở (agents hoặc tools).',
          },
        },
      },
      _meta: {
        ui: { resourceUri: APP_URI },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'Maestro' },
            { type: 'global', title: 'Maestro' },
          ],
        },
      },
    },
    {
      name: 'get_state',
      title: 'Đọc trạng thái Maestro',
      description: 'Đọc trạng thái hiện tại của Maestro (công tắc và danh sách subagent đang chạy).',
      inputSchema: {
        type: 'object',
        properties: {},
      },
      _meta: {
        ui: { visibility: ['model', 'app'] },
      },
    },
    {
      name: 'set_toggles',
      title: 'Cập nhật công tắc Maestro',
      description: 'Lưu trạng thái bật/tắt Orchestrate, Critical thinking và Auto review PR từ giao diện.',
      inputSchema: {
        type: 'object',
        properties: {
          orchestrateEnabled: { type: 'boolean' },
          criticalThinkingEnabled: { type: 'boolean' },
          autoReviewEnabled: { type: 'boolean' },
        },
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const name = req.params.name;
  const args = req.params.arguments ?? {};

  if (name === 'open_panel') {
    const state = readCurrentState();
    const structured =
      args.tab === 'agents' || args.tab === 'tools'
        ? { ...state, activeTab: args.tab }
        : { ...state };
    return {
      content: [{ type: 'text', text: summarizeState(state) }],
      structuredContent: structured,
    };
  }

  if (name === 'get_state') {
    const state = readCurrentState();
    return {
      content: [{ type: 'text', text: summarizeState(state) }],
      structuredContent: state,
    };
  }

  if (name === 'set_toggles') {
    const saved = updateState((state) => {
      let changed = false;
      if (typeof args.orchestrateEnabled === 'boolean' && state.orchestrateEnabled !== args.orchestrateEnabled) {
        state.orchestrateEnabled = args.orchestrateEnabled;
        changed = true;
      }
      if (
        typeof args.criticalThinkingEnabled === 'boolean' &&
        state.criticalThinkingEnabled !== args.criticalThinkingEnabled
      ) {
        state.criticalThinkingEnabled = args.criticalThinkingEnabled;
        changed = true;
      }
      if (typeof args.autoReviewEnabled === 'boolean' && state.autoReviewEnabled !== args.autoReviewEnabled) {
        state.autoReviewEnabled = args.autoReviewEnabled;
        changed = true;
      }
      return changed;
    });
    const pruned = pruneStaleAgents(saved).state;
    return {
      content: [{ type: 'text', text: summarizeState(pruned) }],
      structuredContent: pruned,
    };
  }

  throw new Error(`Unknown tool: ${name}`);
});

const transport = new StdioServerTransport();
await server.connect(transport);
