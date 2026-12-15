// @ts-check
'use strict';

const vscode = require('vscode');
const crypto = require('node:crypto');
const path = require('node:path');
const logic = require('./logic');
const git = require('./git');

/** @typedef {import('./git-api').API} GitAPI */
/** @typedef {import('./git-api').Repository} Repository */

const SOURCE_KEY = 'multiRepoMerge.source';
const RELOAD_DELAY_MS = 300;

/**
 * @typedef {object} Row
 * @property {string} id
 * @property {Repository} repo
 * @property {string} root
 * @property {string} name
 * @property {string | undefined} branch
 * @property {string} source
 * @property {string[]} sources
 * @property {import('./logic').AheadBehind | undefined} counts
 * @property {number} changedFiles
 * @property {import('./logic').RowStatus} status
 * @property {string | undefined} lastError the last failed merge, shown until the next merge or source change
 * @property {boolean} checked
 * @property {boolean} busy
 * @property {number} generation increases on every reload, so a slow, older reload can't overwrite a newer one
 * @property {NodeJS.Timeout | undefined} timer
 * @property {vscode.Disposable} listener
 */

/** @typedef {{ row: Row, source: string, outcome: 'merged' | 'conflicts' | 'failed', message: string }} MergeResult */

/** @param {unknown} error */
function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}

/** @param {Row[]} rows */
function names(rows) {
  return rows.map((r) => r.name).join(', ');
}

class MergePanel {
  /** @type {MergePanel | undefined} */
  static current;

  /**
   * @param {vscode.ExtensionContext} context
   * @param {GitAPI} api
   */
  static show(context, api) {
    if (MergePanel.current) {
      MergePanel.current.panel.reveal();
      MergePanel.current.reloadAll(0);
      return;
    }
    MergePanel.current = new MergePanel(context, api);
  }

