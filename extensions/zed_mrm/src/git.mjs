// @ts-check
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import * as logic from './logic.mjs';

const SKIP_DIRS = new Set([
  '.git', 'node_modules', 'target', 'build', 'dist', '.next', '.nuxt',
  '.gradle', '.venv', 'venv', '__pycache__', '.cache', '.idea', '.vscode',
]);

/**
 * @typedef {{ code: number, stdout: string, stderr: string }} GitResult
 */

/**
 * Runs git without a shell. Read-only calls pass GIT_OPTIONAL_LOCKS=0 so inspecting status
 * never rewrites the index or triggers file-watcher churn in Zed.
 * @param {string} cwd
 * @param {string[]} args
 * @param {{ env?: Record<string, string>, readOnly?: boolean }} [opts]
 * @returns {Promise<GitResult>}
 */
export function runGit(cwd, args, opts = {}) {
  return new Promise((resolve) => {
    /** @type {Record<string, string>} */
    const env = {
      .../** @type {Record<string, string>} */ (process.env),
      GIT_TERMINAL_PROMPT: '0',
      GIT_MERGE_AUTOEDIT: 'no',
      LC_ALL: 'C',
      ...(opts.readOnly ? { GIT_OPTIONAL_LOCKS: '0' } : {}),
      ...(opts.env ?? {}),
    };
    execFile('git', args, { cwd, maxBuffer: 32 * 1024 * 1024, env }, (error, stdout, stderr) => {
      const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
      const errText = stderr || (error && code !== 0 ? error.message : '');
      resolve({ code, stdout: String(stdout), stderr: String(errText) });
    });
  });
}

/**
 * Discovers Git repositories under one or more root directories.
 * @param {string | string[]} roots
 * @param {number} [maxDepth]
 * @returns {string[]} sorted unique repository root paths
 */
export function discoverRepos(roots, maxDepth = 4) {
  const rootList = Array.isArray(roots) ? roots : [roots];
  /** @type {Set<string>} */
  const found = new Set();

  /**
   * @param {string} dir
   * @param {number} depth
   */
  function walk(dir, depth) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    const hasGit = entries.some((e) => e.name === '.git');
    if (hasGit) {
      found.add(path.resolve(dir));
      // Do not descend inside a repository unless nested submodules/sub-repos are needed;
      // keeping depth 0 repos separate matches IntelliJ/VS Code standard repo discovery.
      return;
    }
    if (depth >= maxDepth) return;
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
      walk(path.join(dir, entry.name), depth + 1);
    }
  }

  for (const r of rootList) {
    if (!r) continue;
    const resolved = path.resolve(r);
    if (!fs.existsSync(resolved)) continue;
    walk(resolved, 0);
  }
  return [...found].sort((a, b) => path.basename(a).toLowerCase().localeCompare(path.basename(b).toLowerCase()));
}

/**
 * @param {string} repoRoot
 * @returns {Promise<logic.RepoState>}
 */
export async function readRepoState(repoRoot) {
  const markers = ['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'];
  const res = await runGit(
    repoRoot,
    ['rev-parse', ...markers.flatMap((m) => ['--git-path', m])],
    { readOnly: true },
  );
  const paths = res.stdout.split(/\r?\n/).filter((l) => l.trim() !== '');
  const exists = (/** @type {number} */ i) => paths[i] !== undefined && fs.existsSync(path.resolve(repoRoot, paths[i]));
  if (exists(0)) return 'merging';
  if (exists(1) || exists(2)) return 'rebasing';
  if (exists(3) || exists(4)) return 'other';
  return 'normal';
}

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   root: string,
 *   branch: string | undefined,
 *   branchDisplay: string,
 *   state: logic.RepoState,
 *   source: string,
 *   sources: string[],
 *   counts: logic.AheadBehind | undefined,
 *   countsText: string,
 *   changes: logic.LocalChanges,
 *   status: logic.RowStatus,
 *   canCommit: boolean,
 *   commitText: string,
 *   pushTarget: logic.PushTarget | undefined,
 *   pushAhead: number,
 *   canPush: boolean,
 *   pushText: string,
 *   remotes: string[],
 * }} RepoInspection
 */

