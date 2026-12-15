// @ts-check
'use strict';

const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const logic = require('./logic');

/** @typedef {{ code: number, stdout: string, stderr: string }} GitResult */

/**
 * Runs git without a shell. GIT_OPTIONAL_LOCKS=0 stops read-only commands rewriting the index, which
 * would otherwise make VS Code's file watcher report a change and refresh the table in a loop.
 * @param {string} gitPath
 * @param {string} cwd
 * @param {string[]} args
 * @returns {Promise<GitResult>}
 */
function runGit(gitPath, cwd, args) {
  return new Promise((resolve) => {
    execFile(
      gitPath,
      args,
      {
        cwd,
        maxBuffer: 16 * 1024 * 1024,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_MERGE_AUTOEDIT: 'no', LC_ALL: 'C' },
      },
      (error, stdout, stderr) => {
        const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
        resolve({ code, stdout: String(stdout), stderr: String(stderr || (error && code !== 0 ? error.message : '')) });
      },
    );
  });
}

/**
 * @param {string} gitPath
 * @param {string} root
 * @returns {Promise<import('./logic').RepoState>}
 */
async function readState(gitPath, root) {
  const markers = ['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'];
  const result = await runGit(gitPath, root, ['rev-parse', ...markers.flatMap((m) => ['--git-path', m])]);
  const paths = result.stdout.split('\n').filter((l) => l.trim() !== '');
  const exists = (/** @type {number} */ i) => paths[i] !== undefined && fs.existsSync(path.resolve(root, paths[i]));
  if (exists(0)) return 'merging';
  if (exists(1) || exists(2)) return 'rebasing';
  if (exists(3) || exists(4)) return 'other';
  return 'normal';
}

/**
 * @typedef {object} Inspection
 * @property {string | undefined} branch
 * @property {string[]} sources
 * @property {import('./logic').AheadBehind | undefined} counts
 * @property {number} changedFiles
 * @property {import('./logic').RowStatus} status
 */

/**
 * Reads everything one table row shows. Only read-only git commands run here.
 * @param {string} gitPath
 * @param {string} root
 * @param {string | undefined} source
 * @param {string | undefined} preferred
 * @returns {Promise<Inspection>}
 */
async function inspect(gitPath, root, source, preferred) {
  const [head, state, refsOut, porcelain] = await Promise.all([
    runGit(gitPath, root, ['symbolic-ref', '-q', '--short', 'HEAD']),
    readState(gitPath, root),
    runGit(gitPath, root, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes']),
    runGit(gitPath, root, ['status', '--porcelain', '--untracked-files=no']),
  ]);
  const branch = head.code === 0 ? head.stdout.trim() || undefined : undefined;
  const refs = logic.parseRefs(refsOut.stdout);
  const { changedFiles, conflicts } = logic.parsePorcelain(porcelain.stdout);
  const trimmed = source?.trim() || undefined;
  const sourceRef = trimmed ? logic.resolveSourceRef(trimmed, refs) : undefined;
  let counts;
  if (branch && sourceRef && state === 'normal') {
    const count = await runGit(gitPath, root, ['rev-list', '--left-right', '--count', `HEAD...${sourceRef}`]);
    counts = count.code === 0 ? logic.parseLeftRightCount(count.stdout) : undefined;
  }
  const status = logic.statusFor({
    state: branch || state !== 'normal' ? state : 'detached',
    source: trimmed,
    sourceExists: sourceRef !== undefined,
    counts,
    changedFiles,
    conflicts,
  });
  return { branch, sources: logic.orderSources(refs.local, refs.remote, preferred), counts, changedFiles, status };
}

/**
 * Merges `source` into the checked-out branch. --autostash stashes local changes first and re-applies them
 * when the merge ends (immediately, or after the conflicted merge is committed or aborted).
 * @param {string} gitPath
 * @param {string} root
 * @param {string} source a branch name taken from `git for-each-ref`, so it can't be read as an option
 * @returns {Promise<{ outcome: 'merged' | 'conflicts' | 'failed', message: string }>}
 */
async function merge(gitPath, root, source) {
  if (source.startsWith('-')) return { outcome: 'failed', message: `Invalid branch name '${source}'` };
  const result = await runGit(gitPath, root, ['merge', '--autostash', '--no-edit', source]);
  if (result.code === 0) return { outcome: 'merged', message: result.stdout.trim().split('\n').pop() ?? '' };
  const porcelain = await runGit(gitPath, root, ['status', '--porcelain', '--untracked-files=no']);
  if (logic.parsePorcelain(porcelain.stdout).conflicts > 0) {
    return { outcome: 'conflicts', message: logic.summarizeGitError(result.stdout, result.stderr) };
  }
  return { outcome: 'failed', message: logic.summarizeGitError(result.stdout, result.stderr) };
}

/**
 * @param {string} gitPath
 * @param {string} root
 * @returns {Promise<GitResult>}
 */
function abortMerge(gitPath, root) {
  return runGit(gitPath, root, ['merge', '--abort']);
}

module.exports = { runGit, inspect, merge, abortMerge };
