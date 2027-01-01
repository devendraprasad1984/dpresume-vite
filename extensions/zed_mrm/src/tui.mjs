// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {
  DEFAULT_SOURCE,
  LOG_SCOPES,
  commitReport,
  commitStatus,
  groupBySource,
  logEntryMatches,
  patchFileName,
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
import { startWebServer } from './web-server.mjs';

const ANSI = {
  clear: '\x1b[2J\x1b[H',
  hideCursor: '\x1b[?25l',
  showCursor: '\x1b[?25h',
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  inverse: '\x1b[7m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
};

/**
 * @param {string} text
 * @param {number} width
 */
function pad(text, width) {
  const s = String(text ?? '');
  if (s.length >= width) return s.slice(0, Math.max(0, width - 1)) + (width > 1 ? '…' : '');
  return s + ' '.repeat(width - s.length);
}

/**
 * @param {string} severity
 */
function colorForSeverity(severity) {
  if (severity === 'ok') return ANSI.green;
  if (severity === 'warning') return ANSI.yellow;
  if (severity === 'error') return ANSI.red;
  if (severity === 'busy') return ANSI.cyan;
  return ANSI.dim;
}

/**
 * Launches the interactive keyboard-driven Terminal UI inside Zed's terminal.
 * @param {{ roots: string[] }} options
 */