/**
 * Inspects one repository completely for the Merge / Commit / Push table.
 * @param {string} repoRoot
 * @param {string | undefined} source
 * @param {string | undefined} [preferred]
 * @returns {Promise<RepoInspection>}
 */
export async function inspectRepo(repoRoot, source, preferred = source) {
  const [headRes, revRes, state, refsRes, statusRes, upstreamRes, remotesRes] = await Promise.all([
    runGit(repoRoot, ['symbolic-ref', '-q', '--short', 'HEAD'], { readOnly: true }),
    runGit(repoRoot, ['rev-parse', '--short=8', 'HEAD'], { readOnly: true }),
    readRepoState(repoRoot),
    runGit(repoRoot, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes'], { readOnly: true }),
    runGit(repoRoot, ['status', '--porcelain', '--untracked-files=normal'], { readOnly: true }),
    runGit(repoRoot, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], { readOnly: true }),
    runGit(repoRoot, ['remote'], { readOnly: true }),
  ]);

  const branch = headRes.code === 0 ? headRes.stdout.trim() || undefined : undefined;
  const detachedRev = revRes.code === 0 ? revRes.stdout.trim() : '?';
  const branchDisplay = branch ?? `detached at ${detachedRev}`;
  const effectiveState = branch || state !== 'normal' ? state : 'detached';

  const refs = logic.parseRefs(refsRes.stdout);
  const changes = logic.parsePorcelain(statusRes.stdout);
  const trimmedSource = source?.trim() ?? '';
  const sourceRef = trimmedSource ? logic.resolveSourceRef(trimmedSource, refs) : undefined;

  /** @type {logic.AheadBehind | undefined} */
  let counts;
  if (branch && sourceRef && effectiveState === 'normal') {
    const countRes = await runGit(repoRoot, ['rev-list', '--left-right', '--count', `HEAD...${sourceRef}`], { readOnly: true });
    counts = countRes.code === 0 ? logic.parseLeftRightCount(countRes.stdout) : undefined;
  }

  const remotes = remotesRes.code === 0
    ? remotesRes.stdout.split(/\r?\n/).map((r) => r.trim()).filter(Boolean)
    : [];

  /** @type {string | undefined} */
  let upstreamRemote;
  /** @type {string | undefined} */
  let upstreamBranch;
  if (upstreamRes.code === 0) {
    const full = upstreamRes.stdout.trim();
    const matchedRemote = remotes
      .slice()
      .sort((a, b) => b.length - a.length)
      .find((r) => full.startsWith(`${r}/`));
    if (matchedRemote) {
      upstreamRemote = matchedRemote;
      upstreamBranch = full.slice(matchedRemote.length + 1);
    }
  }

  const target = logic.pushTarget(branch, upstreamRemote, upstreamBranch, remotes);
  let pushAhead = 0;
  if (target && !target.setUpstream) {
    const aheadRes = await runGit(
      repoRoot,
      ['rev-list', '--count', `refs/remotes/${target.remote}/${target.remoteBranch}..HEAD`],
      { readOnly: true },
    );
    if (aheadRes.code === 0) {
      const n = Number(aheadRes.stdout.trim());
      if (Number.isFinite(n)) pushAhead = n;
    }
  }

  const status = logic.statusFor({
    state: effectiveState,
    source: trimmedSource || undefined,
    sourceExists: sourceRef !== undefined,
    counts,
    changedFiles: changes.tracked,
    conflicts: changes.conflicts,
  });

  const canCommitFlag = logic.canCommit(effectiveState, changes);
  const canPushFlag = logic.canPush(effectiveState, target, pushAhead);

  return {
    id: repoRoot,
    name: path.basename(repoRoot),
    root: repoRoot,
    branch,
    branchDisplay,
    state: effectiveState,
    source: trimmedSource,
    sources: logic.orderSources(refs.local, refs.remote, preferred),
    counts,
    countsText: logic.formatAheadBehind(counts),
    changes,
    status,
    canCommit: canCommitFlag,
    commitText: logic.commitButtonText(changes),
    pushTarget: target,
    pushAhead,
    canPush: canPushFlag,
    pushText: logic.pushButtonText(target, pushAhead),
    remotes,
  };
}

