import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as git from '../src/git.mjs';
import { startWebServer } from '../src/web-server.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function initRepoWithOrigin(baseDir, name) {
  const bare = path.join(baseDir, `${name}-origin.git`);
  const repo = path.join(baseDir, name);
  fs.mkdirSync(bare, { recursive: true });
  fs.mkdirSync(repo, { recursive: true });

  await git.runGit(bare, ['init', '--bare', '-b', 'main']);
  await git.runGit(repo, ['init', '-b', 'main']);
  await git.runGit(repo, ['config', 'user.email', 'test@example.com']);
  await git.runGit(repo, ['config', 'user.name', 'Test User']);
  await git.runGit(repo, ['remote', 'add', 'origin', bare]);

  fs.writeFileSync(path.join(repo, 'README.md'), 'init\n');
  await git.runGit(repo, ['add', '.']);
  await git.runGit(repo, ['commit', '-m', 'Initial commit']);
  await git.runGit(repo, ['push', '-u', 'origin', 'main']);

  return { bare, repo };
}

function writeHook(repo, hookName, scriptBody) {
  const hookPath = path.join(repo, '.git', 'hooks', hookName);
  fs.writeFileSync(hookPath, scriptBody, { mode: 0o755 });
}

test('integration: multi-repo discovery, merge autostash, conflict + abort, hooks bypass commit & push, log & patch', async () => {
  const tmp = makeTempDir('zed-mrm-it-');
  const prevStateDir = process.env.ZED_MRM_STATE_DIR;
  process.env.ZED_MRM_STATE_DIR = path.join(tmp, 'state');

  try {
    const workspace = path.join(tmp, 'workspace');
    fs.mkdirSync(workspace, { recursive: true });

    const { bare: bareA, repo: repoA } = await initRepoWithOrigin(workspace, 'repo-a');
    const { repo: repoB } = await initRepoWithOrigin(workspace, 'repo-b');

    // Move bareA's remote 'develop' ahead of repoA's 'main'
    const otherClone = path.join(tmp, 'other-clone');
    await git.runGit(tmp, ['clone', bareA, otherClone]);
    await git.runGit(otherClone, ['config', 'user.email', 'other@example.com']);
    await git.runGit(otherClone, ['config', 'user.name', 'Other User']);
    await git.runGit(otherClone, ['checkout', '-b', 'develop']);
    fs.writeFileSync(path.join(otherClone, 'from-develop.txt'), 'hello from develop\n');
    await git.runGit(otherClone, ['add', '.']);
    await git.runGit(otherClone, ['commit', '-m', 'Add from-develop.txt']);
    await git.runGit(otherClone, ['push', '-u', 'origin', 'develop']);

    // Discover repos (skips bare .git dirs or finds working repos)
    const discovered = git.discoverRepos(workspace);
    assert.ok(discovered.includes(repoA));
    assert.ok(discovered.includes(repoB));

    // Fetch & inspect repoA against origin/develop
    const fetchRes = await git.fetchRepo(repoA);
    assert.equal(fetchRes.ok, true);
    const inspA = await git.inspectRepo(repoA, 'origin/develop');
    assert.deepEqual(inspA.counts, { ahead: 0, behind: 1 });
    assert.equal(inspA.status.canMerge, true);

    // Dirty tracked file in repoA, merge with --autostash
    fs.writeFileSync(path.join(repoA, 'README.md'), 'init\nlocal edit\n');
    const mergeRes = await git.mergeRepo(repoA, 'origin/develop');
    assert.equal(mergeRes.outcome, 'merged');
    assert.equal(fs.readFileSync(path.join(repoA, 'from-develop.txt'), 'utf8'), 'hello from develop\n');
    assert.equal(fs.readFileSync(path.join(repoA, 'README.md'), 'utf8'), 'init\nlocal edit\n');

    // Failing pre-commit hook blocked without bypass, succeeds with bypassHooks=true
    writeHook(repoA, 'pre-commit', '#!/bin/sh\necho "lint error in pre-commit" >&2\nexit 1\n');
    fs.writeFileSync(path.join(repoA, 'untracked.txt'), 'new file\n');

    const failCommit = await git.commitRepo(repoA, 'feat: test commit', false);
    assert.equal(failCommit.kind, 'failed');
    if (failCommit.kind === 'failed') {
      assert.match(failCommit.detail, /lint error in pre-commit/);
    }

    const okCommit = await git.commitRepo(repoA, 'feat: test commit', true);
    assert.equal(okCommit.kind, 'committed');

    // Failing pre-push hook blocked without bypass, succeeds with bypassHooks=true
    writeHook(repoA, 'pre-push', '#!/bin/sh\necho "pre-push rejected" >&2\nexit 1\n');
    const inspAfterCommit = await git.inspectRepo(repoA, 'origin/develop');
    assert.equal(inspAfterCommit.canPush, true);
    assert.ok(inspAfterCommit.pushTarget);

    const failPush = await git.pushRepo(repoA, inspAfterCommit.pushTarget, false);
    assert.equal(failPush.kind, 'failed');

    const okPush = await git.pushRepo(repoA, inspAfterCommit.pushTarget, true);
    assert.equal(okPush.kind, 'pushed');

    // Conflict + abort test on repoB
    await git.runGit(repoB, ['checkout', '-b', 'branch-conflict']);
    fs.writeFileSync(path.join(repoB, 'README.md'), 'from branch-conflict\n');
    await git.runGit(repoB, ['commit', '-am', 'conflict branch change']);
    await git.runGit(repoB, ['checkout', 'main']);
    fs.writeFileSync(path.join(repoB, 'README.md'), 'from main\n');
    await git.runGit(repoB, ['commit', '-am', 'main change']);

    const conflictMerge = await git.mergeRepo(repoB, 'branch-conflict');
    assert.equal(conflictMerge.outcome, 'conflicts');
    const conflictInsp = await git.inspectRepo(repoB, 'branch-conflict');
    assert.equal(conflictInsp.state, 'merging');
    assert.equal(conflictInsp.status.canAbort, true);

    const abortRes = await git.abortMerge(repoB);
    assert.equal(abortRes.ok, true);
    const afterAbort = await git.inspectRepo(repoB, 'branch-conflict');
    assert.equal(afterAbort.state, 'normal');

    // Log, detail, diff, patch
    const logData = await git.readLog(repoA, 'ALL', 20);
    assert.ok(logData.entries.length >= 2);
    const latest = logData.entries[0];
    const detail = await git.readCommitDetail(repoA, latest.hash);
    assert.ok(detail.files.length >= 1);
    const diffText = await git.readFileDiff(repoA, detail.parent, latest.hash, detail.files[0]);
    assert.match(diffText, /diff --git/);
    const patch = await git.buildPatch(repoA, [latest.hash]);
    assert.match(patch, /From /);

    // Web server smoke test + CSRF token enforcement
    const { server, url } = await startWebServer({ roots: [repoA, repoB], port: 0, openBrowser: false });
    try {
      const htmlRes = await fetch(url);
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      const tokenMatch = html.match(/name="zed-mrm-token" content="([^"]+)"/);
      assert.ok(tokenMatch);
      const token = tokenMatch[1];

      const unauth = await fetch(`${url}api/state`);
      assert.equal(unauth.status, 403);

      const auth = await fetch(`${url}api/state`, { headers: { 'X-Zed-Mrm-Token': token } });
      assert.equal(auth.status, 200);
      const payload = await auth.json();
      assert.equal(payload.repositories.length, 2);

      // Verify commit-detail + file-diff (normal commit and root commit)
      const rootCommit = logData.entries[logData.entries.length - 1];
      const rootDetailRes = await fetch(
        `${url}api/commit-detail?repo=${encodeURIComponent(repoA)}&hash=${encodeURIComponent(rootCommit.hash)}`,
        { headers: { 'X-Zed-Mrm-Token': token } },
      );
      assert.equal(rootDetailRes.status, 200);
      const rootDetail = await rootDetailRes.json();
      assert.ok(rootDetail.files.length >= 1);

      const f0 = rootDetail.files[0];
      const diffRes = await fetch(
        `${url}api/file-diff?repo=${encodeURIComponent(repoA)}&parent=${encodeURIComponent(rootDetail.parent)}&hash=${encodeURIComponent(rootCommit.hash)}&path=${encodeURIComponent(f0.path)}&oldPath=${encodeURIComponent(f0.oldPath)}&status=${encodeURIComponent(f0.status)}`,
        { headers: { 'X-Zed-Mrm-Token': token } },
      );
      assert.equal(diffRes.status, 200);
      const diffPayload = await diffRes.json();
      assert.equal(diffPayload.binary, false);
      assert.match(diffPayload.diff, /@@ -0,0 \+1/);
      assert.equal(diffPayload.before, '');
      assert.match(diffPayload.after, /init/);

      // Verify repo-files (changed & unchanged), stage, working-diff, selective commit, stash, checkout
      fs.writeFileSync(path.join(repoB, 'extra-untracked.txt'), 'hello world\n');
      fs.writeFileSync(path.join(repoB, 'README.md'), 'modified readme\n');
      const filesRes = await fetch(`${url}api/repo-files?repo=${encodeURIComponent(repoB)}&includeUnchanged=true`, {
        headers: { 'X-Zed-Mrm-Token': token },
      });
      assert.equal(filesRes.status, 200);
      const filesJson = await filesRes.json();
      assert.equal(filesJson.changed.length, 2);
      assert.ok(filesJson.localBranches.includes('main'));

      const wDiffRes = await fetch(
        `${url}api/working-diff?repo=${encodeURIComponent(repoB)}&path=${encodeURIComponent('extra-untracked.txt')}&untracked=true`,
        { headers: { 'X-Zed-Mrm-Token': token } },
      );
      const wDiff = await wDiffRes.json();
      assert.match(wDiff.diff, /\+hello world/);

      // Commit only extra-untracked.txt while leaving README.md modified
      const selCommit = await git.commitRepo(repoB, 'feat: selective commit', true, { paths: ['extra-untracked.txt'] });
      assert.equal(selCommit.kind, 'committed');
      const afterSel = await git.readRepoFiles(repoB, true);
      assert.equal(afterSel.changed.length, 1);
      assert.equal(afterSel.changed[0].path, 'README.md');
      assert.ok(afterSel.unchanged.includes('extra-untracked.txt'));

      // Stash push & pop
      assert.equal((await git.stashOp(repoB, 'push', 'wip')).ok, true);
      assert.equal((await git.readRepoFiles(repoB, true)).stashCount, 1);
      assert.equal((await git.stashOp(repoB, 'pop')).ok, true);

      // Discard README.md change
      assert.equal((await git.discardFiles(repoB, ['README.md'], [])).ok, true);
      assert.equal((await git.readRepoFiles(repoB, true)).changed.length, 0);

      // Checkout new branch
      assert.equal((await git.checkoutBranch(repoB, 'feat/new-branch', true)).ok, true);
      assert.equal((await git.readRepoFiles(repoB, false)).currentBranch, 'feat/new-branch');
    } finally {
      server.close();
    }

    // MCP server stdio smoke test
    const mcpPath = path.resolve(new URL('../src/mcp-server.mjs', import.meta.url).pathname);
    const mcpOut = await new Promise((resolve, reject) => {
      const child = spawn('node', [mcpPath], {
        env: { ...process.env, ZED_MRM_ROOTS: `${repoA}${path.delimiter}${repoB}` },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const responses = [];
      let buf = '';
      child.stdout.on('data', (d) => {
        buf += String(d);
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const l of lines) {
          if (l.trim()) responses.push(JSON.parse(l));
        }
        if (responses.length >= 3) {
          child.kill();
          resolve(responses);
        }
      });
      child.on('error', reject);
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } }) + '\n');
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'mrm_status', arguments: {} } }) + '\n');
    });

    assert.equal(mcpOut[0].result.serverInfo.name, 'zed-mrm');
    assert.ok(mcpOut[1].result.tools.some((t) => t.name === 'mrm_merge'));
    const statusJson = JSON.parse(mcpOut[2].result.content[0].text);
    assert.equal(statusJson.repositories.length, 2);
  } finally {
    if (prevStateDir === undefined) delete process.env.ZED_MRM_STATE_DIR;
    else process.env.ZED_MRM_STATE_DIR = prevStateDir;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
