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

/**
 * @returns {string}
 */
export function stateFilePath() {
  const base = process.env.ZED_MRM_STATE_DIR || path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'zed_mrm');
  return path.join(base, 'state.json');
}

/**
 * @returns {Record<string, WorkspacePrefs>}
 */
function readAll() {
  const file = stateFilePath();
  try {
    if (!fs.existsSync(file)) return {};
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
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
