// @ts-check

/**
 * Pure logic for Multi-Repo Merge (status, merge grouping, commit, push, log, patch).
 * Free of side effects and filesystem/process APIs so it can be unit-tested directly.
 */

export const DEFAULT_SOURCE = 'origin/develop';
export const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

const FIELD_SEP = '\u001f';
const RECORD_SEP = '\u001e';
const UNMERGED_CODES = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);
const TERMINAL_DIFFTOOLS = new Set([
  'vimdiff', 'vimdiff1', 'vimdiff2', 'vimdiff3',
  'nvimdiff', 'nvimdiff1', 'nvimdiff2', 'nvimdiff3',
  'emerge',
]);

/**
 * @typedef {'normal' | 'detached' | 'merging' | 'rebasing' | 'other'} RepoState
 * @typedef {'info' | 'ok' | 'warning' | 'error' | 'busy'} Severity
 * @typedef {{ ahead: number, behind: number }} AheadBehind
 * @typedef {{ tracked: number, untracked: number, total: number, conflicts: number }} LocalChanges
 * @typedef {{ text: string, severity: Severity, canMerge: boolean, canAbort: boolean }} RowStatus
 * @typedef {{ remote: string, remoteBranch: string, setUpstream: boolean, display: string }} PushTarget
 */

/**
 * @param {string} text
 * @param {Severity} severity
 * @param {boolean} [canMerge]
 * @param {boolean} [canAbort]
 * @returns {RowStatus}
 */
export function makeStatus(text, severity, canMerge = false, canAbort = false) {
  return { text, severity, canMerge, canAbort };
}

export const ROW_STATUS = {
  LOADING: makeStatus('Checking…', 'busy'),
  MERGING: makeStatus('Merging…', 'busy'),
  COMMITTING: makeStatus('Committing…', 'busy'),
  PUSHING: makeStatus('Pushing…', 'busy'),
};

/**
 * Parses `git rev-list --left-right --count HEAD...<source>`, which prints "<ahead>\t<behind>".
 * @param {string} output
 * @returns {AheadBehind | undefined}
 */
export function parseLeftRightCount(output) {
  const parts = output.trim().split(/\s+/);
  if (parts.length !== 2 || !parts.every((p) => /^\d+$/.test(p))) return undefined;
  return { ahead: Number(parts[0]), behind: Number(parts[1]) };
}

/**
 * @param {AheadBehind | undefined} counts
 * @returns {string}
 */
export function formatAheadBehind(counts) {
  return counts ? `↓${counts.behind}   ↑${counts.ahead}` : '–';
}

/**
 * Parses `git status --porcelain --untracked-files=normal`.
 * @param {string} porcelain
 * @returns {LocalChanges}
 */
export function parsePorcelain(porcelain) {
  const lines = porcelain.split(/\r?\n/).filter((l) => l.trim() !== '');
  let untracked = 0;
  let conflicts = 0;
  for (const line of lines) {
    if (line.startsWith('??')) untracked += 1;
    else if (UNMERGED_CODES.has(line.slice(0, 2))) conflicts += 1;
  }
  return {
    tracked: lines.length - untracked,
    untracked,
    total: lines.length,
    conflicts,
  };
}

/**
 * Splits `git for-each-ref --format=%(refname) refs/heads refs/remotes` into short branch names.
 * @param {string} output
 * @returns {{ local: string[], remote: string[] }}
 */
export function parseRefs(output) {
  /** @type {string[]} */
  const local = [];
  /** @type {string[]} */
  const remote = [];
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('refs/heads/')) {
      local.push(line.slice('refs/heads/'.length));
    } else if (line.startsWith('refs/remotes/')) {
      const name = line.slice('refs/remotes/'.length);
      if (name.includes('/') && !name.endsWith('/HEAD')) remote.push(name);
    }
  }
  return { local, remote };
}

/**
 * Branch choices for one repository: preferred first, then remote branches, then local branches.
 * @param {string[]} local
 * @param {string[]} remote
 * @param {string | undefined} preferred
 * @returns {string[]}
 */
