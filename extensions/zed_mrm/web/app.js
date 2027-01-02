// @ts-check
'use strict';

(function () {
  const isTauri = Boolean(window.__TAURI__?.core?.invoke);
  const token = document.querySelector('meta[name="zed-mrm-token"]')?.getAttribute('content') || '';

  /**
   * Routes API requests to native Tauri Rust commands when running inside mrm_desktop,
   * or to the local Node.js HTTP server when running via `zed-mrm web`.
   * @param {string} url
   * @param {RequestInit} [init]
   */
  async function api(url, init = {}) {
    if (isTauri) {
      const invoke = window.__TAURI__.core.invoke;
      const body = init.body ? JSON.parse(String(init.body)) : {};
      const parsed = new URL(url, 'http://localhost');
      const p = parsed.pathname;

      if (p === '/api/state') return invoke('get_state');
      if (p === '/api/roots') return invoke('set_roots', { roots: body.roots || [] });
      if (p === '/api/prefs') return invoke('set_prefs', { patch: body });
      if (p === '/api/row-source') return invoke('set_row_source', { repo: body.repo, source: body.source });
      if (p === '/api/fetch') return invoke('fetch_repos', { repos: body.repos || null });
      if (p === '/api/merge') return invoke('merge_repos', { items: body.items || [] });
      if (p === '/api/abort') return invoke('abort_merge', { repo: body.repo });
      if (p === '/api/commit') return invoke('commit_repos', { repos: body.repos || [], message: body.message || '', bypassHooks: Boolean(body.bypassHooks) });
      if (p === '/api/push') return invoke('push_repos', { repos: body.repos || [], bypassHooks: Boolean(body.bypassHooks) });
      if (p === '/api/log') {
        return invoke('get_log', {
          repo: parsed.searchParams.get('repo') || '',
          scope: parsed.searchParams.get('scope') || 'ALL',
          limit: Number(parsed.searchParams.get('limit') || 2000),
        });
      }
      if (p === '/api/commit-detail') {
        return invoke('get_commit_detail', {
          repo: parsed.searchParams.get('repo') || '',
          hash: parsed.searchParams.get('hash') || '',
        });
      }
      if (p === '/api/file-diff') {
        return invoke('get_file_diff', {
          repo: parsed.searchParams.get('repo') || '',
          parent: parsed.searchParams.get('parent') || '',
          hash: parsed.searchParams.get('hash') || '',
          status: parsed.searchParams.get('status') || 'M',
          oldPath: parsed.searchParams.get('oldPath') || '',
          path: parsed.searchParams.get('path') || '',
        });
      }
      if (p === '/api/difftool') {
        return invoke('open_difftool', {
          repo: body.repo,
          parent: body.parent,
          hash: body.hash,
          oldPath: body.oldPath || body.path,
          path: body.path,
        });
      }
      if (p === '/api/patch') {
        return invoke('build_patch', {
          repo: body.repo,
          hashes: body.hashes || [],
          subject: body.subject || null,
        });
      }
      throw new Error(`Unsupported Tauri route: ${p}`);
    }

    const res = await fetch(url, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        'X-Zed-Mrm-Token': token,
        ...(init.headers || {}),
      },
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  const byId = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));

  const workspaceRootsEl = byId('workspace-roots');
  const recentWorkspacesEl = byId('recent-workspaces');
  const openFolderBtn = byId('open-folder');
  const sourceInput = byId('source-input');
  const allSourcesList = byId('all-sources');
  const applyAllBtn = byId('apply-all');
  const fetchAllBtn = byId('fetch-all');
  const refreshBtn = byId('refresh');
  const checkAllBox = byId('check-all');
  const repoRowsBody = byId('repo-rows');
  const emptyReposEl = byId('empty-repos');
  const bypassHooksBox = byId('bypass-hooks');
  const bypassPushHooksBox = byId('bypass-push-hooks');
  const commitAllBtn = byId('commit-all');
  const pushAllBtn = byId('push-all');
  const mergeCheckedBtn = byId('merge-checked');
  const bannerEl = byId('banner');

  const logRepoSelect = byId('log-repo');
  const logScopeSelect = byId('log-scope');
  const logSearchInput = byId('log-search');
  const logRefreshBtn = byId('log-refresh');
  const logCountEl = byId('log-count');
  const logCopyHashBtn = byId('log-copy-hash');
  const logCopyPatchBtn = byId('log-copy-patch');
  const logSavePatchBtn = byId('log-save-patch');
  const logCheckAllBox = byId('log-check-all');
  const logRowsBody = byId('log-rows');
  const logFilesList = byId('log-files');
  const logDetailPre = byId('log-detail');
  const detailTitleEl = byId('detail-title');
  const openDiffModalBtn = byId('open-diff-modal');
  const openDifftoolBtn = byId('open-difftool');

  const diffDialog = byId('diff-dialog');
  const diffStatusBadge = byId('diff-status-badge');
  const diffFileTitle = byId('diff-file-title');
  const diffCommitMeta = byId('diff-commit-meta');
  const diffStatsEl = byId('diff-stats');
  const diffModeSplitBtn = byId('diff-mode-split');
  const diffModeUnifiedBtn = byId('diff-mode-unified');
  const diffPrevBtn = byId('diff-prev-file');
  const diffNextBtn = byId('diff-next-file');
  const diffCopyBtn = byId('diff-copy');
  const diffExternalBtn = byId('diff-external');
  const diffCloseBtn = byId('diff-close');
  const diffModalBody = byId('diff-modal-body');

  const commitDialog = byId('commit-dialog');
  const commitForm = byId('commit-form');
  const commitSummaryEl = byId('commit-summary');
  const commitMsgInput = byId('commit-message');
  const dialogBypassBox = byId('dialog-bypass-hooks');
  const commitCancelBtn = byId('commit-cancel');

  const confirmDialog = byId('confirm-dialog');
  const confirmForm = byId('confirm-form');
  const confirmTitleEl = byId('confirm-title');
  const confirmSummaryEl = byId('confirm-summary');
  const confirmOkBtn = byId('confirm-ok');
  const confirmCancelBtn = byId('confirm-cancel');

  /** @type {any} */
  let state = { repositories: [], allSources: [], preferredSource: 'origin/develop', bypassHooks: false, bypassPushHooks: false };
  /** @type {Set<string>} */
  const checkedRepos = new Set();
  /** @type {Map<string, { text: string, severity: string }>} */
  const rowNotes = new Map();
  let busy = false;
  let lastCommitMessage = '';
  let sourceInitialized = false;

  /** @type {any[]} */
  let logEntries = [];
  /** @type {any[]} */
  let filteredLogEntries = [];
  /** @type {Set<string>} */
  const selectedHashes = new Set();
  /** @type {any} */
  let activeDetail = null;
  /** @type {any} */
  let activeFile = null;
  /** @type {any} */
  let activeDiffData = null;
  /** @type {'split' | 'unified'} */
  let diffViewMode = 'split';
  /** @type {Map<string, any>} */
  const diffCache = new Map();

  // Tabs
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-tab');
      document.querySelectorAll('.tab').forEach((t) => {
        const isTarget = t.getAttribute('data-tab') === target;
        t.classList.toggle('active', isTarget);
        t.setAttribute('aria-selected', String(isTarget));
      });
      document.querySelectorAll('.tab-panel').forEach((p) => {
        const isTarget = p.id === `tab-${target}`;
        p.classList.toggle('active', isTarget);
        /** @type {HTMLElement} */ (p).hidden = !isTarget;
      });
      if (target === 'log' && logEntries.length === 0 && logRepoSelect.value) {
        loadLog();
      }
    });
  });

  function showBanner(text, isError = false) {
    if (!text) {
      bannerEl.hidden = true;
      bannerEl.textContent = '';
      bannerEl.className = 'banner';
      return;
    }
    bannerEl.hidden = false;
    bannerEl.textContent = text;
    bannerEl.className = `banner ${isError ? 'error' : 'ok'}`;
  }

  function fillDatalist(listEl, values) {
    listEl.replaceChildren(
      ...values.map((v) => {
        const opt = document.createElement('option');
        opt.value = v;
        return opt;
      }),
    );
  }

  function renderState(next) {
    state = next;
    workspaceRootsEl.textContent = state.roots?.length ? state.roots.join('  •  ') : 'No folder selected';
    if (isTauri) {
      openFolderBtn.hidden = false;
      const recents = state.recentRoots || [];
      recentWorkspacesEl.hidden = recents.length === 0;
      if (recents.length > 0) {
        recentWorkspacesEl.replaceChildren(
          ...recents.map((list, idx) => {
            const opt = document.createElement('option');
            opt.value = String(idx);
            opt.textContent = list.map((p) => p.split(/[\\/]/).pop() || p).join(', ');
            opt.title = list.join(' • ');
            return opt;
          }),
        );
        const currentKey = (state.roots || []).join('\0');
        const matchIdx = recents.findIndex((list) => list.join('\0') === currentKey);
        if (matchIdx >= 0) recentWorkspacesEl.value = String(matchIdx);
      }
    }
    if (!sourceInitialized) {
      sourceInput.value = state.preferredSource || 'origin/develop';
      sourceInitialized = true;
    }
    bypassHooksBox.checked = Boolean(state.bypassHooks);
    bypassPushHooksBox.checked = Boolean(state.bypassPushHooks);
    fillDatalist(allSourcesList, state.allSources || []);

    repoRowsBody.replaceChildren();
    const repos = state.repositories || [];
    emptyReposEl.hidden = repos.length > 0;

    for (const r of repos) {
      const tr = document.createElement('tr');
      const mergeable = Boolean(r.status?.canMerge) && !busy;

      const checkTd = document.createElement('td');
      checkTd.className = 'check';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.disabled = !mergeable;
      cb.checked = mergeable && checkedRepos.has(r.root);
      cb.addEventListener('change', () => {
        if (cb.checked) checkedRepos.add(r.root);
        else checkedRepos.delete(r.root);
        updateBulkButtons();
      });
      checkTd.appendChild(cb);
      tr.appendChild(checkTd);

      const nameTd = document.createElement('td');
      nameTd.className = 'repo-name';
      nameTd.textContent = r.name;
      nameTd.title = r.root;
      tr.appendChild(nameTd);

      const branchTd = document.createElement('td');
      branchTd.className = 'branch-cell';
      branchTd.textContent = r.branchDisplay;
      tr.appendChild(branchTd);

      const sourceTd = document.createElement('td');
      const srcInput = document.createElement('input');
      srcInput.type = 'text';
      srcInput.value = r.source || '';
      srcInput.disabled = busy;
      const listId = `list-${btoa(unescape(encodeURIComponent(r.root))).replace(/[^a-z0-9]/gi, '')}`;
      const dl = document.createElement('datalist');
      dl.id = listId;
      fillDatalist(dl, r.sources || []);
      srcInput.setAttribute('list', listId);
      srcInput.addEventListener('change', async () => {
        state = await api('/api/row-source', {
          method: 'POST',
          body: JSON.stringify({ repo: r.root, source: srcInput.value }),
        });
        renderState(state);
      });
      sourceTd.append(srcInput, dl);
      tr.appendChild(sourceTd);

      const countsTd = document.createElement('td');
      countsTd.className = 'counts-cell';
      countsTd.textContent = r.countsText || '–';
      tr.appendChild(countsTd);

      const statusTd = document.createElement('td');
      const note = rowNotes.get(r.root);
      const text = note
        ? note.severity === 'error'
          ? note.text
          : `${note.text} · ${r.status.text}`
        : r.status.text;
      const sev = note && note.severity === 'error' ? 'error' : r.status.severity;
      statusTd.className = `status-${sev}`;
      statusTd.textContent = text;
      tr.appendChild(statusTd);

      // Merge / Abort button
      const mergeTd = document.createElement('td');
      mergeTd.className = 'action';
      const mergeBtn = document.createElement('button');
      mergeBtn.type = 'button';
      if (r.status?.canAbort) {
        mergeBtn.textContent = 'Abort';
        mergeBtn.className = 'secondary';
        mergeBtn.disabled = busy;
        mergeBtn.addEventListener('click', () => handleAbort(r));
      } else {
        mergeBtn.textContent = 'Merge';
        mergeBtn.disabled = !mergeable;
        mergeBtn.addEventListener('click', () => handleMerge([r]));
      }
      mergeTd.appendChild(mergeBtn);
      tr.appendChild(mergeTd);

      // Commit button
      const commitTd = document.createElement('td');
      commitTd.className = 'action';
      const commitBtn = document.createElement('button');
      commitBtn.type = 'button';
      commitBtn.className = 'secondary';
      commitBtn.textContent = r.commitText || 'Commit';
      commitBtn.disabled = !r.canCommit || busy;
      commitBtn.addEventListener('click', () => handleCommit([r]));
      commitTd.appendChild(commitBtn);
      tr.appendChild(commitTd);

      // Push button
      const pushTd = document.createElement('td');
      pushTd.className = 'action';
      const pushBtn = document.createElement('button');
      pushBtn.type = 'button';
      pushBtn.className = 'secondary';
      pushBtn.textContent = r.pushText || 'Push';
      pushBtn.disabled = !r.canPush || busy;
      pushBtn.addEventListener('click', () => handlePush([r]));
      pushTd.appendChild(pushBtn);
      tr.appendChild(pushTd);

      repoRowsBody.appendChild(tr);
    }

    // Sync Log repo selector
    const prevLogRepo = logRepoSelect.value || state.logRepo;
    logRepoSelect.replaceChildren(
      ...repos.map((r) => {
        const opt = document.createElement('option');
        opt.value = r.root;
        opt.textContent = `${r.name} (${r.branchDisplay})`;
        return opt;
      }),
    );
    if (prevLogRepo && repos.some((r) => r.root === prevLogRepo)) {
      logRepoSelect.value = prevLogRepo;
    }
    if (state.logScope) logScopeSelect.value = state.logScope;

    updateBulkButtons();
  }

  function updateBulkButtons() {
    const repos = state.repositories || [];
    const mergeable = repos.filter((r) => r.status?.canMerge && !busy);
    const checked = mergeable.filter((r) => checkedRepos.has(r.root));
    checkAllBox.disabled = mergeable.length === 0 || busy;
    checkAllBox.checked = mergeable.length > 0 && checked.length === mergeable.length;
    checkAllBox.indeterminate = checked.length > 0 && checked.length < mergeable.length;

    mergeCheckedBtn.disabled = busy || checked.length === 0;
    mergeCheckedBtn.textContent = checked.length > 0 ? `Merge Checked (${checked.length})` : 'Merge Checked';
    commitAllBtn.disabled = busy || !repos.some((r) => r.canCommit);
    pushAllBtn.disabled = busy || !repos.some((r) => r.canPush);
    fetchAllBtn.disabled = busy;
    fetchAllBtn.textContent = busy ? 'Working…' : 'Fetch All';
    refreshBtn.disabled = busy;
  }

  /** @param {string} title @param {string} summary @param {string} okLabel */
  function confirmAction(title, summary, okLabel) {
    return new Promise((resolve) => {
      confirmTitleEl.textContent = title;
      confirmSummaryEl.textContent = summary;
      confirmOkBtn.textContent = okLabel;
      const cleanup = () => {
        confirmForm.removeEventListener('submit', onOk);
        confirmCancelBtn.removeEventListener('click', onCancel);
      };
      const onOk = (e) => {
        e.preventDefault();
        cleanup();
        confirmDialog.close();
        resolve(true);
      };
      const onCancel = () => {
        cleanup();
        confirmDialog.close();
        resolve(false);
      };
      confirmForm.addEventListener('submit', onOk);
      confirmCancelBtn.addEventListener('click', onCancel);
      confirmDialog.showModal();
    });
  }

  /** @param {any[]} rows */
  function promptCommit(rows) {
    return new Promise((resolve) => {
      const lines = rows.map((r) => {
        const untracked = r.changes.untracked > 0 ? `, ${r.changes.untracked} untracked` : '';
        return `   ${r.name}  (${r.changes.total} change${r.changes.total === 1 ? '' : 's'}${untracked})`;
      });
      commitSummaryEl.textContent = `Stage all changes and commit them in:\n${lines.join('\n')}`;
      commitMsgInput.value = lastCommitMessage;
      dialogBypassBox.checked = bypassHooksBox.checked;
      const cleanup = () => {
        commitForm.removeEventListener('submit', onOk);
        commitCancelBtn.removeEventListener('click', onCancel);
      };
      const onOk = (e) => {
        e.preventDefault();
        const msg = commitMsgInput.value.trim();
        if (!msg) return;
        cleanup();
        commitDialog.close();
        resolve({ message: msg, bypassHooks: dialogBypassBox.checked });
      };
      const onCancel = () => {
        cleanup();
        commitDialog.close();
        resolve(null);
      };
      commitForm.addEventListener('submit', onOk);
      commitCancelBtn.addEventListener('click', onCancel);
      commitDialog.showModal();
      commitMsgInput.focus();
    });
  }

  async function applyAll() {
    const src = sourceInput.value.trim();
    if (!src) return;
    busy = true;
    updateBulkButtons();
    try {
      const next = await api('/api/prefs', { method: 'POST', body: JSON.stringify({ source: src }) });
      renderState(next);
    } finally {
      busy = false;
      updateBulkButtons();
    }
  }

  async function refresh() {
    busy = true;
    updateBulkButtons();
    try {
      const next = await api('/api/state');
      renderState(next);
    } finally {
      busy = false;
      updateBulkButtons();
    }
  }

  async function handleMerge(rows) {
    const ready = rows.filter((r) => r.status?.canMerge);
    if (ready.length === 0) return;
    const bySource = new Map();
    for (const r of ready) {
      const list = bySource.get(r.source) || [];
      list.push(r);
      bySource.set(r.source, list);
    }
    const summary = [...bySource.entries()]
      .map(([src, list]) => `Merge '${src}' into:\n` + list.map((r) => `   ${r.name}  →  ${r.branchDisplay}`).join('\n'))
      .join('\n\n');
    const ok = await confirmAction('Merge Across Repositories', summary, 'Merge');
    if (!ok) return;

    busy = true;
    updateBulkButtons();
    showBanner('');
    try {
      const res = await api('/api/merge', {
        method: 'POST',
        body: JSON.stringify({ items: ready.map((r) => ({ repo: r.root, source: r.source })) }),
      });
      const lines = res.results.map((r) => `${r.repo}: ${r.outcome} — ${r.message}`);
      const hasProblem = res.results.some((r) => r.outcome !== 'merged');
      showBanner(lines.join('\n'), hasProblem);
      renderState(res.state);
    } catch (err) {
      showBanner(err.message, true);
    } finally {
      busy = false;
      updateBulkButtons();
    }
  }

  async function handleAbort(row) {
    const ok = await confirmAction('Abort Merge', `Run git merge --abort in ${row.name}?`, 'Abort Merge');
    if (!ok) return;
    busy = true;
    updateBulkButtons();
    try {
      const res = await api('/api/abort', { method: 'POST', body: JSON.stringify({ repo: row.root }) });
      showBanner(`${row.name}: ${res.outcome.message}`, !res.outcome.ok);
      renderState(res.state);
    } finally {
      busy = false;
      updateBulkButtons();
    }
  }

  async function handleCommit(rows) {
    const ready = rows.filter((r) => r.canCommit);
    if (ready.length === 0) return;
    const input = await promptCommit(ready);
    if (!input) return;
    lastCommitMessage = input.message;
    bypassHooksBox.checked = input.bypassHooks;

    busy = true;
    updateBulkButtons();
    showBanner('');
    try {
      const res = await api('/api/commit', {
        method: 'POST',
        body: JSON.stringify({ repos: ready.map((r) => r.root), message: input.message, bypassHooks: input.bypassHooks }),
      });
      for (const r of res.results) {
        rowNotes.set(r.root, {
          text: r.statusText,
          severity: r.outcome.kind === 'failed' ? 'error' : 'ok',
        });
      }
      const failed = res.results.filter((r) => r.outcome.kind === 'failed');
      const detail = failed[0]?.outcome?.detail ? `\n\n${failed[0].outcome.detail}` : '';
      showBanner(`${res.report}${detail}`, failed.length > 0);
      renderState(res.state);
    } catch (err) {
      showBanner(err.message, true);
    } finally {
      busy = false;
      updateBulkButtons();
    }
  }

  async function handlePush(rows) {
    const ready = rows.filter((r) => r.canPush && r.pushTarget);
    if (ready.length === 0) return;
    const bypassHooks = bypassPushHooksBox.checked;
    const lines = ready.map((r) => {
      const what = r.pushTarget.setUpstream ? 'new branch' : `${r.pushAhead} commit${r.pushAhead === 1 ? '' : 's'}`;
      return `   ${r.name}  →  ${r.pushTarget.display}  (${what})`;
    });
    const hooksNote = bypassHooks ? 'Git hooks are skipped (--no-verify).' : 'Git hooks run as usual.';
    const ok = await confirmAction('Push Across Repositories', `Push to:\n${lines.join('\n')}\n\n${hooksNote}`, 'Push');
    if (!ok) return;

    busy = true;
    updateBulkButtons();
    showBanner('');
    try {
      const res = await api('/api/push', {
        method: 'POST',
        body: JSON.stringify({ repos: ready.map((r) => r.root), bypassHooks }),
      });
      for (const r of res.results) {
        rowNotes.set(r.root, {
          text: r.statusText,
          severity: r.outcome.kind === 'failed' || r.outcome.kind === 'rejected' ? 'error' : 'ok',
        });
      }
      const failed = res.results.filter((r) => r.outcome.kind === 'failed' || r.outcome.kind === 'rejected');
      const detail = failed[0]?.outcome?.detail ? `\n\n${failed[0].outcome.detail}` : '';
      showBanner(`${res.report}${detail}`, failed.length > 0);
      renderState(res.state);
    } catch (err) {
      showBanner(err.message, true);
    } finally {
      busy = false;
      updateBulkButtons();
    }
  }

  openFolderBtn.addEventListener('click', async () => {
    if (!isTauri || !window.__TAURI__?.dialog?.open) return;
    const selected = await window.__TAURI__.dialog.open({
      directory: true,
      multiple: true,
      title: 'Select Workspace Folder(s) Containing Git Repositories',
    });
    if (!selected) return;
    const roots = Array.isArray(selected) ? selected : [selected];
    if (roots.length === 0) return;
    sourceInitialized = false;
    logEntries = [];
    const next = await api('/api/roots', { method: 'POST', body: JSON.stringify({ roots }) });
    renderState(next);
  });

  recentWorkspacesEl.addEventListener('change', async () => {
    const idx = Number(recentWorkspacesEl.value);
    const chosen = (state.recentRoots || [])[idx];
    if (!chosen || chosen.length === 0) return;
    sourceInitialized = false;
    logEntries = [];
    const next = await api('/api/roots', { method: 'POST', body: JSON.stringify({ roots: chosen }) });
    renderState(next);
  });

  applyAllBtn.addEventListener('click', applyAll);
  sourceInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') applyAll();
  });
  refreshBtn.addEventListener('click', refresh);
  fetchAllBtn.addEventListener('click', async () => {
    busy = true;
    updateBulkButtons();
    showBanner('');
    try {
      const res = await api('/api/fetch', { method: 'POST', body: JSON.stringify({}) });
      const failed = res.results.filter((r) => !r.ok);
      showBanner(
        failed.length > 0 ? failed.map((f) => `${f.repo}: ${f.message}`).join('\n') : `Fetched ${res.results.length} repositories.`,
        failed.length > 0,
      );
      renderState(res.state);
    } finally {
      busy = false;
      updateBulkButtons();
    }
  });

  checkAllBox.addEventListener('change', () => {
    const mergeable = (state.repositories || []).filter((r) => r.status?.canMerge);
    if (checkAllBox.checked) mergeable.forEach((r) => checkedRepos.add(r.root));
    else checkedRepos.clear();
    renderState(state);
  });

  bypassHooksBox.addEventListener('change', async () => {
    state = await api('/api/prefs', { method: 'POST', body: JSON.stringify({ bypassHooks: bypassHooksBox.checked }) });
  });
  bypassPushHooksBox.addEventListener('change', async () => {
    state = await api('/api/prefs', { method: 'POST', body: JSON.stringify({ bypassPushHooks: bypassPushHooksBox.checked }) });
  });

  mergeCheckedBtn.addEventListener('click', () => {
    handleMerge((state.repositories || []).filter((r) => checkedRepos.has(r.root)));
  });
  commitAllBtn.addEventListener('click', () => handleCommit(state.repositories || []));
  pushAllBtn.addEventListener('click', () => handlePush(state.repositories || []));

  window.addEventListener('focus', () => {
    if (!busy) refresh();
  });

  // -------------------------------------------------------------------------
  // Log Tab
  // -------------------------------------------------------------------------
  async function loadLog() {
    const repo = logRepoSelect.value;
    if (!repo) return;
    logCountEl.textContent = 'Loading…';
    selectedHashes.clear();
    activeDetail = null;
    activeFile = null;
    activeDiffData = null;
    diffCache.clear();
    logFilesList.replaceChildren();
    logDetailPre.textContent = '';
    openDiffModalBtn.hidden = true;
    openDifftoolBtn.hidden = true;
    const data = await api(`/api/log?repo=${encodeURIComponent(repo)}&scope=${encodeURIComponent(logScopeSelect.value)}`);
    logEntries = data.entries || [];
    filterLog();
  }

  function filterLog() {
    const q = logSearchInput.value.trim().toLowerCase();
    filteredLogEntries = !q
      ? logEntries
      : logEntries.filter((e) =>
          [e.hash, e.authorName, e.authorEmail, e.committerName, e.subject, e.refs.join(' '), e.authorDate]
            .some((f) => String(f).toLowerCase().includes(q)),
        );
    logCountEl.textContent = q
      ? `${filteredLogEntries.length} of ${logEntries.length} commits`
      : `${logEntries.length} commits`;
    renderLogRows();
  }

  function renderLogRows() {
    logRowsBody.replaceChildren();
    for (const e of filteredLogEntries) {
      const tr = document.createElement('tr');
      if (selectedHashes.has(e.hash)) tr.classList.add('selected');

      const checkTd = document.createElement('td');
      checkTd.className = 'check';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = selectedHashes.has(e.hash);
      cb.addEventListener('click', (ev) => ev.stopPropagation());
      cb.addEventListener('change', () => {
        if (cb.checked) selectedHashes.add(e.hash);
        else selectedHashes.delete(e.hash);
        updateLogButtons();
        tr.classList.toggle('selected', cb.checked);
      });
      checkTd.appendChild(cb);
      tr.appendChild(checkTd);

      const cols = [e.shortHash, e.subject, `${e.authorName} <${e.authorEmail}>`, e.authorDate, e.refKind || '', e.refs.join(', ')];
      cols.forEach((val, idx) => {
        const td = document.createElement('td');
        if (idx === 0 || idx === 3) td.className = 'mono';
        td.textContent = val;
        tr.appendChild(td);
      });

      tr.addEventListener('click', async () => {
        selectedHashes.clear();
        selectedHashes.add(e.hash);
        renderLogRows();
        updateLogButtons();
        await loadCommitDetail(e);
      });

      logRowsBody.appendChild(tr);
    }
    updateLogButtons();
  }

  function updateLogButtons() {
    const count = selectedHashes.size;
    logCopyHashBtn.disabled = count === 0;
    logCopyPatchBtn.disabled = count === 0;
    logSavePatchBtn.disabled = count === 0;
    logCheckAllBox.checked = filteredLogEntries.length > 0 && filteredLogEntries.every((e) => selectedHashes.has(e.hash));
  }

  /**
   * Parses unified git diff text into structured hunks with old/new line numbers.
   * @param {string} diffText
   */
  function parseUnifiedDiff(diffText) {
    const lines = diffText.split(/\r?\n/);
    const hunks = [];
    let current = null;
    let oldLn = 0;
    let newLn = 0;
    let additions = 0;
    let deletions = 0;

    for (const line of lines) {
      const hunkMatch = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
      if (hunkMatch) {
        oldLn = Number(hunkMatch[1]);
        newLn = Number(hunkMatch[2]);
        current = { header: line, rows: [] };
        hunks.push(current);
        continue;
      }
      if (!current) continue;
      if (line.startsWith('+') && !line.startsWith('+++')) {
        additions += 1;
        current.rows.push({ kind: 'add', oldLn: '', newLn: newLn++, text: line.slice(1), raw: line });
      } else if (line.startsWith('-') && !line.startsWith('---')) {
        deletions += 1;
        current.rows.push({ kind: 'del', oldLn: oldLn++, newLn: '', text: line.slice(1), raw: line });
      } else if (line.startsWith(' ')) {
        current.rows.push({ kind: 'ctx', oldLn: oldLn++, newLn: newLn++, text: line.slice(1), raw: line });
      } else if (line.startsWith('\\')) {
        current.rows.push({ kind: 'meta', oldLn: '', newLn: '', text: line, raw: line });
      }
    }
    return { hunks, additions, deletions };
  }

  /**
   * Builds a clean DOM unified diff table (all text via textContent).
   * @param {string} diffText
   */
  function renderUnifiedDiffElement(diffText) {
    const parsed = parseUnifiedDiff(diffText);
    if (parsed.hunks.length === 0) {
      const pre = document.createElement('pre');
      pre.className = 'detail-pre';
      pre.textContent = diffText || '(no textual changes in diff)';
      return pre;
    }
    const table = document.createElement('table');
    table.className = 'diff-table';
    const tbody = document.createElement('tbody');

    for (const hunk of parsed.hunks) {
      const htr = document.createElement('tr');
      htr.className = 'diff-hunk';
      const htd = document.createElement('td');
      htd.colSpan = 3;
      htd.textContent = hunk.header;
      htr.appendChild(htd);
      tbody.appendChild(htr);

      for (const r of hunk.rows) {
        const tr = document.createElement('tr');
        tr.className = r.kind === 'add' ? 'diff-add' : r.kind === 'del' ? 'diff-del' : '';
        const tdOld = document.createElement('td');
        tdOld.className = 'diff-ln';
        tdOld.textContent = String(r.oldLn);
        const tdNew = document.createElement('td');
        tdNew.className = 'diff-ln';
        tdNew.textContent = String(r.newLn);
        const tdCode = document.createElement('td');
        tdCode.className = 'diff-code';
        const prefix = r.kind === 'add' ? '+' : r.kind === 'del' ? '-' : r.kind === 'ctx' ? ' ' : '';
        tdCode.textContent = `${prefix}${r.text}`;
        tr.append(tdOld, tdNew, tdCode);
        tbody.appendChild(tr);
      }
    }
    table.appendChild(tbody);
    return table;
  }

  /**
   * Builds a side-by-side DOM diff table aligning removed and added lines per change block.
   * @param {string} diffText
   */
  function renderSplitDiffElement(diffText) {
    const parsed = parseUnifiedDiff(diffText);
    if (parsed.hunks.length === 0) {
      const div = document.createElement('div');
      div.className = 'diff-notice';
      div.textContent = diffText || 'No textual changes in this file.';
      return div;
    }

    const table = document.createElement('table');
    table.className = 'diff-table';
    const tbody = document.createElement('tbody');

    const appendSplitRow = (left, right) => {
      const tr = document.createElement('tr');
      const tdLNum = document.createElement('td');
      tdLNum.className = `diff-ln ${left ? (left.kind === 'del' ? 'diff-del' : '') : 'diff-empty'}`;
      tdLNum.textContent = left ? String(left.oldLn) : '';

      const tdLCode = document.createElement('td');
      tdLCode.className = `diff-code ${left ? (left.kind === 'del' ? 'diff-del' : '') : 'diff-empty'}`;
      tdLCode.textContent = left ? left.text : '';

      const tdRNum = document.createElement('td');
      tdRNum.className = `diff-ln diff-split-sep ${right ? (right.kind === 'add' ? 'diff-add' : '') : 'diff-empty'}`;
      tdRNum.textContent = right ? String(right.newLn) : '';

      const tdRCode = document.createElement('td');
      tdRCode.className = `diff-code ${right ? (right.kind === 'add' ? 'diff-add' : '') : 'diff-empty'}`;
      tdRCode.textContent = right ? right.text : '';

      tr.append(tdLNum, tdLCode, tdRNum, tdRCode);
      tbody.appendChild(tr);
    };

    for (const hunk of parsed.hunks) {
      const htr = document.createElement('tr');
      htr.className = 'diff-hunk';
      const htd = document.createElement('td');
      htd.colSpan = 4;
      htd.textContent = hunk.header;
      htr.appendChild(htd);
      tbody.appendChild(htr);

      let i = 0;
      while (i < hunk.rows.length) {
        const row = hunk.rows[i];
        if (row.kind === 'ctx' || row.kind === 'meta') {
          appendSplitRow(row, row);
          i += 1;
          continue;
        }
        const dels = [];
        const adds = [];
        while (i < hunk.rows.length && (hunk.rows[i].kind === 'del' || hunk.rows[i].kind === 'add')) {
          if (hunk.rows[i].kind === 'del') dels.push(hunk.rows[i]);
          else adds.push(hunk.rows[i]);
          i += 1;
        }
        const count = Math.max(dels.length, adds.length);
        for (let k = 0; k < count; k += 1) {
          appendSplitRow(dels[k] || null, adds[k] || null);
        }
      }
    }

    table.appendChild(tbody);
    return table;
  }

  /**
   * Fetches and caches diff data for one changed file.
   * @param {any} detail
   * @param {any} file
   */
  async function fetchFileDiff(detail, file) {
    const repo = logRepoSelect.value;
    const key = `${repo}\0${detail.entry.hash}\0${file.oldPath}\0${file.path}`;
    if (diffCache.has(key)) return diffCache.get(key);
    const diffRes = await api(
      `/api/file-diff?repo=${encodeURIComponent(repo)}&parent=${encodeURIComponent(detail.parent)}&hash=${encodeURIComponent(detail.entry.hash)}&path=${encodeURIComponent(file.path)}&oldPath=${encodeURIComponent(file.oldPath)}&status=${encodeURIComponent(file.status || 'M')}`,
    );
    diffCache.set(key, diffRes);
    return diffRes;
  }

  /**
   * Selects a changed file and updates the inline preview pane.
   * @param {any} file
   */
  async function selectChangedFile(file) {
    if (!activeDetail) return;
    const items = [...logFilesList.querySelectorAll('li')];
    const idx = (activeDetail.files || []).indexOf(file);
    items.forEach((n, i) => n.classList.toggle('active', i === idx));

    activeFile = file;
    detailTitleEl.textContent = `${file.path} (${activeDetail.entry.shortHash})`;
    openDiffModalBtn.hidden = false;
    openDifftoolBtn.hidden = false;
    logDetailPre.textContent = 'Loading diff…';

    try {
      const diffData = await fetchFileDiff(activeDetail, file);
      activeDiffData = diffData;
      if (diffData.binary) {
        logDetailPre.textContent = 'Binary file (textual diff not available).';
      } else {
        logDetailPre.replaceChildren(renderUnifiedDiffElement(diffData.diff));
      }
    } catch (err) {
      logDetailPre.textContent = `Failed to load diff: ${err.message}`;
    }
  }

  function renderDiffModal() {
    if (!activeDetail || !activeFile || !activeDiffData) return;
    const files = activeDetail.files || [];
    const idx = files.indexOf(activeFile);

    const statusNames = { A: 'Added', M: 'Modified', D: 'Deleted', R: 'Renamed', C: 'Copied' };
    diffStatusBadge.textContent = statusNames[activeFile.status] || activeFile.status || 'M';
    diffFileTitle.textContent = activeFile.oldPath !== activeFile.path
      ? `${activeFile.oldPath} → ${activeFile.path}`
      : activeFile.path;
    diffCommitMeta.textContent = `${activeDetail.entry.shortHash} · ${activeDetail.entry.subject}`;

    const parsed = parseUnifiedDiff(activeDiffData.diff || '');
    const plus = document.createElement('span');
    plus.className = 'plus';
    plus.textContent = `+${parsed.additions}`;
    const minus = document.createElement('span');
    minus.className = 'minus';
    minus.textContent = `-${parsed.deletions}`;
    diffStatsEl.replaceChildren(plus, minus);

    diffPrevBtn.disabled = idx <= 0;
    diffNextBtn.disabled = idx < 0 || idx >= files.length - 1;
    diffModeSplitBtn.classList.toggle('active', diffViewMode === 'split');
    diffModeUnifiedBtn.classList.toggle('active', diffViewMode === 'unified');

    if (activeDiffData.binary) {
      const notice = document.createElement('div');
      notice.className = 'diff-notice';
      notice.textContent = 'Binary file changed (no textual diff available).';
      diffModalBody.replaceChildren(notice);
      return;
    }

    const view = diffViewMode === 'split'
      ? renderSplitDiffElement(activeDiffData.diff || '')
      : renderUnifiedDiffElement(activeDiffData.diff || '');
    diffModalBody.replaceChildren(view);
  }

  /**
   * Opens the File Diff Viewer modal for a changed file.
   * @param {any} file
   */
  async function openFileDiffModal(file) {
    await selectChangedFile(file);
    if (!activeDiffData) return;
    renderDiffModal();
    if (!diffDialog.open) diffDialog.showModal();
  }

  async function loadCommitDetail(entry) {
    const repo = logRepoSelect.value;
    detailTitleEl.textContent = `Commit ${entry.shortHash}`;
    openDiffModalBtn.hidden = true;
    openDifftoolBtn.hidden = true;
    activeFile = null;
    activeDiffData = null;
    logDetailPre.textContent = 'Loading commit details…';
    try {
      const detail = await api(`/api/commit-detail?repo=${encodeURIComponent(repo)}&hash=${encodeURIComponent(entry.hash)}`);
      activeDetail = { entry, ...detail };
      logDetailPre.textContent = detail.details || '';
      logFilesList.replaceChildren();
      for (const f of detail.files || []) {
        const li = document.createElement('li');
        li.textContent = f.label;
        li.title = 'Click to preview diff · Double-click to open Diff Viewer';
        li.addEventListener('click', () => selectChangedFile(f));
        li.addEventListener('dblclick', () => openFileDiffModal(f));
        logFilesList.appendChild(li);
      }
    } catch (err) {
      logDetailPre.textContent = `Failed to load commit details: ${err.message}`;
    }
  }

  logFilesList.addEventListener('keydown', (e) => {
    if (!activeDetail || !activeDetail.files?.length) return;
    const files = activeDetail.files;
    const idx = activeFile ? files.indexOf(activeFile) : -1;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      selectChangedFile(files[Math.min(files.length - 1, idx + 1)]);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      selectChangedFile(files[Math.max(0, idx <= 0 ? 0 : idx - 1)]);
    } else if (e.key === 'Enter' && activeFile) {
      e.preventDefault();
      openFileDiffModal(activeFile);
    }
  });

  openDiffModalBtn.addEventListener('click', () => {
    if (activeFile) openFileDiffModal(activeFile);
  });

  diffModeSplitBtn.addEventListener('click', () => {
    diffViewMode = 'split';
    renderDiffModal();
  });
  diffModeUnifiedBtn.addEventListener('click', () => {
    diffViewMode = 'unified';
    renderDiffModal();
  });
  diffPrevBtn.addEventListener('click', () => {
    if (!activeDetail || !activeFile) return;
    const idx = activeDetail.files.indexOf(activeFile);
    if (idx > 0) openFileDiffModal(activeDetail.files[idx - 1]);
  });
  diffNextBtn.addEventListener('click', () => {
    if (!activeDetail || !activeFile) return;
    const idx = activeDetail.files.indexOf(activeFile);
    if (idx >= 0 && idx < activeDetail.files.length - 1) openFileDiffModal(activeDetail.files[idx + 1]);
  });
  diffCopyBtn.addEventListener('click', async () => {
    if (activeDiffData?.diff) await navigator.clipboard.writeText(activeDiffData.diff);
  });
  diffExternalBtn.addEventListener('click', () => openDifftoolBtn.click());
  diffCloseBtn.addEventListener('click', () => diffDialog.close());
  diffDialog.addEventListener('keydown', (e) => {
    if (e.key === '[') diffPrevBtn.click();
    else if (e.key === ']') diffNextBtn.click();
  });

  openDifftoolBtn.addEventListener('click', async () => {
    if (!activeDetail || !activeFile) return;
    const res = await api('/api/difftool', {
      method: 'POST',
      body: JSON.stringify({
        repo: logRepoSelect.value,
        parent: activeDetail.parent,
        hash: activeDetail.entry.hash,
        path: activeFile.path,
        oldPath: activeFile.oldPath,
      }),
    });
    if (!res.launched) showBanner(`git difftool: ${res.reason}`, true);
  });

  logRepoSelect.addEventListener('change', loadLog);
  logScopeSelect.addEventListener('change', loadLog);
  logRefreshBtn.addEventListener('click', loadLog);
  logSearchInput.addEventListener('input', filterLog);
  logCheckAllBox.addEventListener('change', () => {
    if (logCheckAllBox.checked) filteredLogEntries.forEach((e) => selectedHashes.add(e.hash));
    else selectedHashes.clear();
    renderLogRows();
  });

  logCopyHashBtn.addEventListener('click', async () => {
    const ordered = filteredLogEntries.filter((e) => selectedHashes.has(e.hash)).map((e) => e.hash);
    await navigator.clipboard.writeText(ordered.join('\n'));
  });

  async function requestPatch(download) {
    const selected = filteredLogEntries.filter((e) => selectedHashes.has(e.hash)).reverse();
    if (selected.length === 0) return;
    const res = await api('/api/patch', {
      method: 'POST',
      body: JSON.stringify({
        repo: logRepoSelect.value,
        hashes: selected.map((e) => e.hash),
        subject: selected.length === 1 ? selected[0].subject : undefined,
      }),
    });
    if (!download) {
      await navigator.clipboard.writeText(res.patch);
      return;
    }
    if (isTauri && window.__TAURI__?.dialog?.save) {
      const savePath = await window.__TAURI__.dialog.save({ defaultPath: res.filename });
      if (savePath) {
        await window.__TAURI__.core.invoke('save_patch_file', { path: savePath, content: res.patch });
      }
      return;
    }
    const blob = new Blob([res.patch], { type: 'text/x-patch;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = res.filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  logCopyPatchBtn.addEventListener('click', () => requestPatch(false));
  logSavePatchBtn.addEventListener('click', () => requestPatch(true));

  refresh().catch((err) => showBanner(err.message, true));
})();