/**
 * Fetches all remotes for a repository.
 * @param {string} repoRoot
 * @returns {Promise<{ ok: boolean, message: string }>}
 */
export async function fetchRepo(repoRoot) {
  const res = await runGit(repoRoot, ['fetch', '--all', '--prune']);
  return {
    ok: res.code === 0,
    message: res.code === 0 ? 'Fetched' : logic.summarizeGitError(res.stdout, res.stderr, res.code),
  };
}

/**
 * Merges `source` into the current branch using `--autostash --no-edit`.
 * @param {string} repoRoot
 * @param {string} source
 * @returns {Promise<{ outcome: 'merged' | 'conflicts' | 'failed', message: string }>}
 */
export async function mergeRepo(repoRoot, source) {
  const trimmed = source.trim();
  if (!trimmed || trimmed.startsWith('-')) {
    return { outcome: 'failed', message: `Invalid branch name '${source}'` };
  }
  const res = await runGit(repoRoot, ['merge', '--autostash', '--no-edit', trimmed]);
  if (res.code === 0) {
    const lastLine = res.stdout.trim().split(/\r?\n/).pop() || 'Merged';
    return { outcome: 'merged', message: lastLine };
  }
  const porcelain = await runGit(repoRoot, ['status', '--porcelain', '--untracked-files=no'], { readOnly: true });
  if (logic.parsePorcelain(porcelain.stdout).conflicts > 0) {
    return { outcome: 'conflicts', message: logic.summarizeGitError(res.stdout, res.stderr, res.code) };
  }
  return { outcome: 'failed', message: logic.summarizeGitError(res.stdout, res.stderr, res.code) };
}

/**
 * @param {string} repoRoot
 * @returns {Promise<{ ok: boolean, message: string }>}
 */
export async function abortMerge(repoRoot) {
  const res = await runGit(repoRoot, ['merge', '--abort']);
  return {
    ok: res.code === 0,
    message: res.code === 0 ? 'Merge aborted' : logic.summarizeGitError(res.stdout, res.stderr, res.code),
  };
}

/**
 * Stages all files (or selected paths) and commits with optional hook bypass and amend.
 * @param {string} repoRoot
 * @param {string} message
 * @param {boolean} bypassHooks
 * @param {{ amend?: boolean, paths?: string[] }} [opts]
 * @returns {Promise<logic.CommitOutcome>}
 */
export async function commitRepo(repoRoot, message, bypassHooks, opts = {}) {
  const trimmed = message.trim();
  if (!trimmed) {
    return { kind: 'failed', step: 'message', message: 'Commit message is empty', detail: '' };
  }
  const plan = logic.commitPlan(trimmed, bypassHooks, logic.nullDevice(), opts);

  const staged = await runGit(repoRoot, plan.stage.args, { env: plan.stage.env });
  if (staged.code !== 0) {
    return {
      kind: 'failed',
      step: 'add',
      message: logic.summarizeGitError(staged.stdout, staged.stderr, staged.code),
      detail: [staged.stdout, staged.stderr].filter(Boolean).join('\n').trim(),
    };
  }

  if (!opts.amend) {
    const check = await runGit(repoRoot, plan.checkStaged.args, { env: plan.checkStaged.env });
    if (check.code === 0) return { kind: 'nothing' };
    if (check.code !== 1) {
      return {
        kind: 'failed',
        step: 'diff',
        message: logic.summarizeGitError(check.stdout, check.stderr, check.code),
        detail: [check.stdout, check.stderr].filter(Boolean).join('\n').trim(),
      };
    }
  }

  const commitRes = await runGit(repoRoot, plan.commit.args, { env: plan.commit.env });
  if (commitRes.code !== 0) {
    return {
      kind: 'failed',
      step: 'commit',
      message: logic.summarizeGitError(commitRes.stdout, commitRes.stderr, commitRes.code),
      detail: [commitRes.stdout, commitRes.stderr].filter(Boolean).join('\n').trim(),
    };
  }
  const firstLine = trimmed.split(/\r?\n/)[0] ?? trimmed;
  return { kind: 'committed', hash: logic.parseCommitHash(commitRes.stdout), summary: firstLine };
}

