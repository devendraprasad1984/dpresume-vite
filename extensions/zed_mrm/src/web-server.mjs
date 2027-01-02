// @ts-check
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_SOURCE,
  LOG_SCOPES,
  commitReport,
  commitStatus,
  groupBySource,
  patchFileName,
  pushReport,
  pushStatus,
} from './logic.mjs';
import {
  abortMerge,
  buildPatch,
  checkoutBranch,
  commitRepo,
  discardFiles,
  discoverRepos,
  fetchRepo,
  inspectRepo,
  launchDifftool,
  mergeRepo,
  pullRepo,
  pushRepo,
  readCommitDetail,
  readFileDiffDetail,
  readLog,
  readRepoFiles,
  readWorkingDiff,
  stageFiles,
  stashOp,
} from './git.mjs';
import { loadPrefs, loadRecentWorkspaces, recordRecentWorkspace, savePrefs } from './state.mjs';

const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');

/**
 * @param {http.IncomingMessage} req
 * @returns {Promise<any>}
 */
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 2 * 1024 * 1024) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

/**
 * @param {http.ServerResponse} res
 * @param {number} statusCode
 * @param {unknown} payload
 */
function json(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/**
 * @param {string} url
 */
export function openInBrowser(url) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
  child.unref();
}

/**
 * Starts the local Multi-Repo Merge HTTP + UI server on 127.0.0.1.
 * @param {{ roots: string[], port?: number, openBrowser?: boolean }} options
 */
