import test from 'node:test';
import assert from 'node:assert/strict';
import * as logic from '../src/logic.mjs';

test('parseLeftRightCount parses ahead and behind counts', () => {
  assert.deepEqual(logic.parseLeftRightCount('3\t12\n'), { ahead: 3, behind: 12 });
  assert.deepEqual(logic.parseLeftRightCount('0 0'), { ahead: 0, behind: 0 });
  assert.equal(logic.parseLeftRightCount('bad'), undefined);
  assert.equal(logic.parseLeftRightCount('1 2 3'), undefined);
});

test('parsePorcelain counts tracked, untracked, and conflicts', () => {
  const sample = [
    ' M src/a.js',
    'A  src/b.js',
    'UU src/conflict.js',
    '?? new-file.txt',
    '?? another.txt',
  ].join('\n');
  assert.deepEqual(logic.parsePorcelain(sample), {
    tracked: 3,
    untracked: 2,
    total: 5,
    conflicts: 1,
  });
});

test('parseRefs separates local and remote branches and ignores HEAD', () => {
  const raw = [
    'refs/heads/main',
    'refs/heads/feature/x',
    'refs/remotes/origin/HEAD',
    'refs/remotes/origin/develop',
    'refs/remotes/upstream/main',
  ].join('\n');
  assert.deepEqual(logic.parseRefs(raw), {
    local: ['main', 'feature/x'],
    remote: ['origin/develop', 'upstream/main'],
  });
});

test('orderSources places preferred first, then sorted remotes, then sorted locals', () => {
  const ordered = logic.orderSources(['zeta', 'alpha'], ['origin/main', 'origin/develop', 'origin/HEAD'], 'origin/develop');
  assert.deepEqual(ordered, ['origin/develop', 'origin/main', 'alpha', 'zeta']);
});

test('statusFor handles all repository states', () => {
  assert.equal(
    logic.statusFor({ state: 'detached', source: 'origin/develop', sourceExists: true, counts: undefined, changedFiles: 0 }).canMerge,
    false,
  );
  const merging = logic.statusFor({
    state: 'merging',
    source: 'origin/develop',
    sourceExists: true,
    counts: undefined,
    changedFiles: 1,
    conflicts: 2,
  });
  assert.equal(merging.canMerge, false);
  assert.equal(merging.canAbort, true);
  assert.match(merging.text, /2 conflicted files/);

  const upToDate = logic.statusFor({
    state: 'normal',
    source: 'origin/develop',
    sourceExists: true,
    counts: { ahead: 2, behind: 0 },
    changedFiles: 0,
  });
  assert.equal(upToDate.severity, 'ok');
  assert.equal(upToDate.canMerge, false);

  const behindDirty = logic.statusFor({
    state: 'normal',
    source: 'origin/develop',
    sourceExists: true,
    counts: { ahead: 0, behind: 4 },
    changedFiles: 2,
  });
  assert.equal(behindDirty.canMerge, true);
  assert.equal(behindDirty.severity, 'warning');
  assert.match(behindDirty.text, /4 commits to merge · 2 local changes/);
});

test('commitPlan includes hook bypass flags and env when requested', () => {
  const normal = logic.commitPlan('fix: bug', false, '/dev/null');
  assert.deepEqual(normal.commit.args, ['commit', '-m', 'fix: bug']);
  assert.deepEqual(normal.commit.env, {});

  const bypassed = logic.commitPlan('fix: bug', true, '/dev/null');
  assert.deepEqual(bypassed.commit.args, ['-c', 'core.hooksPath=/dev/null', 'commit', '--no-verify', '-m', 'fix: bug']);
  assert.deepEqual(bypassed.commit.env, { HUSKY: '0' });
});

test('parseCommitHash extracts short or full commit hash', () => {
  assert.equal(logic.parseCommitHash('[main abc1234] feat: test'), 'abc1234');
  assert.equal(logic.parseCommitHash('[main (root-commit) 12345678] init'), '12345678');
  assert.equal(logic.parseCommitHash('nothing'), undefined);
});

test('pushTarget selects upstream, origin, or single remote', () => {
  assert.deepEqual(logic.pushTarget('feat', 'upstream', 'feat', ['origin', 'upstream']), {
    remote: 'upstream',
    remoteBranch: 'feat',
    setUpstream: false,
    display: 'upstream/feat',
  });
  assert.deepEqual(logic.pushTarget('feat', undefined, undefined, ['fork', 'origin']), {
    remote: 'origin',
    remoteBranch: 'feat',
    setUpstream: true,
    display: 'origin/feat',
  });
  assert.deepEqual(logic.pushTarget('feat', undefined, undefined, ['only']), {
    remote: 'only',
    remoteBranch: 'feat',
    setUpstream: true,
    display: 'only/feat',
  });
  assert.equal(logic.pushTarget('feat', undefined, undefined, ['a', 'b']), undefined);
});

test('parsePushResult handles pushed, upToDate, and rejected', () => {
  const target = { remote: 'origin', remoteBranch: 'main', setUpstream: false, display: 'origin/main' };
  assert.deepEqual(logic.parsePushResult(0, '=\trefs/heads/main:refs/heads/main\t[up to date]\n', '', target), {
    kind: 'upToDate',
  });
  const rejected = logic.parsePushResult(
    1,
    '!\trefs/heads/main:refs/heads/main\t[rejected] (non-fast-forward)\n',
    '',
    target,
  );
  assert.equal(rejected.kind, 'rejected');
  if (rejected.kind === 'rejected') {
    assert.match(rejected.message, /rejected/);
    assert.match(rejected.message, /non-fast-forward/);
  }
  const pushed = logic.parsePushResult(0, ' \trefs/heads/main:refs/heads/main\tabc123..def456\n', '', target);
  assert.deepEqual(pushed, { kind: 'pushed', target: 'origin/main', range: 'abc123..def456' });
});

test('parseLog, refKindFor, patchFileName, parseChangedFiles, and difftoolMode work', () => {
  const record = [
    '0123456789abcdef0123456789abcdef01234567',
    '0123456',
    'Ada Lovelace',
    'ada@example.com',
    '2026-01-01T12:00:00+00:00',
    'Ada Lovelace',
    'HEAD -> main, origin/main, tag: v1.0',
    'Fix: weird spaces & symbols!',
  ].join('\u001f') + '\u001e';

  const entries = logic.parseLog(record);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].shortHash, '0123456');
  assert.deepEqual(entries[0].refs, ['main', 'origin/main', 'tag: v1.0']);
  assert.equal(logic.refKindFor(entries[0].refs, ['origin']), 'local + remote');
  assert.equal(logic.patchFileName(entries[0]), '0123456-fix-weird-spaces-symbols.patch');
  assert.equal(logic.logEntryMatches(entries[0], 'lovelace'), true);
  assert.equal(logic.logEntryMatches(entries[0], 'nonexistent'), false);

  const changed = logic.parseChangedFiles('1111111 2222222\nM\tsrc/a.js\nR100\told.js\tnew.js\n');
  assert.equal(changed.parent, '1111111');
  assert.equal(changed.files.length, 2);
  assert.equal(changed.files[1].label, 'R  old.js → new.js');

  assert.deepEqual(logic.difftoolMode('meld', 'vimdiff'), ['--gui']);
  assert.deepEqual(logic.difftoolMode('', 'opendiff'), []);
  assert.equal(logic.difftoolMode('', 'vimdiff'), undefined);
});
