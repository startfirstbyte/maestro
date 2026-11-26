import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA_DIR = path.join(__dirname, '.data');
const STALE_LOCK_MS = 3000;
const LOCK_SLEEP_MS = 20;
const LOCK_MAX_RETRIES = 200;
const RENAME_MAX_RETRIES = 5;

const sleepBuffer = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms) {
  Atomics.wait(sleepBuffer, 0, 0, ms);
}

function isValidDirValue(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return trimmed.length > 0 && !trimmed.startsWith('${');
}

/**
 * Resolve the persistent data directory from CLI args, PLUGIN_DATA env, or fallback.
 */
export function resolveDataDir(argv = process.argv, env = process.env, fallbackDir = DEFAULT_DATA_DIR) {
  const arg = Array.isArray(argv)
    ? argv.find((a) => typeof a === 'string' && a.startsWith('--data-dir='))
    : undefined;
  const argVal = arg ? arg.slice('--data-dir='.length) : '';
  if (isValidDirValue(argVal)) {
    return argVal.trim();
  }
  if (isValidDirValue(env?.PLUGIN_DATA)) {
    return env.PLUGIN_DATA.trim();
  }
  return fallbackDir;
}

export const DEFAULT_STATE = Object.freeze({
  orchestrateEnabled: true,
  criticalThinkingEnabled: true,
  autoReviewEnabled: true,
  criticalInjectedSessions: [],
  orchestrateDisabledSessions: [],
  lastReviewedPr: '',
  pendingReviewPr: '',
  pendingSpawns: [],
  agents: [],
  updatedAt: Date.now(),
});

/**
 * Normalize parsed state JSON into a complete, well-typed state object.
 */
export function normalizeState(parsed) {
  const src = parsed && typeof parsed === 'object' ? parsed : {};
  return {
    orchestrateEnabled:
      typeof src.orchestrateEnabled === 'boolean' ? src.orchestrateEnabled : DEFAULT_STATE.orchestrateEnabled,
    criticalThinkingEnabled:
      typeof src.criticalThinkingEnabled === 'boolean'
        ? src.criticalThinkingEnabled
        : DEFAULT_STATE.criticalThinkingEnabled,
    autoReviewEnabled:
      typeof src.autoReviewEnabled === 'boolean' ? src.autoReviewEnabled : DEFAULT_STATE.autoReviewEnabled,
    criticalInjectedSessions: Array.isArray(src.criticalInjectedSessions)
      ? src.criticalInjectedSessions.filter((id) => typeof id === 'string')
      : [],
    orchestrateDisabledSessions: Array.isArray(src.orchestrateDisabledSessions)
      ? src.orchestrateDisabledSessions.filter((id) => typeof id === 'string')
      : [],
    lastReviewedPr: typeof src.lastReviewedPr === 'string' ? src.lastReviewedPr : '',
    pendingReviewPr: typeof src.pendingReviewPr === 'string' ? src.pendingReviewPr : '',
    pendingSpawns: Array.isArray(src.pendingSpawns)
      ? src.pendingSpawns.filter((s) => s && typeof s === 'object').map((s) => ({ ...s }))
      : [],
    agents: Array.isArray(src.agents)
      ? src.agents.filter((a) => a && typeof a === 'object').map((a) => ({ ...a }))
      : [],
    updatedAt: typeof src.updatedAt === 'number' && Number.isFinite(src.updatedAt) ? src.updatedAt : Date.now(),
  };
}

/**
 * Mark stale running agents as done when they exceed staleMs without updates.
 */
export function pruneStaleAgents(state, staleMs = 30 * 60 * 1000) {
  const now = Date.now();
  let changed = false;
  const agents = (Array.isArray(state?.agents) ? state.agents : []).map((a) => {
    if (a && a.status === 'running') {
      const refTime = a.updatedAt ?? a.startedAt ?? state.updatedAt ?? 0;
      if (refTime > 0 && now - refTime > staleMs) {
        changed = true;
        return { ...a, status: 'done', endedAt: refTime + 1000 };
      }
    }
    return a;
  });
  return {
    state: changed ? { ...state, agents } : state,
    changed,
  };
}

