// @ts-check
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_SOURCE } from './logic.mjs';

/**
 * @typedef {{
 *   source: string,
 *   bypassHooks: boolean,
 *   bypassPushHooks: boolean,
 *   logRepo?: string,
 *   logScope?: 'CURRENT' | 'LOCAL' | 'REMOTE' | 'ALL',
 * }} WorkspacePrefs
 */

const DEFAULT_PREFS = /** @type {WorkspacePrefs} */ ({
  source: DEFAULT_SOURCE,
  bypassHooks: false,
  bypassPushHooks: false,
  logScope: 'ALL',
});

const RECENT_KEY = '__recent_workspaces__';

/**
 * @returns {string}
 */
export function stateFilePath() {
  const custom = process.env.MRM_STATE_DIR || process.env.ZED_MRM_STATE_DIR;
  const base = custom || path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'dev_mrm');
  return path.join(base, 'state.json');
}

/**
 * @returns {string | null}
 */
function legacyStateFilePath() {
  if (process.env.MRM_STATE_DIR || process.env.ZED_MRM_STATE_DIR) return null;
  const base = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'zed_mrm');
  return path.join(base, 'state.json');
}

/**
 * @returns {Record<string, any>}
 */
function readAll() {
  const file = stateFilePath();
  const legacy = legacyStateFilePath();
  const target = fs.existsSync(file) ? file : legacy && fs.existsSync(legacy) ? legacy : null;
  if (!target) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(target, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * @param {string} workspaceKey
 * @returns {WorkspacePrefs}
 */
export function loadPrefs(workspaceKey) {
  const all = readAll();
  const saved = all[workspaceKey];
  if (!saved || typeof saved !== 'object') return { ...DEFAULT_PREFS };
  return {
    source: typeof saved.source === 'string' && saved.source.trim() ? saved.source : DEFAULT_SOURCE,
    bypassHooks: Boolean(saved.bypassHooks),
    bypassPushHooks: Boolean(saved.bypassPushHooks),
    logRepo: typeof saved.logRepo === 'string' ? saved.logRepo : undefined,
    logScope: saved.logScope && ['CURRENT', 'LOCAL', 'REMOTE', 'ALL'].includes(saved.logScope) ? saved.logScope : 'ALL',
  };
}

/**
 * @param {string} workspaceKey
 * @param {Partial<WorkspacePrefs>} patch
 * @returns {WorkspacePrefs}
 */
export function savePrefs(workspaceKey, patch) {
  const file = stateFilePath();
  const all = readAll();
  const next = { ...loadPrefs(workspaceKey), ...patch };
  all[workspaceKey] = next;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(all, null, 2)}\n`, 'utf8');
  return next;
}

/**
 * @returns {string[][]}
 */
export function loadRecentWorkspaces() {
  const all = readAll();
  const raw = all[RECENT_KEY];
  return Array.isArray(raw) ? raw : [];
}

/**
 * @param {string[]} roots
 * @returns {string[][]}
 */
export function recordRecentWorkspace(roots) {
  if (!roots.length) return loadRecentWorkspaces();
  const file = stateFilePath();
  const all = readAll();
  /** @type {string[][]} */
  let list = Array.isArray(all[RECENT_KEY]) ? all[RECENT_KEY] : [];
  for (const folder of roots) {
    list = list.filter((entry) => !(entry.length === 1 && entry[0] === folder));
    list.unshift([folder]);
  }
  if (roots.length > 1) {
    const key = roots.join('\0');
    list = list.filter((entry) => entry.join('\0') !== key);
    list.unshift([...roots]);
  }
  list = list.slice(0, 20);
  all[RECENT_KEY] = list;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(all, null, 2)}\n`, 'utf8');
  return list;
}
