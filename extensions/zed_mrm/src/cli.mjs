#!/usr/bin/env node
// @ts-check
import path from 'node:path';
import readline from 'node:readline';
import {
  DEFAULT_SOURCE,
  LOG_SCOPES,
  commitReport,
  groupBySource,
  logEntryMatches,
  pushReport,
} from './logic.mjs';
import {
  abortMerge,
  commitRepo,
  discoverRepos,
  fetchRepo,
  inspectRepo,
  mergeRepo,
  pushRepo,
  readLog,
} from './git.mjs';
import { loadPrefs, savePrefs } from './state.mjs';
import { startMcpServer } from './mcp-server.mjs';
import { startTui } from './tui.mjs';
import { startWebServer } from './web-server.mjs';

function printHelp() {
  console.log(`zed-mrm — Multi-Repo Merge for Zed

Usage:
  zed-mrm web [--port <n>] [--no-open] [roots...]   Launch local Web UI (Merge + Log tabs)
  zed-mrm tui [roots...]                            Launch interactive Terminal UI (great in Zed terminal)
  zed-mrm mcp                                       Run stdio MCP Context Server
  zed-mrm status [--source <branch>] [--json] [roots...]
  zed-mrm fetch [roots...]
  zed-mrm merge [--source <branch>] [--repo <name>] [--yes] [roots...]
  zed-mrm abort [--repo <name>] [roots...]
  zed-mrm commit -m <message> [--bypass-hooks] [--repo <name>] [roots...]
  zed-mrm push [--bypass-hooks] [--repo <name>] [--yes] [roots...]
  zed-mrm log <repo> [--scope ALL|CURRENT|LOCAL|REMOTE] [--query <q>] [--limit <n>]
`);
}

/**
 * @param {string[]} argv
 */
function parseArgs(argv) {
  const positionals = [];
  /** @type {Record<string, string | boolean>} */
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--help' || a === '-h') flags.help = true;
    else if (a === '--json') flags.json = true;
    else if (a === '--no-open') flags.noOpen = true;
    else if (a === '--yes' || a === '-y') flags.yes = true;
    else if (a === '--bypass-hooks') flags.bypassHooks = true;
    else if ((a === '--source' || a === '-s') && argv[i + 1]) flags.source = argv[++i];
    else if ((a === '--message' || a === '-m') && argv[i + 1]) flags.message = argv[++i];
    else if ((a === '--repo' || a === '-r') && argv[i + 1]) flags.repo = argv[++i];
    else if ((a === '--port' || a === '-p') && argv[i + 1]) flags.port = argv[++i];
    else if (a === '--scope' && argv[i + 1]) flags.scope = argv[++i];
    else if ((a === '--query' || a === '-q') && argv[i + 1]) flags.query = argv[++i];
    else if ((a === '--limit' || a === '-n') && argv[i + 1]) flags.limit = argv[++i];
    else positionals.push(a);
  }
  return { positionals, flags };
}

/**
 * @param {string} question
 * @returns {Promise<boolean>}
 */
function confirm(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(`${question} [y/N]: `, (ans) => {
      rl.close();
      resolve(/^y(es)?$/i.test(ans.trim()));
    });
  });
}

/**
 * @param {string[]} roots
 * @param {string | undefined} repoFilter
 */
function pickRepos(roots, repoFilter) {
  const discovered = discoverRepos(roots);
  if (!repoFilter) return discovered;
  return discovered.filter((r) => path.basename(r) === repoFilter || path.resolve(r) === path.resolve(repoFilter));
}