/**
 * Pushes the current branch to its target (never forced).
 * @param {string} repoRoot
 * @param {logic.PushTarget} target
 * @param {boolean} bypassHooks
 * @returns {Promise<logic.PushOutcome>}
 */
export async function pushRepo(repoRoot, target, bypassHooks) {
  const inv = logic.pushInvocation(target, bypassHooks);
  const res = await runGit(repoRoot, inv.args, { env: inv.env });
  return logic.parsePushResult(res.code, res.stdout, res.stderr, target);
}

/**
 * Reads git log entries for a repository.
 * @param {string} repoRoot
 * @param {keyof typeof logic.LOG_SCOPES} [scope]
 * @param {number} [limit]
 * @returns {Promise<{ entries: logic.LogEntry[], remotes: string[] }>}
 */
export async function readLog(repoRoot, scope = 'ALL', limit = 2000) {
  const [logRes, remotesRes] = await Promise.all([
    runGit(repoRoot, logic.logArguments(scope, limit), { readOnly: true }),
    runGit(repoRoot, ['remote'], { readOnly: true }),
  ]);
  if (logRes.code !== 0) {
    throw new Error(logic.summarizeGitError(logRes.stdout, logRes.stderr, logRes.code));
  }
  const remotes = remotesRes.code === 0
    ? remotesRes.stdout.split(/\r?\n/).map((r) => r.trim()).filter(Boolean)
    : [];
  const entries = logic.parseLog(logRes.stdout).map((entry) => ({
    ...entry,
    refKind: logic.refKindFor(entry.refs, remotes),
  }));
  return { entries, remotes };
}

/**
 * Reads commit metadata + changed files for one commit.
 * @param {string} repoRoot
 * @param {string} hash
 * @returns {Promise<{ details: string, parent: string, files: logic.ChangedFile[] }>}
 */
export async function readCommitDetail(repoRoot, hash) {
  const [showRes, filesRes] = await Promise.all([
    runGit(
      repoRoot,
      [
        '-c', 'core.quotePath=false',
        'show',
        '--stat',
        '--no-color',
        '--format=commit %H%nRefs:      %D%nAuthor:    %an <%ae>%nDate:      %ad%nCommitter: %cn <%ce>%nDate:      %cd%n%n%B',
        '--date=iso',
        hash,
      ],
      { readOnly: true },
    ),
    runGit(repoRoot, ['-c', 'core.quotePath=false', ...logic.changedFilesArguments(hash)], { readOnly: true }),
  ]);
  const details = showRes.code === 0 ? showRes.stdout : showRes.stderr;
  const parsed = filesRes.code === 0 ? logic.parseChangedFiles(filesRes.stdout) : { parent: logic.EMPTY_TREE, files: [] };
  return { details, parent: parsed.parent, files: parsed.files };
}

/**
 * Reads the unified diff for a specific file in a commit.
 * @param {string} repoRoot
 * @param {string} parent
 * @param {string} hash
 * @param {{ oldPath: string, path: string }} file
 * @returns {Promise<string>}
 */
