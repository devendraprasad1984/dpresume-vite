// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_SOURCE,
  LOG_SCOPES,
  commitReport,
  commitStatus,
  groupBySource,
  logEntryMatches,
  pushReport,
  pushStatus,
} from './logic.mjs';
import {
  abortMerge,
  buildPatch,
  commitRepo,
  discoverRepos,
  fetchRepo,
  inspectRepo,
  mergeRepo,
  pushRepo,
  readCommitDetail,
  readFileDiff,
  readLog,
} from './git.mjs';
import { loadPrefs, savePrefs } from './state.mjs';

const SERVER_INFO = { name: 'mrm_dev', version: '0.1.0' };
const PROTOCOL_VERSION = '2024-11-05';

/**
 * Resolves workspace roots from explicit args, MRM_ROOTS/ZED_MRM_ROOTS env, or process.cwd().
 * @param {string[] | undefined} argRoots
 * @returns {{ roots: string[], workspaceKey: string }}
 */
function resolveWorkspace(argRoots) {
  const rawEnv = process.env.MRM_ROOTS || process.env.ZED_MRM_ROOTS || '';
  const envRoots = rawEnv
    ? rawEnv.split(path.delimiter).map((s) => s.trim()).filter(Boolean)
    : [];
  const raw = argRoots && argRoots.length > 0 ? argRoots : envRoots.length > 0 ? envRoots : [process.cwd()];
  const roots = raw.map((r) => path.resolve(r));
  return { roots, workspaceKey: roots.join(path.delimiter) };
}

/**
 * Resolves repositories from explicit repo paths or discovery under workspace roots.
 * @param {{ repos?: string[], roots?: string[] }} args
 */
function resolveRepos(args) {
  const { roots, workspaceKey } = resolveWorkspace(args.roots);
  if (args.repos && args.repos.length > 0) {
    return { repos: args.repos.map((r) => path.resolve(r)), workspaceKey };
  }
  return { repos: discoverRepos(roots), workspaceKey };
}