function acquireLock(lockFile) {
  fs.mkdirSync(path.dirname(lockFile), { recursive: true });
  for (let attempt = 0; attempt < LOCK_MAX_RETRIES; attempt++) {
    try {
      const fd = fs.openSync(lockFile, 'wx');
      try {
        fs.writeFileSync(fd, `${process.pid}\n${Date.now()}\n`, 'utf8');
      } finally {
        fs.closeSync(fd);
      }
      return true;
    } catch (err) {
      if (err?.code === 'EEXIST') {
        try {
          const stat = fs.statSync(lockFile);
          if (Date.now() - stat.mtimeMs > STALE_LOCK_MS) {
            try {
              fs.unlinkSync(lockFile);
            } catch (unlinkErr) {
              if (unlinkErr?.code !== 'ENOENT') {
                sleepSync(LOCK_SLEEP_MS);
              }
            }
            continue;
          }
        } catch (statErr) {
          if (statErr?.code === 'ENOENT') {
            continue;
          }
        }
        sleepSync(LOCK_SLEEP_MS);
        continue;
      }
      sleepSync(LOCK_SLEEP_MS);
    }
  }
  return false;
}

function releaseLock(lockFile, acquired) {
  if (!acquired) return;
  try {
    fs.unlinkSync(lockFile);
  } catch {
    // Ignore cleanup errors (e.g. already removed).
  }
}

function saveStateUnlocked(dataDir, stateFile, state) {
  fs.mkdirSync(dataDir, { recursive: true });
  const nextState = { ...state, updatedAt: Date.now() };
  const json = JSON.stringify(nextState, null, 2);
  const tmpFile = `${stateFile}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpFile, json, 'utf8');

  let renamed = false;
  for (let attempt = 0; attempt < RENAME_MAX_RETRIES; attempt++) {
    try {
      fs.renameSync(tmpFile, stateFile);
      renamed = true;
      break;
    } catch (err) {
      if (
        err &&
        (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES') &&
        attempt < RENAME_MAX_RETRIES - 1
      ) {
        sleepSync(LOCK_SLEEP_MS);
        continue;
      }
      break;
    }
  }

  if (!renamed) {
    try {
      fs.writeFileSync(stateFile, json, 'utf8');
    } finally {
      try {
        if (fs.existsSync(tmpFile)) {
          fs.unlinkSync(tmpFile);
        }
      } catch {
        // Ignore temp file cleanup errors.
      }
    }
  }

  return nextState;
}

function readStateUnlocked(stateFile) {
  try {
    if (!fs.existsSync(stateFile)) {
      return normalizeState({});
    }
    const raw = fs.readFileSync(stateFile, 'utf8');
    return normalizeState(JSON.parse(raw));
  } catch {
    return normalizeState({});
  }
}

function getPaths(options = {}) {
  const dataDir = options.dataDir || resolveDataDir(options.argv, options.env, options.fallbackDir);
  return {
    dataDir,
    stateFile: path.join(dataDir, 'state.json'),
    lockFile: path.join(dataDir, 'state.json.lock'),
  };
}

/**
 * Load and normalize current Maestro state from disk.
 */
export function loadState(options = {}) {
  const { stateFile } = getPaths(options);
  return readStateUnlocked(stateFile);
}

/**
 * Atomically load, mutate, and save Maestro state under a file lock.
 * Returning `false` from `mutator` skips writing and returns the current state.
 */
export function updateState(mutator, options = {}) {
  const { dataDir, stateFile, lockFile } = getPaths(options);
  const acquired = acquireLock(lockFile);
  try {
    const state = readStateUnlocked(stateFile);
    const result = mutator(state);
    if (result === false) {
      return state;
    }
    const nextState = result && typeof result === 'object' ? result : state;
    return saveStateUnlocked(dataDir, stateFile, nextState);
  } finally {
    releaseLock(lockFile, acquired);
  }
}