async function main() {
  const [, , cmd = 'help', ...rest] = process.argv;
  const { positionals, flags } = parseArgs(rest);
  if (flags.help || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    printHelp();
    return;
  }

  const roots = positionals.length > 0 ? positionals.map((r) => path.resolve(r)) : [process.cwd()];
  const workspaceKey = roots.join(path.delimiter);

  if (cmd === 'mcp') {
    startMcpServer();
    return;
  }

  if (cmd === 'web') {
    const port = flags.port ? Number(flags.port) : 0;
    const { url } = await startWebServer({ roots, port, openBrowser: !flags.noOpen });
    console.log(`Multi-Repo Merge Web UI listening at ${url}`);
    console.log(`Workspace roots: ${roots.join(', ')}`);
    console.log('Press Ctrl+C to stop.');
    return;
  }

  if (cmd === 'tui') {
    await startTui({ roots });
    return;
  }

  if (cmd === 'status') {
    const prefs = loadPrefs(workspaceKey);
    const source = typeof flags.source === 'string' ? flags.source : prefs.source || DEFAULT_SOURCE;
    if (typeof flags.source === 'string') savePrefs(workspaceKey, { source });
    const repos = pickRepos(roots, typeof flags.repo === 'string' ? flags.repo : undefined);
    const inspections = await Promise.all(repos.map((r) => inspectRepo(r, source, source)));
    if (flags.json) {
      console.log(JSON.stringify({ source, repositories: inspections }, null, 2));
      return;
    }
    if (inspections.length === 0) {
      console.log(`No Git repositories found under ${roots.join(', ')}`);
      return;
    }
    for (const r of inspections) {
      const extras = [r.canCommit ? r.commitText : null, r.canPush ? r.pushText : null].filter(Boolean).join(', ');
      console.log(
        `${r.name} (${r.branchDisplay})  [${r.countsText}]  src=${r.source}  ${r.status.text}${extras ? `  | ${extras}` : ''}`,
      );
    }
    return;
  }

  if (cmd === 'fetch') {
    const repos = pickRepos(roots, typeof flags.repo === 'string' ? flags.repo : undefined);
    const results = await Promise.all(repos.map(async (r) => ({ name: path.basename(r), ...(await fetchRepo(r)) })));
    for (const r of results) console.log(`${r.name}: ${r.message}`);
    if (results.some((r) => !r.ok)) process.exitCode = 1;
    return;
  }

  if (cmd === 'merge') {
    const prefs = loadPrefs(workspaceKey);
    const source = typeof flags.source === 'string' ? flags.source : prefs.source || DEFAULT_SOURCE;
    const repos = pickRepos(roots, typeof flags.repo === 'string' ? flags.repo : undefined);
    const inspections = await Promise.all(repos.map((r) => inspectRepo(r, source, source)));
    const ready = inspections.filter((r) => r.status.canMerge);
    if (ready.length === 0) {
      console.log('No repositories are ready to merge.');
      return;
    }
    if (!flags.yes) {
      const summary = ready.map((r) => `  ${r.name} <- ${r.source} (${r.branchDisplay})`).join('\n');
      const ok = await confirm(`Merge:\n${summary}\nProceed?`);
      if (!ok) return;
    }
    const groups = groupBySource(ready, (r) => r.source);
    let anyFailed = false;
    for (const [src, group] of groups.entries()) {
      for (const r of group) {
        const out = await mergeRepo(r.root, src);
        console.log(`${r.name}: ${out.outcome} — ${out.message}`);
        if (out.outcome !== 'merged') anyFailed = true;
      }
    }
    if (anyFailed) process.exitCode = 1;
    return;
  }

  if (cmd === 'abort') {
    const repos = pickRepos(roots, typeof flags.repo === 'string' ? flags.repo : undefined);
    for (const r of repos) {
      const res = await abortMerge(r);
      console.log(`${path.basename(r)}: ${res.message}`);
    }
    return;
  }

  if (cmd === 'commit') {
    const message = typeof flags.message === 'string' ? flags.message : '';
    if (!message.trim()) {
      console.error('Missing -m <message>');
      process.exitCode = 1;
      return;
    }
    const prefs = loadPrefs(workspaceKey);
    const bypassHooks = Boolean(flags.bypassHooks);
    const repos = pickRepos(roots, typeof flags.repo === 'string' ? flags.repo : undefined);
    const inspections = await Promise.all(repos.map((r) => inspectRepo(r, prefs.source, prefs.source)));
    const targets = flags.repo ? inspections : inspections.filter((r) => r.canCommit);
    const results = [];
    for (const r of targets) {
      const outcome = await commitRepo(r.root, message, bypassHooks);
      results.push({ name: r.name, outcome });
    }
    console.log(commitReport(results));
    if (results.some((r) => r.outcome.kind === 'failed')) process.exitCode = 1;
    return;
  }

  if (cmd === 'push') {
    const prefs = loadPrefs(workspaceKey);
    const bypassHooks = Boolean(flags.bypassHooks);
    const repos = pickRepos(roots, typeof flags.repo === 'string' ? flags.repo : undefined);
    const inspections = await Promise.all(repos.map((r) => inspectRepo(r, prefs.source, prefs.source)));
    const targets = inspections.filter((r) => r.canPush && r.pushTarget);
    if (targets.length === 0) {
      console.log('Nothing to push.');
      return;
    }
    if (!flags.yes) {
      const summary = targets.map((t) => `  ${t.name} -> ${t.pushTarget?.display}`).join('\n');
      const ok = await confirm(`Push:\n${summary}\nProceed?`);
      if (!ok) return;
    }
    const results = [];
    for (const t of targets) {
      if (!t.pushTarget) continue;
      const outcome = await pushRepo(t.root, t.pushTarget, bypassHooks);
      results.push({ name: t.name, outcome });
    }
    console.log(pushReport(results));
    if (results.some((r) => r.outcome.kind === 'failed' || r.outcome.kind === 'rejected')) process.exitCode = 1;
    return;
  }

  if (cmd === 'log') {
    const repoArg = positionals[0] || process.cwd();
    const scopeRaw = String(flags.scope || 'ALL').toUpperCase();
    const scope = scopeRaw in LOG_SCOPES ? /** @type {keyof typeof LOG_SCOPES} */ (scopeRaw) : 'ALL';
    const limit = flags.limit ? Number(flags.limit) : 50;
    const { entries } = await readLog(path.resolve(repoArg), scope, limit);
    const filtered = typeof flags.query === 'string' ? entries.filter((e) => logEntryMatches(e, String(flags.query))) : entries;
    for (const e of filtered) {
      const refs = e.refs.length ? ` (${e.refs.join(', ')})` : '';
      console.log(`${e.shortHash}  ${e.authorDate}  ${e.authorName}  ${e.subject}${refs}`);
    }
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