export async function readFileDiff(repoRoot, parent, hash, file) {
  const revParent = parent && parent.trim() ? parent.trim() : logic.EMPTY_TREE;
  const paths = [...new Set([file.oldPath, file.path].filter(Boolean))];
  const res = await runGit(
    repoRoot,
    ['-c', 'core.quotePath=false', 'diff', '--no-color', '-M', revParent, hash, '--', ...paths],
    { readOnly: true },
  );
  if (res.code !== 0) {
    throw new Error(logic.summarizeGitError(res.stdout, res.stderr, res.code));
  }
  return res.stdout;
}

/**
 * Reads unified diff plus before/after file contents for the Side-by-Side / Unified Diff Viewer.
 * @param {string} repoRoot
 * @param {string} parent
 * @param {string} hash
 * @param {{ status?: string, oldPath: string, path: string }} file
 * @returns {Promise<{ diff: string, before: string, after: string, binary: boolean }>}
 */
export async function readFileDiffDetail(repoRoot, parent, hash, file) {
  const revParent = parent && parent.trim() ? parent.trim() : logic.EMPTY_TREE;
  const status = file.status || 'M';
  const readBlob = async (/** @type {string} */ rev, /** @type {string} */ filePath, /** @type {boolean} */ shouldRead) => {
    if (!shouldRead || !filePath) return '';
    const res = await runGit(repoRoot, ['cat-file', '-p', `${rev}:${filePath}`], { readOnly: true });
    return res.code === 0 ? res.stdout : '';
  };

  const [diff, before, after] = await Promise.all([
    readFileDiff(repoRoot, revParent, hash, file),
    readBlob(revParent, file.oldPath, status !== 'A' && revParent !== logic.EMPTY_TREE),
    readBlob(hash, file.path, status !== 'D'),
  ]);

  const binary = before.includes('\u0000') || after.includes('\u0000') || /^Binary files /m.test(diff);
  return { diff, before: binary ? '' : before, after: binary ? '' : after, binary };
}

/**
 * Launches configured GUI `git difftool` if available (returns false if none configured or fails immediately).
 * @param {string} repoRoot
 * @param {string} parent
 * @param {string} hash
 * @param {{ oldPath: string, path: string }} file
 * @returns {Promise<{ launched: boolean, reason?: string }>}
 */
export async function launchDifftool(repoRoot, parent, hash, file) {
  const [guiRes, toolRes] = await Promise.all([
    runGit(repoRoot, ['config', '--get', 'diff.guitool'], { readOnly: true }),
    runGit(repoRoot, ['config', '--get', 'diff.tool'], { readOnly: true }),
  ]);
  const mode = logic.difftoolMode(
    guiRes.code === 0 ? guiRes.stdout.trim() : undefined,
    toolRes.code === 0 ? toolRes.stdout.trim() : undefined,
  );
  if (!mode) return { launched: false, reason: 'No GUI difftool configured' };
  const args = logic.difftoolArguments(mode, parent, hash, file);

  return new Promise((resolve) => {
    const child = spawn('git', args, { cwd: repoRoot, stdio: ['ignore', 'ignore', 'pipe'], detached: true });
    let errBuf = '';
    child.stderr.on('data', (d) => { errBuf += String(d); });
    const timer = setTimeout(() => {
      child.unref();
      resolve({ launched: true });
    }, 1200);
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code && code !== 0) resolve({ launched: false, reason: errBuf.trim() || `difftool exited ${code}` });
      else resolve({ launched: true });
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ launched: false, reason: err.message });
    });
  });
}

/**
 * Builds an email-format patch for one or more commit hashes (oldest first recommended).
 * @param {string} repoRoot
 * @param {string[]} hashes
 * @returns {Promise<string>}
 */
export async function buildPatch(repoRoot, hashes) {
  const parts = [];
  for (const hash of hashes) {
    const res = await runGit(repoRoot, ['show', '--no-color', '--format=email', '--binary', '--patch', hash], { readOnly: true });
    if (res.code !== 0) {
      throw new Error(`Patch failed for ${hash.slice(0, 7)}: ${logic.summarizeGitError(res.stdout, res.stderr, res.code)}`);
    }
    parts.push(res.stdout);
  }
  return parts.join('\n');
}

