import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { classifyConversation, pickModelName, processHookPayload, readSubagentMeta } from './hook.mjs';
import { loadState } from './state-store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const hookScript = path.join(__dirname, 'hook.mjs');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-hook-test-'));
}

function writeJsonl(filePath, steps) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${steps.map((s) => JSON.stringify(s)).join('\n')}\n`, 'utf8');
}

test('subagent PreInvocation #1 (empty transcript) is NOT treated as main session and is tracked immediately', () => {
  const dir = makeTempDir();
  try {
    const subId = '93982fe6-b6f5-4833-9f99-7d9c92296dfd';
    const parentId = 'ffdcbb8c-1de1-4125-a4de-6c1592771337';
    const subTranscript = path.join(dir, 'sub', 'transcript.jsonl');

    // Turn 1: transcript.jsonl does not exist yet when PreInvocation #1 fires.
    const out1 = processHookPayload(
      {
        hookEventName: 'PreInvocation',
        conversationId: subId,
        transcriptPath: subTranscript,
        modelName: 'gemini-4-hydrogen-tiered-high',
        lastUserInput: '',
      },
      { dataDir: dir, now: 1000 },
    );

    // Must NOT inject Critical Thinking into the subagent!
    assert.deepEqual(out1, {});

    let state = loadState({ dataDir: dir });
    assert.equal(state.criticalInjectedSessions.includes(subId), false);
    assert.equal(state.agents.length, 1);
    assert.equal(state.agents[0].id, subId);
    assert.equal(state.agents[0].status, 'running');
    assert.equal(state.agents[0].modelName, 'gemini-4-hydrogen-tiered-high');

    // Turn 2: transcript.jsonl now has [Message] sender=...
    writeJsonl(subTranscript, [
      {
        step_index: 0,
        source: 'SYSTEM',
        type: 'SYSTEM_MESSAGE',
        status: 'DONE',
        content: `<SYSTEM_MESSAGE>\n[Message] timestamp=2026-11-26T14:20:53Z sender=${parentId} priority=MESSAGE_PRIORITY_HIGH content=Analyze the root workspace and scripts.\nMore details here.\n</SYSTEM_MESSAGE>`,
      },
    ]);

    const out2 = processHookPayload(
      {
        hookEventName: 'PreInvocation',
        conversationId: subId,
        transcriptPath: subTranscript,
        modelName: 'gemini-4-hydrogen-tiered-high',
        lastUserInput: '',
      },
      { dataDir: dir, now: 2500 },
    );
    assert.deepEqual(out2, {});

    state = loadState({ dataDir: dir });
    assert.equal(state.agents[0].parentId, parentId);
    assert.equal(state.agents[0].title, 'Analyze the root workspace and scripts.');
    assert.equal(state.agents[0].status, 'running');

    // Stop while waiting on background command (fullyIdle: false) keeps running.
    processHookPayload(
      {
        hookEventName: 'Stop',
        conversationId: subId,
        transcriptPath: subTranscript,
        modelName: 'gemini-4-hydrogen-tiered-high',
        fullyIdle: false,
        terminationReason: 'NO_TOOL_CALL',
      },
      { dataDir: dir, now: 3000 },
    );
    assert.equal(loadState({ dataDir: dir }).agents[0].status, 'running');

    // Final Stop (fullyIdle: true) marks done.
    processHookPayload(
      {
        hookEventName: 'Stop',
        conversationId: subId,
        transcriptPath: subTranscript,
        modelName: 'gemini-4-hydrogen-tiered-high',
        fullyIdle: true,
        terminationReason: 'NO_TOOL_CALL',
      },
      { dataDir: dir, now: 5000 },
    );
    state = loadState({ dataDir: dir });
    assert.equal(state.agents[0].status, 'done');
    assert.equal(state.agents[0].endedAt, 5000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('readSubagentMeta skips SYSTEM_SDK hook-injected step_index 0 and detects [Message] on step_index 1', () => {
  const dir = makeTempDir();
  try {
    const parentId = 'ffdcbb8c-1de1-4125-a4de-6c1592771337';
    const subTranscript = path.join(dir, 'poisoned-sub.jsonl');
    writeJsonl(subTranscript, [
      {
        step_index: 0,
        source: 'SYSTEM_SDK',
        type: 'SYSTEM_MESSAGE',
        status: 'DONE',
        content:
          'The following is a <SYSTEM_MESSAGE>\n<SYSTEM_MESSAGE>\nThe following system message was injected by a PreInvocation hook:\n# Chế độ Critical thinking (Maestro)\n</SYSTEM_MESSAGE>',
      },
      {
        step_index: 1,
        source: 'SYSTEM',
        type: 'SYSTEM_MESSAGE',
        status: 'DONE',
        content: `<SYSTEM_MESSAGE>\n[Message] timestamp=2026-11-26T14:20:54Z sender=${parentId} priority=MESSAGE_PRIORITY_HIGH content=Analyze backend/ and common/\n</SYSTEM_MESSAGE>`,
      },
    ]);

    const meta = readSubagentMeta(subTranscript);
    assert.deepEqual(meta, {
      parentId,
      promptTitle: 'Analyze backend/ and common/',
      title: 'Analyze backend/ and common/',
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('main conversation with USER_INPUT and later subagent/task messages is always classified as main', () => {
  const dir = makeTempDir();
  try {
    const mainId = 'ffdcbb8c-1de1-4125-a4de-6c1592771337';
    const mainTranscript = path.join(dir, 'main.jsonl');
    writeJsonl(mainTranscript, [
      {
        step_index: 0,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        status: 'DONE',
        content: '<USER_REQUEST>\nTái cấu trúc source code\n</USER_REQUEST>',
      },
      {
        step_index: 1,
        source: 'SYSTEM',
        type: 'SYSTEM_MESSAGE',
        status: 'DONE',
        content:
          '<SYSTEM_MESSAGE>\n[Message] timestamp=2026-11-26T14:25:49Z sender=e76215b1-25df-4088-babc-a2a3b7c1d623 priority=MESSAGE_PRIORITY_HIGH content=Subagent report\n</SYSTEM_MESSAGE>',
      },
    ]);

    assert.deepEqual(classifyConversation(mainTranscript, ''), { kind: 'main' });

    const out = processHookPayload(
      {
        hookEventName: 'PreInvocation',
        conversationId: mainId,
        transcriptPath: mainTranscript,
        modelName: 'gemini-4-hydrogen-xhigh',
        lastUserInput: 'Tái cấu trúc source code',
      },
      { dataDir: dir, now: 1000 },
    );

    assert.equal(Array.isArray(out.injectSteps), true);
    assert.match(out.injectSteps[0].systemMessage.systemMessage, /Critical thinking/);
    assert.equal(loadState({ dataDir: dir }).agents.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('PostToolUse(invoke_subagent) records 4 parallel subagents with Role, upgrades modelName on PreInvocation, and handles manage_subagents kill', () => {
  const dir = makeTempDir();
  try {
    const parentId = 'ffdcbb8c-1de1-4125-a4de-6c1592771337';
    const parentTranscript = path.join(dir, 'parent.jsonl');
    const subs = [
      { id: '93982fe6-b6f5-4833-9f99-7d9c92296dfd', role: 'Infra and Tooling Researcher', prompt: 'Analyze root', stepIdx: 35 },
      { id: 'e76215b1-25df-4088-babc-a2a3b7c1d623', role: 'Backend and Common Researcher', prompt: 'Analyze backend/', stepIdx: 36 },
      { id: 'db14931b-9dce-4f8a-9523-34f3f1e2a850', role: 'Frontend and Wasm Researcher', prompt: 'Analyze frontend/', stepIdx: 37 },
      { id: 'be9b5df8-f8ca-41be-baf7-b36f4a304b7a', role: 'MCP and Plugins Researcher', prompt: 'Analyze mcp/', stepIdx: 38 },
    ];

    writeJsonl(
      parentTranscript,
      subs.map((s) => ({
        step_index: s.stepIdx,
        source: 'MODEL',
        type: 'GENERIC',
        status: 'DONE',
        content: `Created the following subagent:\n{\n  "conversationId":  "${s.id}"\n}`,
      })),
    );

    for (const s of subs) {
      processHookPayload(
        {
          hookEventName: 'PostToolUse',
          conversationId: parentId,
          transcriptPath: parentTranscript,
          stepIdx: s.stepIdx,
          toolCall: {
            name: 'invoke_subagent',
            args: {
              TypeName: 'research',
              Role: s.role,
              Prompt: s.prompt,
              Model: 'flash',
            },
          },
        },
        { dataDir: dir, now: 1000 + s.stepIdx },
      );
    }

    let state = loadState({ dataDir: dir });
    assert.equal(state.agents.filter((a) => a.status === 'running').length, 4);
    assert.equal(state.agents[0].title, 'Infra and Tooling Researcher — Analyze root');
    assert.equal(state.agents[0].modelName, 'flash');

    // Subagent #1 fires PreInvocation with concrete runtime modelName -> upgrades modelName while keeping Role title!
    processHookPayload(
      {
        hookEventName: 'PreInvocation',
        conversationId: subs[0].id,
        transcriptPath: path.join(dir, 'nonexistent.jsonl'),
        modelName: 'gemini-4-hydrogen-tiered-high',
        lastUserInput: '',
      },
      { dataDir: dir, now: 2000 },
    );

    state = loadState({ dataDir: dir });
    assert.equal(state.agents[0].modelName, 'gemini-4-hydrogen-tiered-high');
    assert.equal(state.agents[0].title, 'Infra and Tooling Researcher — Analyze root');

    // Parent kills subagent #2 via manage_subagents.
    processHookPayload(
      {
        hookEventName: 'PostToolUse',
        conversationId: parentId,
        transcriptPath: parentTranscript,
        toolCall: {
          name: 'manage_subagents',
          args: {
            Action: 'kill',
            ConversationIds: [subs[1].id],
          },
        },
      },
      { dataDir: dir, now: 3000 },
    );

    state = loadState({ dataDir: dir });
    assert.equal(state.agents.filter((a) => a.status === 'running').length, 3);
    assert.equal(state.agents.find((a) => a.id === subs[1].id).status, 'done');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('concurrent CLI hook processes preserve all 4 subagents without lost updates', async () => {
  const dir = makeTempDir();
  try {
    const parentId = '11111111-1111-4111-8111-111111111111';
    const ids = [
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    ];

    await Promise.all(
      ids.map(
        (id, i) =>
          new Promise((resolve, reject) => {
            const child = spawn(process.execPath, [hookScript], {
              env: { ...process.env, PLUGIN_DATA: dir },
              stdio: ['pipe', 'pipe', 'pipe'],
            });
            let stdout = '';
            child.stdout.on('data', (d) => {
              stdout += d.toString();
            });
            child.on('error', reject);
            child.on('close', (code) => {
              assert.equal(code, 0);
              assert.equal(stdout.trim(), '{}');
              resolve();
            });
            child.stdin.end(
              JSON.stringify({
                hookEventName: 'PostToolUse',
                conversationId: parentId,
                toolCall: {
                  name: 'invoke_subagent',
                  args: {
                    Role: `Worker ${i + 1}`,
                    Prompt: `Task ${i + 1}`,
                    Model: 'flash',
                  },
                },
                toolResponse: `Created the following subagent:\n{\n  "conversationId": "${id}"\n}`,
              }),
            );
          }),
      ),
    );

    const state = loadState({ dataDir: dir });
    assert.equal(state.agents.length, 4);
    for (const id of ids) {
      assert.equal(state.agents.some((a) => a.id === id && a.status === 'running'), true);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('pickModelName prefers concrete runtime model over tier alias or unknown/auto', () => {
  assert.equal(pickModelName('flash', ''), 'flash');
  assert.equal(pickModelName('gemini-4-hydrogen-tiered-high', 'flash'), 'gemini-4-hydrogen-tiered-high');
  assert.equal(pickModelName('flash', 'gemini-4-hydrogen-tiered-high'), 'gemini-4-hydrogen-tiered-high');
  assert.equal(pickModelName('auto', 'flash'), 'flash');
  assert.equal(pickModelName('auto', ''), 'unknown');
});

test('PreInvocation resolves Role from parent transcript even when PostToolUse did not fire', () => {
  const dir = makeTempDir();
  try {
    const parentId = 'ffdcbb8c-1de1-4125-a4de-6c1592771337';
    const subId = '93982fe6-b6f5-4833-9f99-7d9c92296dfd';
    const parentTranscript = path.join(dir, 'brain', parentId, '.system_generated', 'logs', 'transcript.jsonl');
    const subTranscript = path.join(dir, 'brain', subId, '.system_generated', 'logs', 'transcript.jsonl');

    writeJsonl(parentTranscript, [
      {
        step_index: 32,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        tool_calls: [
          {
            name: 'invoke_subagent',
            args: {
              Role: JSON.stringify('Infra and Tooling Researcher'),
              Prompt: JSON.stringify('Analyze the root workspace\n1. Inspect start.sh'),
              Model: JSON.stringify('flash'),
              TypeName: JSON.stringify('research'),
            },
          },
        ],
      },
    ]);

    writeJsonl(subTranscript, [
      {
        step_index: 0,
        source: 'SYSTEM',
        type: 'SYSTEM_MESSAGE',
        status: 'DONE',
        content: `<SYSTEM_MESSAGE>\n[Message] timestamp=2026-11-26T14:20:53Z sender=${parentId} priority=MESSAGE_PRIORITY_HIGH content=Analyze the root workspace\n1. Inspect start.sh\n</SYSTEM_MESSAGE>`,
      },
    ]);

    processHookPayload(
      {
        hookEventName: 'PreInvocation',
        conversationId: subId,
        transcriptPath: subTranscript,
        modelName: 'gemini-4-hydrogen-tiered-high',
        lastUserInput: '',
      },
      { dataDir: dir, now: 2000 },
    );

    const state = loadState({ dataDir: dir });
    assert.equal(state.agents.length, 1);
    assert.equal(state.agents[0].role, 'Infra and Tooling Researcher');
    assert.equal(state.agents[0].title, 'Infra and Tooling Researcher — Analyze the root workspace');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