const TOOLS = [
  {
    name: 'mrm_status',
    description:
      'Discover Git repositories in the workspace and inspect each repository: current branch, behind/ahead counts vs target branch, local changes, merge/commit/push readiness.',
    inputSchema: {
      type: 'object',
      properties: {
        roots: { type: 'array', items: { type: 'string' }, description: 'Workspace root directories to scan for Git repos (defaults to CWD / ZED_MRM_ROOTS).' },
        repos: { type: 'array', items: { type: 'string' }, description: 'Explicit Git repository paths (skips recursive discovery).' },
        source: { type: 'string', description: 'Branch to compare/merge from (e.g. origin/develop). Saves as workspace preference when provided.' },
      },
    },
  },
  {
    name: 'mrm_fetch',
    description: 'Run `git fetch --all --prune` across all discovered or specified repositories.',
    inputSchema: {
      type: 'object',
      properties: {
        roots: { type: 'array', items: { type: 'string' } },
        repos: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  {
    name: 'mrm_merge',
    description: 'Merge a branch (with --autostash --no-edit) into one or more repositories, or abort an in-progress merge.',
    inputSchema: {
      type: 'object',
      properties: {
        roots: { type: 'array', items: { type: 'string' } },
        repos: { type: 'array', items: { type: 'string' }, description: 'Target repository paths. If omitted, merges all mergeable repositories.' },
        source: { type: 'string', description: 'Branch to merge from (defaults to saved preference or origin/develop).' },
        abort: { type: 'boolean', description: 'If true, runs `git merge --abort` on the target repositories instead of merging.' },
      },
    },
  },
  {
    name: 'mrm_commit',
    description:
      'Stage all changes (`git add --all`) and commit across specified repositories (or all repositories with local changes). Supports bypassing hooks (--no-verify + core.hooksPath=/dev/null + HUSKY=0). Continues on failure.',
    inputSchema: {
      type: 'object',
      required: ['message'],
      properties: {
        message: { type: 'string', description: 'Commit message.' },
        repos: { type: 'array', items: { type: 'string' }, description: 'Repository paths. If omitted, commits every repo with local changes.' },
        roots: { type: 'array', items: { type: 'string' } },
        bypassHooks: { type: 'boolean', description: 'Skip pre-commit, commit-msg, post-commit, and husky hooks.' },
      },
    },
  },
  {
    name: 'mrm_push',
    description:
      'Push the current branch to its upstream (or create same-named branch on origin/only remote with --set-upstream) across repositories. Never force-pushes. Continues on failure.',
    inputSchema: {
      type: 'object',
      properties: {
        repos: { type: 'array', items: { type: 'string' }, description: 'Repository paths. If omitted, pushes every repo with commits ahead or a new branch.' },
        roots: { type: 'array', items: { type: 'string' } },
        bypassHooks: { type: 'boolean', description: 'Skip pre-push and husky hooks (--no-verify).' },
      },
    },
  },
  {
    name: 'mrm_log',
    description: 'Read commit history for one repository, inspect a commit\'s changed files, or read a file diff.',
    inputSchema: {
      type: 'object',
      required: ['repo'],
      properties: {
        repo: { type: 'string', description: 'Path to the Git repository.' },
        scope: { type: 'string', enum: ['CURRENT', 'LOCAL', 'REMOTE', 'ALL'], description: 'Which refs to walk (default ALL).' },
        query: { type: 'string', description: 'Filter commits by hash, author, message, branch, or date.' },
        limit: { type: 'number', description: 'Maximum commits to fetch (default 100).' },
        hash: { type: 'string', description: 'When provided, inspects that commit\'s metadata and changed files instead of listing log.' },
        diffFile: { type: 'string', description: 'When combined with `hash`, returns the unified diff for that file path.' },
      },
    },
  },
  {
    name: 'mrm_create_patch',
    description: 'Generate an email-format patch for one or more commits in a repository.',
    inputSchema: {
      type: 'object',
      required: ['repo', 'hashes'],
      properties: {
        repo: { type: 'string', description: 'Path to the Git repository.' },
        hashes: { type: 'array', items: { type: 'string' }, description: 'Commit hashes (oldest first recommended).' },
        outputPath: { type: 'string', description: 'Optional file path to save the patch.' },
      },
    },
  },
];

/**
 * @param {string} name
 * @param {Record<string, any>} args
 */
async function handleToolCall(name, args) {
  switch (name) {
    case 'mrm_status': {
      const { repos, workspaceKey } = resolveRepos(args);
      const prefs = loadPrefs(workspaceKey);
      const source = typeof args.source === 'string' && args.source.trim()
        ? args.source.trim()
        : process.env.MRM_DEFAULT_SOURCE || process.env.ZED_MRM_DEFAULT_SOURCE || prefs.source || DEFAULT_SOURCE;
      if (typeof args.source === 'string' && args.source.trim()) {
        savePrefs(workspaceKey, { source });
      }
      const inspections = await Promise.all(repos.map((r) => inspectRepo(r, source, source)));
      const summary = inspections.map((r) => ({
        name: r.name,
        root: r.root,
        branch: r.branchDisplay,
        source: r.source,
        counts: r.countsText,
        status: r.status.text,
        severity: r.status.severity,
        canMerge: r.status.canMerge,
        canAbort: r.status.canAbort,
        canCommit: r.canCommit,
        changes: r.changes,
        canPush: r.canPush,
        pushTarget: r.pushTarget?.display ?? null,
        pushAhead: r.pushAhead,
      }));
      return { content: [{ type: 'text', text: JSON.stringify({ source, repositories: summary }, null, 2) }] };
    }

    case 'mrm_fetch': {
      const { repos } = resolveRepos(args);
      const results = await Promise.all(
        repos.map(async (r) => ({ repo: path.basename(r), root: r, ...(await fetchRepo(r)) })),
      );
      return { content: [{ type: 'text', text: JSON.stringify(results, null, 2) }] };
    }

    case 'mrm_merge': {
      const { repos, workspaceKey } = resolveRepos(args);
      const prefs = loadPrefs(workspaceKey);
      const source = typeof args.source === 'string' && args.source.trim() ? args.source.trim() : prefs.source || DEFAULT_SOURCE;

      if (args.abort) {
        const results = await Promise.all(
          repos.map(async (r) => ({ repo: path.basename(r), root: r, ...(await abortMerge(r)) })),
        );
        return { content: [{ type: 'text', text: JSON.stringify(results, null, 2) }] };
      }

      const inspections = await Promise.all(repos.map((r) => inspectRepo(r, source, source)));
      const mergeable = args.repos?.length
        ? inspections.filter((r) => r.status.canMerge)
        : inspections.filter((r) => r.status.canMerge);

      if (mergeable.length === 0) {
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({ message: 'No repositories are ready to merge.', inspections: inspections.map((r) => ({ repo: r.name, status: r.status.text })) }, null, 2),
          }],
        };
      }

      const groups = groupBySource(mergeable, (r) => r.source);
      const results = [];
      for (const [src, group] of groups.entries()) {
        const outcomes = await Promise.all(
          group.map(async (r) => ({ repo: r.name, root: r.root, source: src, ...(await mergeRepo(r.root, src)) })),
        );
        results.push(...outcomes);
      }
      return { content: [{ type: 'text', text: JSON.stringify(results, null, 2) }] };
    }

    case 'mrm_commit': {
      const message = typeof args.message === 'string' ? args.message : '';
      const { repos, workspaceKey } = resolveRepos(args);
      const prefs = loadPrefs(workspaceKey);
      const bypassHooks = typeof args.bypassHooks === 'boolean' ? args.bypassHooks : prefs.bypassHooks;

      const inspections = await Promise.all(repos.map((r) => inspectRepo(r, prefs.source, prefs.source)));
      const targets = args.repos?.length ? inspections : inspections.filter((r) => r.canCommit);

      /** @type {Array<{ name: string, outcome: import('./logic.mjs').CommitOutcome }>} */
      const results = [];
      for (const repo of targets) {
        const outcome = await commitRepo(repo.root, message, bypassHooks);
        results.push({ name: repo.name, outcome });
      }
      const report = commitReport(results);
      const details = results.map(({ name: repoName, outcome }) => ({
        repo: repoName,
        outcome,
        status: commitStatus(outcome, bypassHooks).text,
      }));
      return { content: [{ type: 'text', text: `${report}\n\n${JSON.stringify(details, null, 2)}` }] };
    }

    case 'mrm_push': {
      const { repos, workspaceKey } = resolveRepos(args);
      const prefs = loadPrefs(workspaceKey);
      const bypassHooks = typeof args.bypassHooks === 'boolean' ? args.bypassHooks : prefs.bypassPushHooks;

      const inspections = await Promise.all(repos.map((r) => inspectRepo(r, prefs.source, prefs.source)));
      const targets = inspections.filter((r) => r.canPush && r.pushTarget);

      /** @type {Array<{ name: string, outcome: import('./logic.mjs').PushOutcome }>} */
      const results = [];
      for (const repo of targets) {
        if (!repo.pushTarget) continue;
        const outcome = await pushRepo(repo.root, repo.pushTarget, bypassHooks);
        results.push({ name: repo.name, outcome });
      }
      const report = results.length ? pushReport(results) : 'Nothing to push.';
      const details = results.map(({ name: repoName, outcome }) => ({
        repo: repoName,
        outcome,
        status: pushStatus(outcome, bypassHooks).text,
      }));
      return { content: [{ type: 'text', text: `${report}\n\n${JSON.stringify(details, null, 2)}` }] };
    }

    case 'mrm_log': {
      const repoRoot = path.resolve(String(args.repo));
      if (args.hash) {
        const detail = await readCommitDetail(repoRoot, String(args.hash));
        if (args.diffFile) {
          const targetFile = detail.files.find((f) => f.path === args.diffFile || f.oldPath === args.diffFile)
            ?? { status: 'M', path: String(args.diffFile), oldPath: String(args.diffFile), label: String(args.diffFile) };
          const diff = await readFileDiff(repoRoot, detail.parent, String(args.hash), targetFile);
          return { content: [{ type: 'text', text: diff || '(empty diff)' }] };
        }
        return { content: [{ type: 'text', text: JSON.stringify(detail, null, 2) }] };
      }
      const scope = args.scope && args.scope in LOG_SCOPES ? args.scope : 'ALL';
      const limit = typeof args.limit === 'number' && args.limit > 0 ? Math.min(args.limit, 2000) : 100;
      const { entries, remotes } = await readLog(repoRoot, scope, limit);
      const filtered = args.query ? entries.filter((e) => logEntryMatches(e, String(args.query))) : entries;
      return { content: [{ type: 'text', text: JSON.stringify({ remotes, total: entries.length, entries: filtered }, null, 2) }] };
    }

    case 'mrm_create_patch': {
      const repoRoot = path.resolve(String(args.repo));
      const hashes = Array.isArray(args.hashes) ? args.hashes.map(String) : [];
      if (hashes.length === 0) throw new Error('hashes must be a non-empty array');
      const patch = await buildPatch(repoRoot, hashes);
      if (args.outputPath) {
        const out = path.resolve(String(args.outputPath));
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(out, patch, 'utf8');
        return { content: [{ type: 'text', text: `Saved patch (${hashes.length} commit(s)) to ${out}` }] };
      }
      return { content: [{ type: 'text', text: patch }] };
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

/**
 * @param {any} msg
 */
function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

/**
 * @param {any} req
 */
async function dispatch(req) {
  if (!req || typeof req !== 'object') return;
  const { id, method, params } = req;
  if (id === undefined || id === null) {
    // Notification; no response required.
    return;
  }

  try {
    if (method === 'initialize') {
      const clientVersion = params?.protocolVersion;
      send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: typeof clientVersion === 'string' ? clientVersion : PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        },
      });
      return;
    }

    if (method === 'ping') {
      send({ jsonrpc: '2.0', id, result: {} });
      return;
    }

    if (method === 'tools/list') {
      send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      return;
    }

    if (method === 'tools/call') {
      const toolName = String(params?.name ?? '');
      const toolArgs = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};
      const result = await handleToolCall(toolName, toolArgs);
      send({ jsonrpc: '2.0', id, result });
      return;
    }

    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (method === 'tools/call') {
      send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: message }], isError: true } });
    } else {
      send({ jsonrpc: '2.0', id, error: { code: -32603, message } });
    }
  }
}

export function startMcpServer() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const parsed = JSON.parse(trimmed);
      void dispatch(parsed);
    } catch {
      // Ignore malformed lines rather than crashing stdio transport.
    }
  });
}

// Run when invoked directly as main script
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  startMcpServer();
}