export function orderSources(local, remote, preferred) {
  const all = [...new Set([...[...remote].sort(), ...[...local].sort()])].filter((n) => !n.endsWith('/HEAD'));
  if (preferred && all.includes(preferred)) {
    return [preferred, ...all.filter((n) => n !== preferred)];
  }
  return all;
}

/**
 * Picks the full ref to compare against. Local branches win over remote ones, as in `git merge <name>`.
 * @param {string} source
 * @param {{ local: string[], remote: string[] }} refs
 * @returns {string | undefined}
 */
export function resolveSourceRef(source, refs) {
  if (refs.local.includes(source)) return `refs/heads/${source}`;
  if (refs.remote.includes(source)) return `refs/remotes/${source}`;
  return undefined;
}

/**
 * @param {number} count
 * @param {string} word
 * @returns {string}
 */
function plural(count, word) {
  return count === 1 ? `1 ${word}` : `${count} ${word}s`;
}

/**
 * Computes human-readable row status matching ij_mrm & vs_mrm semantics.
 * @param {{
 *   state: RepoState,
 *   source: string | undefined,
 *   sourceExists: boolean,
 *   counts: AheadBehind | undefined,
 *   changedFiles: number,
 *   conflicts?: number,
 * }} snapshot
 * @returns {RowStatus}
 */
export function statusFor(snapshot) {
  const conflicts = snapshot.conflicts ?? 0;
  if (snapshot.state === 'detached') {
    return makeStatus('Detached HEAD: check out a branch first', 'warning');
  }
  if (snapshot.state === 'merging') {
    return conflicts > 0
      ? makeStatus(`Merge in progress: ${plural(conflicts, 'conflicted file')} to resolve, or abort`, 'warning', false, true)
      : makeStatus('Merge in progress: commit it, or abort', 'warning', false, true);
  }
  if (snapshot.state === 'rebasing') {
    return makeStatus('Rebase in progress', 'warning');
  }
  if (snapshot.state === 'other') {
    return makeStatus('Cherry-pick or revert in progress', 'warning');
  }
  if (!snapshot.source || snapshot.source.trim() === '') {
    return makeStatus('Choose a branch to merge from', 'info');
  }
  if (!snapshot.sourceExists) {
    return makeStatus(`'${snapshot.source}' not found: fetch, or pick another branch`, 'error');
  }
  if (!snapshot.counts) {
    return makeStatus(`Couldn't compare with '${snapshot.source}'`, 'error');
  }
  if (snapshot.counts.behind === 0) {
    return makeStatus(`Up to date with '${snapshot.source}'`, 'ok');
  }
  if (snapshot.changedFiles > 0) {
    return makeStatus(
      `${plural(snapshot.counts.behind, 'commit')} to merge · ${plural(snapshot.changedFiles, 'local change')}, stashed if needed`,
      'warning',
      true,
    );
  }
  return makeStatus(`${plural(snapshot.counts.behind, 'commit')} to merge`, 'info', true);
}

/**
 * Groups items by their trimmed non-empty merge source.
 * @template T
 * @param {T[]} items
 * @param {(item: T) => string | undefined} getSource
 * @returns {Map<string, T[]>}
 */
export function groupBySource(items, getSource) {
  /** @type {Map<string, T[]>} */
  const groups = new Map();
  for (const item of items) {
    const src = getSource(item)?.trim();
    if (!src) continue;
    const bucket = groups.get(src);
    if (bucket) bucket.push(item);
    else groups.set(src, [item]);
  }
  return groups;
}

/**
 * Turns git's output into a short, readable error line.
 * @param {string} stdout
 * @param {string} stderr
 * @param {number} [exitCode]
 * @returns {string}
 */
export function summarizeGitError(stdout, stderr, exitCode = 1) {
  const lines = `${stderr}\n${stdout}`
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('hint:') && l !== 'Done' && !l.startsWith('To '));
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (/^(fatal:|error:|husky|CONFLICT:?)/.test(lines[i])) return lines[i];
  }
  return lines[0] ?? `git exited with code ${exitCode}`;
}

// ---------------------------------------------------------------------------
// Commit logic
// ---------------------------------------------------------------------------

/**
 * @param {RepoState} state
 * @param {LocalChanges} changes
 * @returns {boolean}
 */