const UNMERGED_WORKING = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);

/**
 * Lists changed (staged/unstaged/untracked) files and clean/unchanged tracked files for a repo.
 * @param {string} repoRoot
 * @param {boolean} [includeUnchanged]
 */
export async function readRepoFiles(repoRoot, includeUnchanged = true) {
  const [statusRes, lsRes, refsRes, headRes, stashRes] = await Promise.all([
    runGit(repoRoot, ['-c', 'core.quotePath=false', 'status', '--porcelain=v1', '-uall'], { readOnly: true }),
    includeUnchanged
      ? runGit(repoRoot, ['-c', 'core.quotePath=false', 'ls-files'], { readOnly: true })
      : Promise.resolve({ code: 0, stdout: '', stderr: '' }),
    runGit(repoRoot, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'], { readOnly: true }),
    runGit(repoRoot, ['symbolic-ref', '-q', '--short', 'HEAD'], { readOnly: true }),
    runGit(repoRoot, ['stash', 'list'], { readOnly: true }),
  ]);

  const changed = [];
  const changedPaths = new Set();
  for (const line of statusRes.stdout.split(/\r?\n/)) {
    if (line.length < 4) continue;
    const code = line.slice(0, 2);
    let rawPath = line.slice(3).trim();
    if (rawPath.includes(' -> ')) rawPath = rawPath.split(' -> ').pop() || rawPath;
    const idx = code[0];
    const wt = code[1];
    const untracked = code === '??';
    const conflicted = UNMERGED_WORKING.has(code);
    const staged = !untracked && idx !== ' ' && idx !== '?';
    const unstaged = untracked || (wt !== ' ' && wt !== '?');
    changedPaths.add(rawPath);
    changed.push({
      path: rawPath,
      indexStatus: idx,
      worktreeStatus: wt,
      staged,
      unstaged,
      untracked,
      conflicted,
      statusLabel: untracked ? '??' : code,
    });
  }

  const unchanged = [];
  let unchangedTotal = 0;
  if (includeUnchanged && lsRes.code === 0) {
    for (const p of lsRes.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
      if (!changedPaths.has(p)) {
        unchangedTotal += 1;
        if (unchanged.length < 4000) unchanged.push(p);
      }
    }
  }

  const localBranches = refsRes.code === 0
    ? refsRes.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).sort()
    : [];
  const currentBranch = headRes.code === 0 ? headRes.stdout.trim() || null : null;
  const stashCount = stashRes.code === 0
    ? stashRes.stdout.split(/\r?\n/).filter((l) => l.trim() !== '').length
    : 0;

  return { changed, unchanged, unchangedTotal, localBranches, currentBranch, stashCount };
}

/**
 * Reads working-tree diff for a modified, staged, or untracked file.
 * @param {string} repoRoot
 * @param {string} filePath
 * @param {boolean} untracked
 */
export async function readWorkingDiff(repoRoot, filePath, untracked) {
  if (untracked) {
    const abs = path.resolve(repoRoot, filePath);
    const buf = fs.readFileSync(abs);
    if (buf.includes(0)) return { diff: '', before: '', after: '', binary: true };
    const text = buf.toString('utf8');
    const lines = text.split(/\r?\n/);
    const synthetic = [
      `diff --git a/${filePath} b/${filePath}`,
      'new file mode 100644',
      '--- /dev/null',
      `+++ b/${filePath}`,
      `@@ -0,0 +1,${lines.length} @@`,
      ...lines.map((l) => `+${l}`),
    ].join('\n');
    return { diff: synthetic, before: '', after: text, binary: false };
  }

  const hasHead = (await runGit(repoRoot, ['rev-parse', '--verify', 'HEAD'], { readOnly: true })).code === 0;
  const args = ['-c', 'core.quotePath=false', 'diff', '--no-color'];
  if (hasHead) args.push('HEAD');
  args.push('--', filePath);
  const res = await runGit(repoRoot, args, { readOnly: true });
  if (res.code !== 0) throw new Error(logic.summarizeGitError(res.stdout, res.stderr, res.code));
  const binary = /^Binary files /m.test(res.stdout);
  return { diff: res.stdout, before: '', after: '', binary };
}

