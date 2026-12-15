// @ts-check
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const logic = require('../src/logic');

/** @returns {import('../src/logic').RepoSnapshot} */
function snapshot(overrides = {}) {
  return {
    state: 'normal',
    source: 'origin/develop',
    sourceExists: true,
    counts: { ahead: 0, behind: 3 },
    changedFiles: 0,
    conflicts: 0,
    ...overrides,
  };
}

test('parseLeftRightCount reads ahead and behind, and rejects anything else', () => {
  assert.deepEqual(logic.parseLeftRightCount('2\t5\n'), { ahead: 2, behind: 5 });
  assert.equal(logic.parseLeftRightCount(''), undefined);
  assert.equal(logic.parseLeftRightCount('fatal: bad revision'), undefined);
  assert.equal(logic.parseLeftRightCount('1 2 3'), undefined);
});

test('parsePorcelain counts tracked changes and unmerged paths', () => {
  const porcelain = ' M src/a.ts\nM  src/b.ts\nUU src/c.ts\nAA src/d.ts\n\n';
  assert.deepEqual(logic.parsePorcelain(porcelain), { changedFiles: 4, conflicts: 2 });
  assert.deepEqual(logic.parsePorcelain(''), { changedFiles: 0, conflicts: 0 });
});

test('parseRefs splits local and remote branches and drops remote HEAD pointers', () => {
  const output = ['refs/heads/main', 'refs/heads/feature/x', 'refs/remotes/origin/HEAD', 'refs/remotes/origin', 'refs/remotes/origin/develop'].join('\n');
  assert.deepEqual(logic.parseRefs(output), { local: ['main', 'feature/x'], remote: ['origin/develop'] });
});

test('resolveSourceRef prefers a local branch over a remote one with the same name', () => {
  const refs = { local: ['develop'], remote: ['origin/develop', 'develop'] };
  assert.equal(logic.resolveSourceRef('develop', refs), 'refs/heads/develop');
  assert.equal(logic.resolveSourceRef('origin/develop', refs), 'refs/remotes/origin/develop');
  assert.equal(logic.resolveSourceRef('missing', refs), undefined);
});

test('statusFor allows a merge only when the branch is behind and no operation is in progress', () => {
  assert.equal(logic.statusFor(snapshot()).canMerge, true);
  assert.equal(logic.statusFor(snapshot({ counts: { ahead: 4, behind: 0 } })).canMerge, false);
  assert.equal(logic.statusFor(snapshot({ state: 'detached' })).canMerge, false);
  assert.equal(logic.statusFor(snapshot({ state: 'rebasing' })).canMerge, false);
  assert.equal(logic.statusFor(snapshot({ sourceExists: false })).severity, 'error');
  assert.equal(logic.statusFor(snapshot({ source: ' ' })).canMerge, false);
  assert.equal(logic.statusFor(snapshot({ counts: undefined })).severity, 'error');
});

test('statusFor warns about local changes but still allows the merge', () => {
  const status = logic.statusFor(snapshot({ changedFiles: 2 }));
  assert.equal(status.canMerge, true);
  assert.equal(status.severity, 'warning');
  assert.match(status.text, /2 local changes/);
});

test('statusFor offers Abort only while a merge is in progress', () => {
  const merging = logic.statusFor(snapshot({ state: 'merging', conflicts: 1 }));
  assert.equal(merging.canAbort, true);
  assert.equal(merging.canMerge, false);
  assert.match(merging.text, /1 conflicted file/);
  assert.equal(logic.statusFor(snapshot()).canAbort, false);
});

test('orderSources puts the preferred branch first, then remote, then local branches', () => {
  assert.deepEqual(logic.orderSources(['main', 'b'], ['origin/z', 'origin/develop', 'origin/HEAD'], 'origin/develop'), [
    'origin/develop',
    'origin/z',
    'b',
    'main',
  ]);
  assert.deepEqual(logic.orderSources(['main'], ['origin/a'], 'nope'), ['origin/a', 'main']);
});

test('summarizeGitError picks the error line and skips hints', () => {
  const stderr = 'hint: use git stash\nerror: Your local changes to the following files would be overwritten by merge:\n\tsrc/a.ts\nAborting\n';
  assert.match(logic.summarizeGitError('', stderr), /^error: Your local changes/);
  assert.equal(logic.summarizeGitError('Auto-merging a\nCONFLICT (content): Merge conflict in a\n', ''), 'CONFLICT (content): Merge conflict in a');
  assert.equal(logic.summarizeGitError('', ''), 'git merge failed');
});