export function canCommit(state, changes) {
  return state === 'normal' && changes.total > 0;
}

/**
 * @param {LocalChanges} changes
 * @returns {string}
 */
export function commitButtonText(changes) {
  return changes.total > 0 ? `Commit (${changes.total})` : 'Commit';
}

/**
 * @param {string} [platform]
 * @returns {string}
 */
export function nullDevice(platform = process.platform) {
  return platform === 'win32' ? 'NUL' : '/dev/null';
}

/**
 * Builds the git invocations for staging selected/all files, checking staged diff, and committing.
 * @param {string} message
 * @param {boolean} bypassHooks
 * @param {string} [devNull]
 * @param {{ amend?: boolean, paths?: string[] }} [opts]
 */
export function commitPlan(message, bypassHooks, devNull = nullDevice(), opts = {}) {
  const config = bypassHooks ? ['-c', `core.hooksPath=${devNull}`] : [];
  /** @type {Record<string, string>} */
  const env = bypassHooks ? { HUSKY: '0' } : {};
  const commitArgs = [...config, 'commit'];
  if (bypassHooks) commitArgs.push('--no-verify');
  if (opts.amend) commitArgs.push('--amend');
  commitArgs.push('-m', message);
  const stageArgs = opts.paths && opts.paths.length > 0 ? ['add', '-A', '--', ...opts.paths] : ['add', '--all'];
  return {
    stage: { args: stageArgs, env: {} },
    checkStaged: { args: ['diff', '--cached', '--quiet'], env: {} },
    commit: { args: commitArgs, env },
  };
}

/**
 * Reads the hash from git's "[branch abc1234] subject" or "[main (root-commit) abc1234] subject" line.
 * @param {string} stdout
 * @returns {string | undefined}
 */
export function parseCommitHash(stdout) {
  for (const raw of stdout.split(/\r?\n/)) {
    const match = raw.trim().match(/^\[.*\s([0-9a-f]{7,40})]/);
    if (match) return match[1];
  }
  return undefined;
}

/**
 * @typedef {{ kind: 'committed', hash: string | undefined, summary: string }
 *   | { kind: 'nothing' }
 *   | { kind: 'failed', step: string, message: string, detail: string }} CommitOutcome
 */

/**
 * @param {CommitOutcome} outcome
 * @param {boolean} bypassHooks
 * @returns {RowStatus}
 */
export function commitStatus(outcome, bypassHooks) {
  if (outcome.kind === 'committed') {
    const prefix = outcome.hash ? `Committed ${outcome.hash}` : 'Committed';
    return makeStatus(`${prefix}: ${outcome.summary}`, 'ok');
  }
  if (outcome.kind === 'nothing') {
    return makeStatus('Nothing to commit', 'info');
  }
  const hint = outcome.step === 'commit' && !bypassHooks ? ' (if a hook rejected it, enable Bypass Git hooks)' : '';
  return makeStatus(`Commit failed: ${outcome.message}${hint}`, 'error');
}

/**
 * @param {Array<{ name: string, outcome: CommitOutcome }>} results
 * @returns {string}
 */
export function commitReport(results) {
  return results
    .map(({ name, outcome }) => {
      if (outcome.kind === 'committed') return `${name}: committed${outcome.hash ? ` ${outcome.hash}` : ''}`;
      if (outcome.kind === 'nothing') return `${name}: nothing to commit`;
      return `${name}: failed, ${outcome.message}`;
    })
    .join('\n');
}

/**
 * @param {Array<{ name: string, changes: LocalChanges }>} rows
 * @param {boolean} bypassHooks
 * @returns {string}
 */
export function commitSummary(rows, bypassHooks) {
  const lines = rows.map(({ name, changes }) => {
    const untracked = changes.untracked > 0 ? `, ${changes.untracked} untracked` : '';
    return `   ${name}  (${changes.total} change${changes.total === 1 ? '' : 's'}${untracked})`;
  });
  const hooks = bypassHooks ? 'Git hooks are skipped (--no-verify).' : 'Git hooks run as usual.';
  return `Stage all changes and commit them in:\n${lines.join('\n')}\n\n${hooks}`;
}

