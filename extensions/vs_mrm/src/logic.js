// @ts-check
'use strict';

// Pure logic, free of VS Code APIs, so it can be unit-tested with `node --test`.

const DEFAULT_SOURCE = 'origin/develop';

/** @typedef {{ ahead: number, behind: number }} AheadBehind */
/** @typedef {'normal' | 'detached' | 'merging' | 'rebasing' | 'other'} RepoState */
/** @typedef {'info' | 'ok' | 'warning' | 'error' | 'busy'} Severity */
/** @typedef {{ text: string, severity: Severity, canMerge: boolean, canAbort: boolean }} RowStatus */
/**
 * @typedef {object} RepoSnapshot
 * @property {RepoState} state
 * @property {string | undefined} source
 * @property {boolean} sourceExists
 * @property {AheadBehind | undefined} counts
 * @property {number} changedFiles
 * @property {number} conflicts
 */

/**
 * @param {string} text
 * @param {Severity} severity
 * @param {boolean} [canMerge]
 * @param {boolean} [canAbort]
 * @returns {RowStatus}
 */
function status(text, severity, canMerge = false, canAbort = false) {
  return { text, severity, canMerge, canAbort };
}

const LOADING = status('Checking…', 'busy');
const MERGING = status('Merging…', 'busy');

/**
 * Parses `git rev-list --left-right --count HEAD...<source>`, which prints "<ahead>\t<behind>".
 * @param {string} output
 * @returns {AheadBehind | undefined}
 */
function parseLeftRightCount(output) {
  const parts = output.trim().split(/\s+/);
  if (parts.length !== 2 || !parts.every((p) => /^\d+$/.test(p))) return undefined;
  return { ahead: Number(parts[0]), behind: Number(parts[1]) };
}

const UNMERGED = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);

/**
 * Reads `git status --porcelain --untracked-files=no`.
 * @param {string} porcelain
 * @returns {{ changedFiles: number, conflicts: number }}
 */
function parsePorcelain(porcelain) {
  const lines = porcelain.split('\n').filter((l) => l.trim() !== '');
  return { changedFiles: lines.length, conflicts: lines.filter((l) => UNMERGED.has(l.slice(0, 2))).length };
}

/**
 * Splits `git for-each-ref --format=%(refname) refs/heads refs/remotes` into short branch names.
 * @param {string} output
 * @returns {{ local: string[], remote: string[] }}
 */
function parseRefs(output) {
  /** @type {string[]} */ const local = [];
  /** @type {string[]} */ const remote = [];
  for (const line of output.split('\n').map((l) => l.trim())) {
    if (line.startsWith('refs/heads/')) local.push(line.slice('refs/heads/'.length));
    else if (line.startsWith('refs/remotes/')) {
      const name = line.slice('refs/remotes/'.length);
      if (name.includes('/') && !name.endsWith('/HEAD')) remote.push(name);
    }
  }
  return { local, remote };
}

/**
 * @param {AheadBehind | undefined} counts
 * @returns {string}
 */
function formatAheadBehind(counts) {
  return counts ? `↓${counts.behind}   ↑${counts.ahead}` : '–';
}

/**
 * @param {number} count
 * @param {string} word
 */
function plural(count, word) {
  return count === 1 ? `1 ${word}` : `${count} ${word}s`;
}

/**
 * @param {RepoSnapshot} s
 * @returns {RowStatus}
 */
function statusFor(s) {
  if (s.state === 'detached') return status('Detached HEAD: check out a branch first', 'warning');
  if (s.state === 'merging') {
    return s.conflicts > 0
      ? status(`Merge in progress: ${plural(s.conflicts, 'conflicted file')} to resolve in Source Control, or abort`, 'warning', false, true)
      : status('Merge in progress: commit it in Source Control, or abort', 'warning', false, true);
  }
  if (s.state === 'rebasing') return status('Rebase in progress', 'warning');
  if (s.state === 'other') return status('Cherry-pick or revert in progress', 'warning');
  if (!s.source || s.source.trim() === '') return status('Choose a branch to merge from', 'info');
  if (!s.sourceExists) return status(`'${s.source}' not found: fetch, or pick another branch`, 'error');
  if (!s.counts) return status(`Couldn't compare with '${s.source}'`, 'error');
  if (s.counts.behind === 0) return status(`Up to date with '${s.source}'`, 'ok');
  if (s.changedFiles > 0) {
    return status(
      `${plural(s.counts.behind, 'commit')} to merge · ${plural(s.changedFiles, 'local change')}, stashed and re-applied`,
      'warning',
      true,
    );
  }
  return status(`${plural(s.counts.behind, 'commit')} to merge`, 'info', true);
}

/**
 * Branch choices for one repository: the preferred one first, then remote branches, then local ones.
 * @param {string[]} local
 * @param {string[]} remote
 * @param {string | undefined} preferred
 * @returns {string[]}
 */
function orderSources(local, remote, preferred) {
  const all = [...new Set([...[...remote].sort(), ...[...local].sort()])].filter((n) => !n.endsWith('/HEAD'));
  return preferred && all.includes(preferred) ? [preferred, ...all.filter((n) => n !== preferred)] : all;
}

/**
 * Picks the full ref to compare against. Local branches win over remote ones, as in `git merge <name>`.
 * @param {string} source
 * @param {{ local: string[], remote: string[] }} refs
 * @returns {string | undefined}
 */
function resolveSourceRef(source, refs) {
  if (refs.local.includes(source)) return `refs/heads/${source}`;
  if (refs.remote.includes(source)) return `refs/remotes/${source}`;
  return undefined;
}

/**
 * Turns git's merge output into a short, readable reason.
 * @param {string} stdout
 * @param {string} stderr
 * @returns {string}
 */
function summarizeGitError(stdout, stderr) {
  const lines = `${stderr}\n${stdout}`
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('hint:'));
  const important = lines.find((l) => /^(error|fatal|CONFLICT):?/.test(l));
  return important ?? lines[lines.length - 1] ?? 'git merge failed';
}

module.exports = {
  DEFAULT_SOURCE,
  LOADING,
  MERGING,
  status,
  parseLeftRightCount,
  parsePorcelain,
  parseRefs,
  formatAheadBehind,
  statusFor,
  orderSources,
  resolveSourceRef,
  summarizeGitError,
};