/**
 * Stages or unstages paths.
 * @param {string} repoRoot
 * @param {string[]} paths
 * @param {boolean} stage
 */
export async function stageFiles(repoRoot, paths, stage) {
  if (!paths.length) return { ok: true, message: 'No files specified' };
  const args = stage ? ['add', '-A', '--', ...paths] : ['reset', '-q', 'HEAD', '--', ...paths];
  const res = await runGit(repoRoot, args);
  return {
    ok: res.code === 0,
    message: res.code === 0 ? (stage ? 'Staged' : 'Unstaged') : logic.summarizeGitError(res.stdout, res.stderr, res.code),
  };
}

/**
 * Discards tracked changes and deletes untracked files safely inside repoRoot.
 * @param {string} repoRoot
 * @param {string[]} trackedPaths
 * @param {string[]} untrackedPaths
 */
export async function discardFiles(repoRoot, trackedPaths, untrackedPaths) {
  if (trackedPaths.length) {
    const hasHead = (await runGit(repoRoot, ['rev-parse', '--verify', 'HEAD'], { readOnly: true })).code === 0;
    const args = hasHead
      ? ['restore', '--source=HEAD', '--staged', '--worktree', '--', ...trackedPaths]
      : ['checkout', '--', ...trackedPaths];
    const res = await runGit(repoRoot, args);
    if (res.code !== 0) {
      return { ok: false, message: logic.summarizeGitError(res.stdout, res.stderr, res.code) };
    }
  }
  const canonRoot = fs.realpathSync(repoRoot);
  for (const rel of untrackedPaths) {
    const candidate = path.resolve(repoRoot, rel);
    if (fs.existsSync(candidate)) {
      const canonTarget = fs.realpathSync(candidate);
      if (canonTarget.startsWith(`${canonRoot}${path.sep}`)) {
        fs.rmSync(canonTarget, { recursive: true, force: true });
      }
    }
  }
  return { ok: true, message: 'Changes discarded' };
}

/**
 * @param {string} repoRoot
 */
export async function pullRepo(repoRoot) {
  const res = await runGit(repoRoot, ['pull', '--autostash']);
  return {
    ok: res.code === 0,
    message: res.code === 0 ? (res.stdout.trim().split(/\r?\n/).pop() || 'Pulled') : logic.summarizeGitError(res.stdout, res.stderr, res.code),
  };
}

/**
 * @param {string} repoRoot
 * @param {string} branch
 * @param {boolean} create
 */
export async function checkoutBranch(repoRoot, branch, create) {
  const trimmed = branch.trim();
  if (!trimmed || trimmed.startsWith('-')) return { ok: false, message: `Invalid branch name '${branch}'` };
  const args = create ? ['checkout', '-b', trimmed] : ['checkout', trimmed];
  const res = await runGit(repoRoot, args);
  return {
    ok: res.code === 0,
    message: res.code === 0 ? `Switched to ${trimmed}` : logic.summarizeGitError(res.stdout, res.stderr, res.code),
  };
}

/**
 * @param {string} repoRoot
 * @param {'push' | 'pop'} action
 * @param {string} [message]
 */
export async function stashOp(repoRoot, action, message) {
  const args = action === 'pop'
    ? ['stash', 'pop']
    : ['stash', 'push', '-u', ...(message && message.trim() ? ['-m', message.trim()] : [])];
  const res = await runGit(repoRoot, args);
  return {
    ok: res.code === 0,
    message: res.code === 0 ? (res.stdout.trim().split(/\r?\n/).pop() || 'Stash updated') : logic.summarizeGitError(res.stdout, res.stderr, res.code),
  };
}