export async function startTui(options) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('Interactive TUI requires a TTY terminal. Use `zed-mrm status` or `zed-mrm web` instead.');
  }

  const roots = options.roots.map((r) => path.resolve(r));
  const workspaceKey = roots.join(path.delimiter);

  let mode = /** @type {'main' | 'log' | 'detail'} */ ('main');
  let cursor = 0;
  let logCursor = 0;
  let messageBanner = '';
  let lastCommitMsg = '';
  let busy = false;
  /** @type {Record<string, string>} */
  const rowSources = {};
  /** @type {Set<string>} */
  const checked = new Set();
  /** @type {Map<string, { text: string, severity: string }>} */
  const rowNotes = new Map();
  /** @type {Awaited<ReturnType<typeof inspectRepo>>[]} */
  let repos = [];

  // Log view state
  let logScope = /** @type {keyof typeof LOG_SCOPES} */ (loadPrefs(workspaceKey).logScope || 'ALL');
  let logQuery = '';
  /** @type {import('./logic.mjs').LogEntry[]} */
  let logEntries = [];
  /** @type {import('./logic.mjs').LogEntry[]} */
  let filteredLog = [];
  let detailText = '';

  let webServerInfo = /** @type {{ url: string, server: import('node:http').Server } | null} */ (null);

  async function reload() {
    busy = true;
    render();
    const prefs = loadPrefs(workspaceKey);
    const paths = discoverRepos(roots);
    repos = await Promise.all(
      paths.map((p) => inspectRepo(p, rowSources[p] ?? prefs.source ?? DEFAULT_SOURCE, prefs.source)),
    );
    if (cursor >= repos.length) cursor = Math.max(0, repos.length - 1);
    busy = false;
    render();
  }

  async function loadLogForCurrent() {
    const repo = repos[cursor];
    if (!repo) return;
    busy = true;
    render();
    try {
      const data = await readLog(repo.root, logScope, 500);
      logEntries = data.entries;
      filteredLog = logQuery ? logEntries.filter((e) => logEntryMatches(e, logQuery)) : logEntries;
      logCursor = 0;
    } catch (err) {
      messageBanner = `Log error: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      busy = false;
      render();
    }
  }

  /**
   * Temporarily suspends raw mode to prompt the user for text input.
   * @param {string} promptText
   * @param {string} [defaultValue]
   * @returns {Promise<string>}
   */
  function askLine(promptText, defaultValue = '') {
    return new Promise((resolve) => {
      process.stdin.setRawMode(false);
      process.stdout.write(ANSI.showCursor + '\n' + promptText);
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      if (defaultValue) rl.write(defaultValue);
      rl.once('line', (ans) => {
        rl.close();
        process.stdin.setRawMode(true);
        process.stdin.resume();
        process.stdout.write(ANSI.hideCursor);
        resolve(ans.trim());
      });
    });
  }

  /**
   * @param {string} promptText
   * @returns {Promise<boolean>}
   */
  async function askConfirm(promptText) {
    const ans = await askLine(`${promptText} [y/N]: `);
    return /^y(es)?$/i.test(ans);
  }

  function render() {
    const prefs = loadPrefs(workspaceKey);
    const width = Math.max(80, process.stdout.columns || 120);
    const height = Math.max(20, process.stdout.rows || 32);
    const out = [ANSI.clear];

    out.push(
      `${ANSI.bold}${ANSI.cyan}Multi-Repo Merge (Zed TUI)${ANSI.reset}  ${ANSI.dim}${roots.join(' · ')}${ANSI.reset}\n`,
    );

    if (mode === 'main') {
      const checkedCount = repos.filter((r) => r.status.canMerge && checked.has(r.root)).length;
      out.push(
        `Merge from: ${ANSI.bold}${prefs.source}${ANSI.reset}   ` +
          `Bypass commit hooks: ${prefs.bypassHooks ? `${ANSI.yellow}ON${ANSI.reset}` : 'OFF'}   ` +
          `Bypass push hooks: ${prefs.bypassPushHooks ? `${ANSI.yellow}ON${ANSI.reset}` : 'OFF'}   ` +
          (busy ? `${ANSI.cyan}[Working…]${ANSI.reset}` : `${ANSI.dim}[${repos.length} repos, ${checkedCount} checked]${ANSI.reset}`) +
          '\n\n',
      );

      const header =
        `  ${pad('#', 4)} ${pad('Repository', 22)} ${pad('Branch', 22)} ${pad('Source', 18)} ${pad('↓ / ↑', 11)} ${pad('Actions', 24)} Status`;
      out.push(`${ANSI.bold}${pad(header, width)}${ANSI.reset}\n`);
      out.push(`${ANSI.dim}${'─'.repeat(Math.min(width, 130))}${ANSI.reset}\n`);

      if (repos.length === 0) {
        out.push(`\n  ${ANSI.dim}No Git repositories found under ${roots.join(', ')}${ANSI.reset}\n`);
      } else {
        const maxRows = Math.max(5, height - 12);
        const start = Math.max(0, Math.min(cursor - Math.floor(maxRows / 2), repos.length - maxRows));
        const slice = repos.slice(start, start + maxRows);

        slice.forEach((r, idx) => {
          const actualIdx = start + idx;
          const isCur = actualIdx === cursor;
          const checkMark = r.status.canMerge ? (checked.has(r.root) ? '[x]' : '[ ]') : ' · ';
          const actions = [
            r.status.canAbort ? 'Abort' : r.status.canMerge ? 'Merge' : '-',
            r.canCommit ? r.commitText : '-',
            r.canPush ? r.pushText : '-',
          ].join(' | ');
          const note = rowNotes.get(r.root);
          const statusText = note
            ? note.severity === 'error'
              ? note.text
              : `${note.text} · ${r.status.text}`
            : r.status.text;
          const sev = note && note.severity === 'error' ? 'error' : r.status.severity;
          const rowPrefix = isCur ? `${ANSI.inverse}> ` : '  ';
          const rowLine =
            `${pad(checkMark, 4)} ${pad(r.name, 22)} ${pad(r.branchDisplay, 22)} ${pad(r.source, 18)} ${pad(r.countsText, 11)} ${pad(actions, 24)} `;
          const remWidth = Math.max(12, width - rowLine.length - 4);
          out.push(
            `${rowPrefix}${rowLine}${isCur ? '' : colorForSeverity(sev)}${pad(statusText, remWidth)}${ANSI.reset}\n`,
          );
        });
      }

      if (messageBanner) {
        out.push(`\n${ANSI.cyan}${messageBanner}${ANSI.reset}\n`);
      }

      out.push(
        `\n${ANSI.dim}Keys: ↑/↓ move  Space check  a all  b set-all source  B set-row source  m merge  M merge-checked  x abort` +
          `\n      c commit  C commit-all  p push  P push-all  h/H toggle hook-bypass  f fetch-all  r refresh  l log  w web-ui  q quit${ANSI.reset}`,
      );
    } else if (mode === 'log') {
      const repo = repos[cursor];
      out.push(
        `Log: ${ANSI.bold}${repo?.name ?? ''}${ANSI.reset}  Scope: ${ANSI.bold}${LOG_SCOPES[logScope].label}${ANSI.reset}` +
          (logQuery ? `  Filter: "${logQuery}"` : '') +
          `  (${filteredLog.length}/${logEntries.length})\n\n`,
      );
      const maxRows = Math.max(5, height - 10);
      const start = Math.max(0, Math.min(logCursor - Math.floor(maxRows / 2), filteredLog.length - maxRows));
      const slice = filteredLog.slice(start, start + maxRows);
      slice.forEach((e, idx) => {
        const isCur = start + idx === logCursor;
        const line = `${pad(e.shortHash, 9)} ${pad(e.subject, 44)} ${pad(e.authorName, 20)} ${pad(e.authorDate, 20)} ${e.refs.join(', ')}`;
        out.push(`${isCur ? ANSI.inverse + '> ' : '  '}${pad(line, width - 3)}${ANSI.reset}\n`);
      });
      if (messageBanner) out.push(`\n${ANSI.cyan}${messageBanner}${ANSI.reset}\n`);
      out.push(
        `\n${ANSI.dim}Log Keys: ↑/↓ move  Enter inspect commit/diff  / search  s cycle-scope  p save-patch  Esc/q back${ANSI.reset}`,
      );
    } else if (mode === 'detail') {
      const lines = detailText.split(/\r?\n/).slice(0, height - 5);
      out.push(lines.join('\n') + '\n');
      out.push(`\n${ANSI.dim}Press Esc, Backspace, or q to return to Log${ANSI.reset}`);
    }

    process.stdout.write(out.join(''));
  }

  async function handleMainKey(key) {
    const row = repos[cursor];
    if (key === 'q' || key === '\u0003') {
      cleanupAndExit(0);
      return;
    }
    if (key === 'r') {
      messageBanner = '';
      await reload();
      return;
    }
    if (key === '\x1b[A' || key === 'k') {
      if (cursor > 0) cursor -= 1;
      render();
      return;
    }
    if (key === '\x1b[B' || key === 'j') {
      if (cursor < repos.length - 1) cursor += 1;
      render();
      return;
    }
    if (key === ' ' && row && row.status.canMerge) {
      if (checked.has(row.root)) checked.delete(row.root);
      else checked.add(row.root);
      render();
      return;
    }
    if (key === 'a') {
      const mergeable = repos.filter((r) => r.status.canMerge);
      const allSelected = mergeable.length > 0 && mergeable.every((r) => checked.has(r.root));
      if (allSelected) checked.clear();
      else mergeable.forEach((r) => checked.add(r.root));
      render();
      return;
    }
    if (key === 'h') {
      const prefs = loadPrefs(workspaceKey);
      savePrefs(workspaceKey, { bypassHooks: !prefs.bypassHooks });
      render();
      return;
    }
    if (key === 'H') {
      const prefs = loadPrefs(workspaceKey);
      savePrefs(workspaceKey, { bypassPushHooks: !prefs.bypassPushHooks });
      render();
      return;
    }
    if (key === 'b') {
      const prefs = loadPrefs(workspaceKey);
      const next = await askLine('Merge from branch (all repos): ', prefs.source);
      if (next) {
        savePrefs(workspaceKey, { source: next });
        for (const r of repos) rowSources[r.root] = next;
        await reload();
      } else render();
      return;
    }
    if (key === 'B' && row) {
      const next = await askLine(`Merge from branch (${row.name}): `, row.source);
      if (next) {
        rowSources[row.root] = next;
        await reload();
      } else render();
      return;
    }
    if (key === 'f') {
      busy = true;
      messageBanner = 'Fetching all repositories…';
      render();
      const res = await Promise.all(repos.map(async (r) => ({ name: r.name, ...(await fetchRepo(r.root)) })));
      const failed = res.filter((r) => !r.ok);
      messageBanner = failed.length ? failed.map((f) => `${f.name}: ${f.message}`).join(' | ') : `Fetched ${res.length} repos.`;
      await reload();
      return;
    }
    if ((key === 'm' && row && row.status.canMerge) || key === 'M') {
      const targets = key === 'm' ? [row] : repos.filter((r) => r.status.canMerge && checked.has(r.root));
      if (targets.length === 0) return;
      const ok = await askConfirm(`Merge ${targets.map((t) => `${t.name}<-${t.source}`).join(', ')}?`);
      if (!ok) {
        render();
        return;
      }
      busy = true;
      render();
      const groups = groupBySource(targets, (r) => r.source);
      const lines = [];
      for (const [src, group] of groups.entries()) {
        for (const r of group) {
          const out = await mergeRepo(r.root, src);
          lines.push(`${r.name}: ${out.outcome} — ${out.message}`);
        }
      }
      messageBanner = lines.join(' | ');
      await reload();
      return;
    }
    if (key === 'x' && row && row.status.canAbort) {
      const ok = await askConfirm(`Abort merge in ${row.name}?`);
      if (!ok) {
        render();
        return;
      }
      const res = await abortMerge(row.root);
      messageBanner = `${row.name}: ${res.message}`;
      await reload();
      return;
    }
    if ((key === 'c' && row && row.canCommit) || key === 'C') {
      const targets = key === 'c' ? [row] : repos.filter((r) => r.canCommit);
      if (targets.length === 0) return;
      const msg = await askLine(`Commit message (${targets.length} repo(s)): `, lastCommitMsg);
      if (!msg) {
        render();
        return;
      }
      lastCommitMsg = msg;
      const prefs = loadPrefs(workspaceKey);
      busy = true;
      render();
      const results = [];
      for (const t of targets) {
        const outcome = await commitRepo(t.root, msg, prefs.bypassHooks);
        const st = commitStatus(outcome, prefs.bypassHooks);
        rowNotes.set(t.root, { text: st.text, severity: st.severity });
        results.push({ name: t.name, outcome });
      }
      messageBanner = commitReport(results).replace(/\n/g, ' | ');
      await reload();
      return;
    }
    if ((key === 'p' && row && row.canPush) || key === 'P') {
      const targets = key === 'p' ? [row] : repos.filter((r) => r.canPush && r.pushTarget);
      if (targets.length === 0) return;
      const ok = await askConfirm(`Push ${targets.map((t) => `${t.name}->${t.pushTarget?.display}`).join(', ')}?`);
      if (!ok) {
        render();
        return;
      }
      const prefs = loadPrefs(workspaceKey);
      busy = true;
      render();
      const results = [];
      for (const t of targets) {
        if (!t.pushTarget) continue;
        const outcome = await pushRepo(t.root, t.pushTarget, prefs.bypassPushHooks);
        const st = pushStatus(outcome, prefs.bypassPushHooks);
        rowNotes.set(t.root, { text: st.text, severity: st.severity });
        results.push({ name: t.name, outcome });
      }
      messageBanner = pushReport(results).replace(/\n/g, ' | ');
      await reload();
      return;
    }
    if (key === 'l' && row) {
      mode = 'log';
      messageBanner = '';
      await loadLogForCurrent();
      return;
    }
    if (key === 'w') {
      if (!webServerInfo) {
        webServerInfo = await startWebServer({ roots, openBrowser: true });
      }
      messageBanner = `Web UI running at ${webServerInfo.url}`;
      render();
    }
  }

  async function handleLogKey(key) {
    if (key === 'q' || key === '\x1b') {
      mode = 'main';
      render();
      return;
    }
    if (key === '\x1b[A' || key === 'k') {
      if (logCursor > 0) logCursor -= 1;
      render();
      return;
    }
    if (key === '\x1b[B' || key === 'j') {
      if (logCursor < filteredLog.length - 1) logCursor += 1;
      render();
      return;
    }
    if (key === '/') {
      logQuery = await askLine('Search commits (blank to clear): ', logQuery);
      filteredLog = logQuery ? logEntries.filter((e) => logEntryMatches(e, logQuery)) : logEntries;
      logCursor = 0;
      render();
      return;
    }
    if (key === 's') {
      const scopes = /** @type {Array<keyof typeof LOG_SCOPES>} */ (['ALL', 'CURRENT', 'LOCAL', 'REMOTE']);
      logScope = scopes[(scopes.indexOf(logScope) + 1) % scopes.length];
      savePrefs(workspaceKey, { logScope });
      await loadLogForCurrent();
      return;
    }
    if (key === 'p') {
      const repo = repos[cursor];
      const entry = filteredLog[logCursor];
      if (!repo || !entry) return;
      const patch = await buildPatch(repo.root, [entry.hash]);
      const outPath = path.join(repo.root, patchFileName(entry));
      fs.writeFileSync(outPath, patch, 'utf8');
      messageBanner = `Saved patch: ${outPath}`;
      render();
      return;
    }
    if (key === '\r' || key === '\n') {
      const repo = repos[cursor];
      const entry = filteredLog[logCursor];
      if (!repo || !entry) return;
      const detail = await readCommitDetail(repo.root, entry.hash);
      const firstDiff = detail.files[0]
        ? await readFileDiff(repo.root, detail.parent, entry.hash, detail.files[0])
        : '';
      detailText = `${detail.details}\nChanged files:\n${detail.files.map((f) => `  ${f.label}`).join('\n')}\n\n${firstDiff}`;
      mode = 'detail';
      render();
    }
  }

  function cleanupAndExit(code) {
    try {
      process.stdin.setRawMode(false);
    } catch {
      // ignore
    }
    process.stdout.write(ANSI.showCursor + '\n');
    webServerInfo?.server.close();
    process.exit(code);
  }

  process.stdout.write(ANSI.hideCursor);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding('utf8');

  let queue = Promise.resolve();
  process.stdin.on('data', (chunk) => {
    const key = String(chunk);
    queue = queue.then(async () => {
      if (mode === 'detail') {
        if (key === '\x1b' || key === 'q' || key === '\x7f') {
          mode = 'log';
          render();
        }
        return;
      }
      if (mode === 'log') await handleLogKey(key);
      else await handleMainKey(key);
    });
  });

  process.on('SIGINT', () => cleanupAndExit(0));
  await reload();
}