  /**
   * @param {vscode.ExtensionContext} context
   * @param {GitAPI} api
   */
  constructor(context, api) {
    this.context = context;
    this.api = api;
    this.preferred = context.workspaceState.get(SOURCE_KEY, logic.DEFAULT_SOURCE);
    /** @type {Map<string, Row>} */
    this.rows = new Map();
    this.fetching = false;
    this.disposed = false;
    const media = vscode.Uri.joinPath(context.extensionUri, 'media');
    this.panel = vscode.window.createWebviewPanel('multiRepoMerge', 'Merge Across Repositories', vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [media],
    });
    this.panel.webview.html = this.html(media);
    /** @type {vscode.Disposable[]} */
    this.disposables = [
      this.panel.onDidDispose(() => this.dispose()),
      this.panel.webview.onDidReceiveMessage((message) => this.onMessage(message)),
      this.panel.onDidChangeViewState((e) => {
        if (e.webviewPanel.active) this.reloadAll();
      }),
      api.onDidOpenRepository((repo) => this.addRepo(repo)),
      api.onDidCloseRepository((repo) => this.removeRepo(repo)),
    ];
    api.repositories.forEach((repo) => this.addRepo(repo));
  }

  /** @param {Repository} repo */
  addRepo(repo) {
    const root = repo.rootUri.fsPath;
    if (repo.kind === 'submodule' || this.rows.has(root)) return;
    /** @type {Row} */
    const row = {
      id: root,
      repo,
      root,
      name: path.basename(root),
      branch: undefined,
      source: this.preferred,
      sources: [],
      counts: undefined,
      changedFiles: 0,
      status: logic.LOADING,
      lastError: undefined,
      checked: true,
      busy: false,
      generation: 0,
      timer: undefined,
      listener: repo.state.onDidChange(() => this.scheduleReload(row)),
    };
    this.rows.set(root, row);
    this.scheduleReload(row, 0);
    this.post();
  }

  /** @param {Repository} repo */
  removeRepo(repo) {
    const row = this.rows.get(repo.rootUri.fsPath);
    if (!row) return;
    row.listener.dispose();
    clearTimeout(row.timer);
    this.rows.delete(row.id);
    this.post();
  }

  /**
   * Coalesces bursts of repository events (VS Code fires several per git operation) into one reload.
   * @param {Row} row
   * @param {number} [delay]
   */
  scheduleReload(row, delay = RELOAD_DELAY_MS) {
    if (this.disposed || row.busy) return;
    clearTimeout(row.timer);
    row.timer = setTimeout(() => void this.reload(row), delay);
  }

  /** @param {number} [delay] */
  reloadAll(delay) {
    this.rows.forEach((row) => this.scheduleReload(row, delay));
  }

  /** @param {Row} row */
  async reload(row) {
    const generation = ++row.generation;
    try {
      const inspection = await git.inspect(this.api.git.path, row.root, row.source, this.preferred);
      if (this.disposed || row.busy || generation !== row.generation || !this.rows.has(row.id)) return;
      row.branch = inspection.branch;
      row.sources = inspection.sources;
      row.counts = inspection.counts;
      row.changedFiles = inspection.changedFiles;
      row.status =
        row.lastError && inspection.status.canMerge
          ? logic.status(`Last merge failed: ${row.lastError}`, 'error', true)
          : inspection.status;
    } catch (error) {
      if (this.disposed || generation !== row.generation) return;
      row.status = logic.status(`Couldn't read the repository: ${errorText(error)}`, 'error');
    }
    this.post();
  }

  post() {
    if (this.disposed) return;
    const rows = [...this.rows.values()].sort((a, b) => a.name.localeCompare(b.name));
    const allSources = logic.orderSources(
      [],
      [...new Set(rows.flatMap((r) => r.sources))],
      this.preferred,
    );
    void this.panel.webview.postMessage({
      type: 'state',
      preferred: this.preferred,
      busy: this.fetching,
      allSources,
      rows: rows.map((r) => ({
        id: r.id,
        name: r.name,
        root: r.root,
        branch: r.branch ?? (r.status === logic.LOADING ? '' : '(detached)'),
        source: r.source,
        sources: r.sources,
        counts: logic.formatAheadBehind(r.counts),
        status: r.status,
        checked: r.checked,
        busy: r.busy,
      })),
    });
  }

  /** @param {any} message */
  onMessage(message) {
    if (!message || typeof message.type !== 'string') return;
    const row = typeof message.id === 'string' ? this.rows.get(message.id) : undefined;
    switch (message.type) {
      case 'ready':
        this.post();
        break;
      case 'toggle':
        if (row) row.checked = message.checked === true;
        this.post();
        break;
      case 'toggleAll':
        this.rows.forEach((r) => (r.checked = message.checked === true));
        this.post();
        break;
      case 'setSource':
        if (row && !row.busy) {
          row.source = String(message.source ?? '').trim();
          row.lastError = undefined;
          this.scheduleReload(row, 0);
        }
        break;
      case 'applyAll':
        void this.applyToAll(String(message.source ?? '').trim());
        break;
      case 'merge':
        if (row) void this.merge([row]);
        break;
      case 'mergeChecked':
        void this.merge([...this.rows.values()].filter((r) => r.checked));
        break;
      case 'abort':
        if (row) void this.abort(row);
        break;
      case 'fetch':
        void this.fetchAll();
        break;
      case 'refresh':
        this.reloadAll(0);
        break;
    }
  }

  /** @param {string} source */
  async applyToAll(source) {
    if (!source) return;
    this.preferred = source;
    await this.context.workspaceState.update(SOURCE_KEY, source);
    this.rows.forEach((row) => {
      if (row.busy) return;
      row.source = source;
      row.lastError = undefined;
      this.scheduleReload(row, 0);
    });
    this.post();
  }

  /** @param {Row[]} candidates */
  async merge(candidates) {
    const ready = candidates.filter((r) => r.status.canMerge && !r.busy);
    if (ready.length === 0) return;
    const detail = ready
      .map((r) => {
        const stash = r.changedFiles > 0 ? `  (${r.changedFiles} local change${r.changedFiles === 1 ? '' : 's'} stashed and re-applied)` : '';
        return `${r.name}: '${r.source}'  →  ${r.branch}${stash}`;
      })
      .join('\n');
    const title = ready.length === 1 ? `Merge '${ready[0].source}' into ${ready[0].name}?` : `Merge into ${ready.length} repositories?`;
    const choice = await vscode.window.showWarningMessage(title, { modal: true, detail }, 'Merge');
    if (choice !== 'Merge' || this.disposed) return;

    await vscode.workspace.saveAll(false);
    const started = ready.filter((r) => !r.busy && this.rows.has(r.id));
    for (const row of started) {
      row.busy = true;
      row.generation++;
      row.lastError = undefined;
      clearTimeout(row.timer);
      row.status = logic.MERGING;
    }
    this.post();

    const progressTitle = started.length === 1 ? `Merging into ${started[0].name}` : `Merging into ${started.length} repositories`;
    /** @type {MergeResult[]} */
    const results = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: progressTitle }, () =>
      Promise.all(started.map((row) => this.mergeOne(row))),
    );
    this.report(results);
  }

  /**
   * @param {Row} row
   * @returns {Promise<MergeResult>}
   */
  async mergeOne(row) {
    const source = row.source;
    /** @type {{ outcome: 'merged' | 'conflicts' | 'failed', message: string }} */
    let result;
    try {
      result = await git.merge(this.api.git.path, row.root, source);
    } catch (error) {
      result = { outcome: 'failed', message: errorText(error) };
    }
    await row.repo.status().catch(() => undefined);
    row.busy = false;
    if (result.outcome === 'failed') row.lastError = result.message;
    this.scheduleReload(row, 0);
    return { row, source, ...result };
  }

  /** @param {MergeResult[]} results */
  report(results) {
    const merged = results.filter((r) => r.outcome === 'merged').map((r) => r.row);
    const conflicted = results.filter((r) => r.outcome === 'conflicts').map((r) => r.row);
    if (merged.length > 0) void vscode.window.showInformationMessage(`Merged into ${names(merged)}.`);
    if (conflicted.length > 0) {
      void vscode.window
        .showWarningMessage(
          `Merge conflicts in ${names(conflicted)}. Resolve them in Source Control and commit, or abort the merge from the table.`,
          'Open Source Control',
        )
        .then((pick) => pick && vscode.commands.executeCommand('workbench.view.scm'));
    }
    for (const failure of results.filter((r) => r.outcome === 'failed')) {
      void vscode.window.showErrorMessage(`Merging '${failure.source}' into ${failure.row.name} failed: ${failure.message}`);
    }
  }

  /** @param {Row} row */
  async abort(row) {
    if (!row.status.canAbort || row.busy) return;
    const choice = await vscode.window.showWarningMessage(
      `Abort the merge in ${row.name}?`,
      {
        modal: true,
        detail: 'The repository goes back to how it was before the merge. Conflict resolutions made so far are lost; stashed local changes are re-applied.',
      },
      'Abort Merge',
    );
    if (choice !== 'Abort Merge' || this.disposed) return;
    row.busy = true;
    row.generation++;
    clearTimeout(row.timer);
    row.status = logic.status('Aborting…', 'busy');
    this.post();
    const result = await git.abortMerge(this.api.git.path, row.root);
    await row.repo.status().catch(() => undefined);
    row.busy = false;
    if (result.code !== 0) {
      void vscode.window.showErrorMessage(`Couldn't abort the merge in ${row.name}: ${logic.summarizeGitError(result.stdout, result.stderr)}`);
    }
    this.scheduleReload(row, 0);
  }

  async fetchAll() {
    if (this.fetching) return;
    this.fetching = true;
    this.post();
    const rows = [...this.rows.values()];
    const results = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Fetching all remotes for ${rows.length} repositories` },
      () => Promise.allSettled(rows.map((row) => row.repo.fetch({ all: true }))),
    );
    this.fetching = false;
    const failed = rows.filter((_, i) => results[i].status === 'rejected');
    if (failed.length > 0) {
      void vscode.window.showErrorMessage(`Fetch failed for ${names(failed)}. See the Git output channel for details.`);
    }
    this.post();
    this.reloadAll(0);
  }

  /** @param {vscode.Uri} media */
  html(media) {
    const webview = this.panel.webview;
    const nonce = crypto.randomBytes(16).toString('base64');
    const script = webview.asWebviewUri(vscode.Uri.joinPath(media, 'main.js'));
    const style = webview.asWebviewUri(vscode.Uri.joinPath(media, 'main.css'));
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link href="${style}" rel="stylesheet">
  <title>Merge Across Repositories</title>
</head>
<body>
  <div class="toolbar" role="toolbar" aria-label="Merge options">
    <label for="source">Merge from:</label>
    <input id="source" list="all-sources" spellcheck="false" autocomplete="off">
    <datalist id="all-sources"></datalist>
    <button id="apply" class="secondary" type="button">Apply to All</button>
    <span class="spacer"></span>
    <button id="fetch" class="secondary" type="button">Fetch All</button>
    <button id="refresh" class="secondary" type="button">Refresh</button>
    <button id="merge-checked" type="button">Merge Checked</button>
  </div>
  <table>
    <thead>
      <tr>
        <th class="check"><input type="checkbox" id="check-all" aria-label="Select all repositories"></th>
        <th scope="col">Repository</th>
        <th scope="col">Branch</th>
        <th scope="col">Merge from</th>
        <th scope="col" title="↓ commits to merge · ↑ commits only on your branch">↓ Behind ↑ Ahead</th>
        <th scope="col">Status</th>
        <th scope="col" class="action"><span class="visually-hidden">Action</span></th>
      </tr>
    </thead>
    <tbody id="rows"></tbody>
  </table>
  <p id="empty" hidden>No Git repositories are open. Open a folder or a multi-root workspace that contains Git repositories.</p>
  <script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    MergePanel.current = undefined;
    this.rows.forEach((row) => {
      row.listener.dispose();
      clearTimeout(row.timer);
    });
    this.rows.clear();
    this.disposables.forEach((d) => d.dispose());
    this.panel.dispose();
  }
}

module.exports = { MergePanel };