// ---------------------------------------------------------------------------
// Push logic
// ---------------------------------------------------------------------------

/**
 * Picks the push target. With an upstream we push to it. Without one we create the same-named branch
 * on "origin", or on the only remote when there is exactly one; with several and no origin we don't guess.
 * @param {string | undefined} branch
 * @param {string | undefined} upstreamRemote
 * @param {string | undefined} upstreamBranch
 * @param {string[]} remotes
 * @returns {PushTarget | undefined}
 */
export function pushTarget(branch, upstreamRemote, upstreamBranch, remotes) {
  if (!branch || branch.trim() === '') return undefined;
  if (upstreamRemote && upstreamRemote.trim() !== '' && upstreamBranch && upstreamBranch.trim() !== '') {
    return {
      remote: upstreamRemote,
      remoteBranch: upstreamBranch,
      setUpstream: false,
      display: `${upstreamRemote}/${upstreamBranch}`,
    };
  }
  const remote = remotes.includes('origin') ? 'origin' : remotes.length === 1 ? remotes[0] : undefined;
  if (!remote) return undefined;
  return {
    remote,
    remoteBranch: branch,
    setUpstream: true,
    display: `${remote}/${branch}`,
  };
}

/**
 * @param {RepoState} state
 * @param {PushTarget | undefined} target
 * @param {number} ahead
 * @returns {boolean}
 */
export function canPush(state, target, ahead) {
  return state === 'normal' && target !== undefined && (target.setUpstream || ahead > 0);
}

/**
 * @param {PushTarget | undefined} target
 * @param {number} ahead
 * @returns {string}
 */
export function pushButtonText(target, ahead) {
  if (!target) return 'Push';
  if (ahead > 0) return `Push (↑${ahead})`;
  if (target.setUpstream) return 'Push (new)';
  return 'Push';
}

/**
 * Builds the git push args and env (never uses --force).
 * @param {PushTarget} target
 * @param {boolean} bypassHooks
 * @param {string} [devNull]
 * @returns {{ args: string[], env: Record<string, string> }}
 */
export function pushInvocation(target, bypassHooks, devNull = nullDevice()) {
  const args = [];
  if (bypassHooks) args.push('-c', `core.hooksPath=${devNull}`);
  args.push('push', '--porcelain');
  if (bypassHooks) args.push('--no-verify');
  if (target.setUpstream) args.push('--set-upstream');
  args.push(target.remote, `HEAD:refs/heads/${target.remoteBranch}`);
  return {
    args,
    env: bypassHooks ? { HUSKY: '0' } : {},
  };
}

/**
 * @typedef {{ kind: 'pushed', target: string, range: string | undefined }
 *   | { kind: 'upToDate' }
 *   | { kind: 'rejected', message: string, detail: string }
 *   | { kind: 'failed', message: string, detail: string }} PushOutcome
 */

/**
 * Parses `git push --porcelain` result.
 * @param {number} exitCode
 * @param {string} stdout
 * @param {string} stderr
 * @param {PushTarget} target
 * @returns {PushOutcome}
 */
export function parsePushResult(exitCode, stdout, stderr, target) {
  const detail = [stdout, stderr].filter((s) => s.trim() !== '').join('\n').trim();
  const refLine = stdout
    .split(/\r?\n/)
    .map((l) => l.split('\t'))
    .find((parts) => parts.length >= 3 && parts[0].length === 1);

  if (refLine) {
    const flag = refLine[0];
    const summary = refLine[2].trim();
    if (flag === '=') return { kind: 'upToDate' };
    if (flag === '!') {
      const bracket = summary.match(/\[([^\]]+)]/)?.[1]?.trim() || 'rejected';
      const paren = `${stdout}\n${stderr}`.match(/\(([^)]+)\)/)?.[1];
      const reason = paren ? ` (${paren})` : '';
      return { kind: 'rejected', message: `${bracket}${reason}`, detail };
    }
    if ((flag === ' ' || flag === '*' || flag === '+') && exitCode === 0) {
      return { kind: 'pushed', target: target.display, range: summary.includes('..') ? summary : undefined };
    }
  }
  if (exitCode === 0) return { kind: 'pushed', target: target.display, range: undefined };
  return { kind: 'failed', message: summarizeGitError(stdout, stderr, exitCode), detail };
}

