// @ts-check
'use strict';

(function () {
  const token = document.querySelector('meta[name="zed-mrm-token"]')?.getAttribute('content') || '';

  /** @param {string} url @param {RequestInit} [init] */
  async function api(url, init = {}) {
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
  const openDifftoolBtn = byId('open-difftool');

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
    workspaceRootsEl.textContent = state.roots.join('  •  ');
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
    logFilesList.replaceChildren();
    logDetailPre.textContent = '';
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

  async function loadCommitDetail(entry) {
    const repo = logRepoSelect.value;
    detailTitleEl.textContent = `Commit ${entry.shortHash}`;
    openDifftoolBtn.hidden = true;
    activeFile = null;
    const detail = await api(`/api/commit-detail?repo=${encodeURIComponent(repo)}&hash=${encodeURIComponent(entry.hash)}`);
    activeDetail = { entry, ...detail };
    logDetailPre.textContent = detail.details || '';
    logFilesList.replaceChildren();
    for (const f of detail.files || []) {
      const li = document.createElement('li');
      li.textContent = f.label;
      li.addEventListener('click', async () => {
        logFilesList.querySelectorAll('li').forEach((n) => n.classList.remove('active'));
        li.classList.add('active');
        activeFile = f;
        detailTitleEl.textContent = `${f.path} (${entry.shortHash})`;
        openDifftoolBtn.hidden = false;
        const diffRes = await api(
          `/api/file-diff?repo=${encodeURIComponent(repo)}&parent=${encodeURIComponent(detail.parent)}&hash=${encodeURIComponent(entry.hash)}&path=${encodeURIComponent(f.path)}&oldPath=${encodeURIComponent(f.oldPath)}`,
        );
        logDetailPre.textContent = diffRes.diff || '(empty diff)';
      });
      logFilesList.appendChild(li);
    }
  }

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