export async function startWebServer(options) {
  let roots = options.roots.map((r) => path.resolve(r));
  recordRecentWorkspace(roots);
  const sessionToken = crypto.randomBytes(18).toString('hex');

  const getWorkspaceKey = () => roots.join(path.delimiter);
  const getRepos = () => discoverRepos(roots);

  /** @param {Record<string, string>} [perRepoSource] */
  async function getWorkspaceSnapshot(perRepoSource = {}) {
    const workspaceKey = getWorkspaceKey();
    const prefs = loadPrefs(workspaceKey);
    const repos = getRepos();
    const inspections = await Promise.all(
      repos.map((repoRoot) => {
        const source = perRepoSource[repoRoot] ?? prefs.source ?? DEFAULT_SOURCE;
        return inspectRepo(repoRoot, source, prefs.source);
      }),
    );
    const allSources = [...new Set(inspections.flatMap((r) => r.sources))];
    return {
      roots,
      recentRoots: loadRecentWorkspaces(),
      preferredSource: prefs.source,
      bypassHooks: prefs.bypassHooks,
      bypassPushHooks: prefs.bypassPushHooks,
      logRepo: prefs.logRepo && repos.includes(prefs.logRepo) ? prefs.logRepo : repos[0] ?? null,
      logScope: prefs.logScope ?? 'ALL',
      allSources,
      repositories: inspections,
    };
  }

  /** @type {Record<string, string>} */
  const rowSources = {};

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = reqUrl.pathname;

      if (req.method === 'GET' && pathname === '/') {
        const html = fs.readFileSync(path.join(WEB_DIR, 'index.html'), 'utf8')
          .replace('__MRM_TOKEN__', sessionToken);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(html);
        return;
      }

      if (req.method === 'GET' && (pathname === '/styles.css' || pathname === '/app.js')) {
        const filePath = path.join(WEB_DIR, pathname.slice(1));
        const contentType = pathname.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8';
        res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
        res.end(fs.readFileSync(filePath, 'utf8'));
        return;
      }

      if (pathname.startsWith('/api/')) {
        if (req.headers['x-mrm-token'] !== sessionToken) {
          json(res, 403, { error: 'Invalid session token' });
          return;
        }
      }

      if (req.method === 'GET' && pathname === '/api/state') {
        json(res, 200, await getWorkspaceSnapshot(rowSources));
        return;
      }

      if (req.method === 'POST' && pathname === '/api/roots') {
        const body = await readJsonBody(req);
        if (Array.isArray(body.roots) && body.roots.length > 0) {
          const cleaned = body.roots.map((/** @type {string} */ r) => path.resolve(String(r)));
          recordRecentWorkspace(cleaned);
          if (body.append) {
            for (const f of cleaned) {
              if (!roots.includes(f)) roots.push(f);
            }
          } else {
            roots = cleaned;
          }
        }
        json(res, 200, await getWorkspaceSnapshot(rowSources));
        return;
      }

      if (req.method === 'POST' && pathname === '/api/prefs') {
        const body = await readJsonBody(req);
        const workspaceKey = getWorkspaceKey();
        const patch = {};
        if (typeof body.source === 'string' && body.source.trim()) {
          patch.source = body.source.trim();
          for (const repo of getRepos()) rowSources[repo] = patch.source;
        }
        if (typeof body.bypassHooks === 'boolean') patch.bypassHooks = body.bypassHooks;
        if (typeof body.bypassPushHooks === 'boolean') patch.bypassPushHooks = body.bypassPushHooks;
        if (typeof body.logRepo === 'string') patch.logRepo = body.logRepo;
        if (typeof body.logScope === 'string' && body.logScope in LOG_SCOPES) patch.logScope = body.logScope;
        savePrefs(workspaceKey, patch);
        json(res, 200, await getWorkspaceSnapshot(rowSources));
        return;
      }

      if (req.method === 'POST' && pathname === '/api/row-source') {
        const body = await readJsonBody(req);
        if (typeof body.repo === 'string' && typeof body.source === 'string') {
          rowSources[body.repo] = body.source.trim();
        }
        json(res, 200, await getWorkspaceSnapshot(rowSources));
        return;
      }

      if (req.method === 'POST' && pathname === '/api/fetch') {
        const body = await readJsonBody(req);
        const repos = Array.isArray(body.repos) && body.repos.length ? body.repos : getRepos();
        const results = await Promise.all(repos.map(async (/** @type {string} */ r) => ({
          repo: path.basename(r),
          root: r,
          ...(await fetchRepo(r)),
        })));
        json(res, 200, { results, state: await getWorkspaceSnapshot(rowSources) });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/merge') {
        const body = await readJsonBody(req);
        const prefs = loadPrefs(getWorkspaceKey());
        /** @type {Array<{ repo: string, source?: string }>} */
        const items = Array.isArray(body.items) ? body.items : [];
        const groups = groupBySource(items, (it) => it.source ?? rowSources[it.repo] ?? prefs.source);
        const results = [];
        for (const [source, group] of groups.entries()) {
          const batch = await Promise.all(
            group.map(async (it) => ({
              repo: path.basename(it.repo),
              root: it.repo,
              source,
              ...(await mergeRepo(it.repo, source)),
            })),
          );
          results.push(...batch);
        }
        json(res, 200, { results, state: await getWorkspaceSnapshot(rowSources) });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/abort') {
        const body = await readJsonBody(req);
        const repo = String(body.repo || '');
        const outcome = await abortMerge(repo);
        json(res, 200, { outcome, state: await getWorkspaceSnapshot(rowSources) });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/commit') {
        const body = await readJsonBody(req);
        const message = String(body.message ?? '');
        const bypassHooks = Boolean(body.bypassHooks);
        const amend = Boolean(body.amend);
        const files = Array.isArray(body.files) ? body.files.map(String) : undefined;
        const workspaceKey = getWorkspaceKey();
        savePrefs(workspaceKey, { bypassHooks });
        /** @type {string[]} */
        const repos = Array.isArray(body.repos) ? body.repos : [];
        const singleRepoOpts = repos.length === 1 ? { amend, paths: files } : {};
        /** @type {Array<{ name: string, root: string, outcome: import('./logic.mjs').CommitOutcome, statusText: string }>} */
        const results = [];
        for (const repo of repos) {
          const outcome = await commitRepo(repo, message, bypassHooks, singleRepoOpts);
          results.push({
            name: path.basename(repo),
            root: repo,
            outcome,
            statusText: commitStatus(outcome, bypassHooks).text,
          });
        }
        json(res, 200, {
          report: commitReport(results.map((r) => ({ name: r.name, outcome: r.outcome }))),
          results,
          state: await getWorkspaceSnapshot(rowSources),
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/repo-files') {
        const repo = reqUrl.searchParams.get('repo') || '';
        const includeUnchanged = reqUrl.searchParams.get('includeUnchanged') !== 'false';
        json(res, 200, await readRepoFiles(repo, includeUnchanged));
        return;
      }

      if (req.method === 'GET' && pathname === '/api/working-diff') {
        const repo = reqUrl.searchParams.get('repo') || '';
        const filePath = reqUrl.searchParams.get('path') || '';
        const untracked = reqUrl.searchParams.get('untracked') === 'true';
        json(res, 200, await readWorkingDiff(repo, filePath, untracked));
        return;
      }

      if (req.method === 'POST' && pathname === '/api/stage') {
        const body = await readJsonBody(req);
        const outcome = await stageFiles(String(body.repo || ''), Array.isArray(body.paths) ? body.paths : [], Boolean(body.stage));
        json(res, 200, { outcome, state: await getWorkspaceSnapshot(rowSources) });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/discard') {
        const body = await readJsonBody(req);
        const outcome = await discardFiles(
          String(body.repo || ''),
          Array.isArray(body.trackedPaths) ? body.trackedPaths : [],
          Array.isArray(body.untrackedPaths) ? body.untrackedPaths : [],
        );
        json(res, 200, { outcome, state: await getWorkspaceSnapshot(rowSources) });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/pull') {
        const body = await readJsonBody(req);
        const repos = Array.isArray(body.repos) && body.repos.length ? body.repos : getRepos();
        const results = await Promise.all(repos.map(async (/** @type {string} */ r) => ({
          repo: path.basename(r),
          root: r,
          ...(await pullRepo(r)),
        })));
        json(res, 200, { results, state: await getWorkspaceSnapshot(rowSources) });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/checkout') {
        const body = await readJsonBody(req);
        const outcome = await checkoutBranch(String(body.repo || ''), String(body.branch || ''), Boolean(body.create));
        json(res, 200, { outcome, state: await getWorkspaceSnapshot(rowSources) });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/stash') {
        const body = await readJsonBody(req);
        const action = body.action === 'pop' ? 'pop' : 'push';
        const outcome = await stashOp(String(body.repo || ''), action, body.message);
        json(res, 200, { outcome, state: await getWorkspaceSnapshot(rowSources) });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/push') {
        const body = await readJsonBody(req);
        const bypassHooks = Boolean(body.bypassHooks);
        const workspaceKey = getWorkspaceKey();
        savePrefs(workspaceKey, { bypassPushHooks: bypassHooks });
        const prefs = loadPrefs(workspaceKey);
        /** @type {string[]} */
        const repos = Array.isArray(body.repos) ? body.repos : [];
        const inspections = await Promise.all(
          repos.map((r) => inspectRepo(r, rowSources[r] ?? prefs.source, prefs.source)),
        );
        const results = [];
        for (const insp of inspections) {
          if (!insp.pushTarget) continue;
          const outcome = await pushRepo(insp.root, insp.pushTarget, bypassHooks);
          results.push({
            name: insp.name,
            root: insp.root,
            outcome,
            statusText: pushStatus(outcome, bypassHooks).text,
          });
        }
        json(res, 200, {
          report: pushReport(results.map((r) => ({ name: r.name, outcome: r.outcome }))),
          results,
          state: await getWorkspaceSnapshot(rowSources),
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/log') {
        const repo = reqUrl.searchParams.get('repo') || '';
        const scopeParam = reqUrl.searchParams.get('scope') || 'ALL';
        const scope = scopeParam in LOG_SCOPES ? /** @type {keyof typeof LOG_SCOPES} */ (scopeParam) : 'ALL';
        const limit = Math.min(Number(reqUrl.searchParams.get('limit') || 2000) || 2000, 2000);
        savePrefs(getWorkspaceKey(), { logRepo: repo, logScope: scope });
        const data = await readLog(repo, scope, limit);
        json(res, 200, data);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/commit-detail') {
        const repo = reqUrl.searchParams.get('repo') || '';
        const hash = reqUrl.searchParams.get('hash') || '';
        json(res, 200, await readCommitDetail(repo, hash));
        return;
      }

      if (req.method === 'GET' && pathname === '/api/file-diff') {
        const repo = reqUrl.searchParams.get('repo') || '';
        const parent = reqUrl.searchParams.get('parent') || '';
        const hash = reqUrl.searchParams.get('hash') || '';
        const filePath = reqUrl.searchParams.get('path') || '';
        const oldPath = reqUrl.searchParams.get('oldPath') || filePath;
        const status = reqUrl.searchParams.get('status') || 'M';
        const data = await readFileDiffDetail(repo, parent, hash, { status, oldPath, path: filePath });
        json(res, 200, data);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/difftool') {
        const body = await readJsonBody(req);
        const result = await launchDifftool(body.repo, body.parent, body.hash, {
          oldPath: body.oldPath || body.path,
          path: body.path,
        });
        json(res, 200, result);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/patch') {
        const body = await readJsonBody(req);
        const repo = String(body.repo || '');
        const hashes = Array.isArray(body.hashes) ? body.hashes.map(String) : [];
        const patch = await buildPatch(repo, hashes);
        const filename = hashes.length === 1 && body.subject
          ? patchFileName({ shortHash: hashes[0].slice(0, 7), subject: String(body.subject) })
          : `${path.basename(repo)}-${hashes.length}-commits.patch`;
        json(res, 200, { patch, filename });
        return;
      }

      json(res, 404, { error: 'Not found' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      json(res, 500, { error: msg });
    }
  });

  await new Promise((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : (options.port ?? 0);
  const url = `http://127.0.0.1:${port}/`;

  if (options.openBrowser !== false) {
    openInBrowser(url);
  }

  return { server, url, port };
}