/**
 * @param {PushOutcome} outcome
 * @param {boolean} bypassHooks
 * @returns {RowStatus}
 */
export function pushStatus(outcome, bypassHooks) {
  if (outcome.kind === 'pushed') {
    const range = outcome.range ? ` (${outcome.range})` : '';
    return makeStatus(`Pushed to ${outcome.target}${range}`, 'ok');
  }
  if (outcome.kind === 'upToDate') {
    return makeStatus('Already pushed', 'info');
  }
  if (outcome.kind === 'rejected') {
    return makeStatus(`Push rejected: ${outcome.message}, merge or pull first`, 'error');
  }
  const hint = !bypassHooks ? ' (if a hook rejected it, enable Bypass hooks on push)' : '';
  return makeStatus(`Push failed: ${outcome.message}${hint}`, 'error');
}

/**
 * @param {Array<{ name: string, outcome: PushOutcome }>} results
 * @returns {string}
 */
export function pushReport(results) {
  return results
    .map(({ name, outcome }) => {
      if (outcome.kind === 'pushed') return `${name}: pushed to ${outcome.target}`;
      if (outcome.kind === 'upToDate') return `${name}: already pushed`;
      if (outcome.kind === 'rejected') return `${name}: rejected, ${outcome.message}`;
      return `${name}: failed, ${outcome.message}`;
    })
    .join('\n');
}

/**
 * @param {Array<{ name: string, target: PushTarget, ahead: number }>} rows
 * @param {boolean} bypassHooks
 * @returns {string}
 */
export function pushSummary(rows, bypassHooks) {
  const lines = rows.map(({ name, target, ahead }) => {
    const what = target.setUpstream ? 'new branch' : `${ahead} commit${ahead === 1 ? '' : 's'}`;
    return `   ${name}  →  ${target.display}  (${what})`;
  });
  const hooks = bypassHooks ? 'Git hooks are skipped (--no-verify).' : 'Git hooks run as usual.';
  return `Push to:\n${lines.join('\n')}\n\n${hooks}`;
}

// ---------------------------------------------------------------------------
// Log & Patch logic
// ---------------------------------------------------------------------------

/** @type {Record<'CURRENT' | 'LOCAL' | 'REMOTE' | 'ALL', { label: string, revisions: string[] }>} */
export const LOG_SCOPES = {
  CURRENT: { label: 'Current branch', revisions: ['HEAD'] },
  LOCAL: { label: 'All local branches', revisions: ['--branches', 'HEAD'] },
  REMOTE: { label: 'All remote branches', revisions: ['--remotes'] },
  ALL: { label: 'Local and remote', revisions: ['--branches', '--remotes', '--tags', 'HEAD'] },
};

/**
 * @typedef {{
 *   hash: string,
 *   shortHash: string,
 *   authorName: string,
 *   authorEmail: string,
 *   authorDate: string,
 *   committerName: string,
 *   refs: string[],
 *   subject: string,
 *   refKind?: string,
 * }} LogEntry
 */

/**
 * @param {keyof typeof LOG_SCOPES} scopeKey
 * @param {number} [limit]
 * @returns {string[]}
 */
export function logArguments(scopeKey, limit = 2000) {
  const scope = LOG_SCOPES[scopeKey] ?? LOG_SCOPES.ALL;
  return [
    'log',
    '--date-order',
    '--date=iso-strict',
    '-n',
    String(limit),
    '--decorate=short',
    '--format=%H%x1f%h%x1f%an%x1f%ae%x1f%ad%x1f%cn%x1f%D%x1f%s%x1e',
    ...scope.revisions,
    '--',
  ];
}

/**
 * @param {string} output
 * @returns {LogEntry[]}
 */
export function parseLog(output) {
  /** @type {LogEntry[]} */
  const entries = [];
  for (const raw of output.split(RECORD_SEP)) {
    const cleaned = raw.replace(/^[\r\n]+|[\r\n]+$/g, '');
    if (!cleaned) continue;
    const parts = cleaned.split(FIELD_SEP);
    if (parts.length < 8 || !parts[0].trim()) continue;
    const refs = parts[6]
      .split(', ')
      .map((r) => r.replace(/^HEAD -> /, '').trim())
      .filter((r) => r !== '' && r !== 'HEAD');
    entries.push({
      hash: parts[0].trim(),
      shortHash: parts[1],
      authorName: parts[2],
      authorEmail: parts[3],
      authorDate: parts[4].replace('T', ' ').slice(0, 19),
      committerName: parts[5],
      refs,
      subject: parts.slice(7).join(FIELD_SEP),
    });
  }
  return entries;
}

/**
 * @param {string[]} refs
 * @param {string[]} remotes
 * @returns {string}
 */
export function refKindFor(refs, remotes) {
  const branches = refs.filter((r) => !r.startsWith('tag:'));
  const hasRemote = branches.some((ref) => remotes.some((rem) => ref.startsWith(`${rem}/`)));
  const hasLocal = branches.some((ref) => remotes.every((rem) => !ref.startsWith(`${rem}/`)));
  if (hasLocal && hasRemote) return 'local + remote';
  if (hasLocal) return 'local';
  if (hasRemote) return 'remote';
  return '';
}

/**
 * @param {LogEntry} entry
 * @param {string} query
 * @returns {boolean}
 */
export function logEntryMatches(entry, query) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const fields = [
    entry.hash,
    entry.authorName,
    entry.authorEmail,
    entry.committerName,
    entry.subject,
    entry.refs.join(' '),
    entry.authorDate,
  ];
  return fields.some((f) => f.toLowerCase().includes(q));
}

/**
 * File name for a saved patch, e.g. `a1b2c3d-fix-the-thing.patch`.
 * @param {{ shortHash: string, subject: string }} entry
 * @returns {string}
 */
export function patchFileName(entry) {
  const slug = entry.subject
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/, '');
  return `${entry.shortHash}${slug ? `-${slug}` : ''}.patch`;
}

/**
 * @param {string} hash
 * @returns {string[]}
 */
export function changedFilesArguments(hash) {
  return ['show', '--no-color', '--format=%P', '--name-status', '-M', '--first-parent', '-m', hash];
}

/**
 * @typedef {{ status: string, path: string, oldPath: string, label: string }} ChangedFile
 */

/**
 * @param {string} output
 * @returns {{ parent: string, files: ChangedFile[] }}
 */
export function parseChangedFiles(output) {
  const lines = output.split(/\r?\n/);
  const firstLine = lines[0]?.trim() ?? '';
  const firstParent = firstLine.split(' ').find((p) => p.length > 0) || EMPTY_TREE;
  /** @type {ChangedFile[]} */
  const files = [];
  const seen = new Set();
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    if (parts.length < 2 || !parts[0]) continue;
    const status = parts[0][0];
    const isRenameOrCopy = (status === 'R' || status === 'C') && parts.length >= 3;
    const oldPath = parts[1];
    const filePath = isRenameOrCopy ? parts[2] : parts[1];
    const key = `${status}\t${oldPath}\t${filePath}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const label = oldPath !== filePath ? `${status}  ${oldPath} → ${filePath}` : `${status}  ${filePath}`;
    files.push({ status, path: filePath, oldPath, label });
  }
  return { parent: firstParent, files };
}

/**
 * @param {string | undefined} guiTool
 * @param {string | undefined} tool
 * @returns {string[] | undefined}
 */
export function difftoolMode(guiTool, tool) {
  const g = guiTool?.trim() ?? '';
  const t = tool?.trim() ?? '';
  if (g && !TERMINAL_DIFFTOOLS.has(g)) return ['--gui'];
  if (t && !TERMINAL_DIFFTOOLS.has(t)) return [];
  return undefined;
}

/**
 * @param {string[]} mode
 * @param {string} parent
 * @param {string} hash
 * @param {{ oldPath: string, path: string }} file
 * @returns {string[]}
 */
export function difftoolArguments(mode, parent, hash, file) {
  const paths = [...new Set([file.oldPath, file.path])];
  return ['difftool', '--no-prompt', '--no-symlinks', ...mode, '-M', parent, hash, '--', ...paths];
}
