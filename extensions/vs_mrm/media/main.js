// @ts-check
'use strict';

// Runs inside the webview. Builds rows with DOM APIs (textContent only), so repository and branch names are never parsed as HTML.
(function () {
  const vscode = acquireVsCodeApi();

  /** @param {string} id */
  const byId = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
  const sourceInput = /** @type {HTMLInputElement} */ (byId('source'));
  const allSources = /** @type {HTMLDataListElement} */ (byId('all-sources'));
  const applyButton = /** @type {HTMLButtonElement} */ (byId('apply'));
  const fetchButton = /** @type {HTMLButtonElement} */ (byId('fetch'));
  const refreshButton = /** @type {HTMLButtonElement} */ (byId('refresh'));
  const mergeCheckedButton = /** @type {HTMLButtonElement} */ (byId('merge-checked'));
  const checkAll = /** @type {HTMLInputElement} */ (byId('check-all'));
  const tbody = byId('rows');
  const empty = byId('empty');

  /**
   * @typedef {object} RowView
   * @property {HTMLTableRowElement} tr
   * @property {HTMLInputElement} check
   * @property {HTMLTableCellElement} name
   * @property {HTMLTableCellElement} branch
   * @property {HTMLInputElement} source
   * @property {HTMLDataListElement} list
   * @property {HTMLTableCellElement} counts
   * @property {HTMLTableCellElement} status
   * @property {HTMLButtonElement} button
   */

  /** @type {Map<string, RowView>} */
  const views = new Map();
  let listCounter = 0;
  let headerFilled = false;
  /** @type {any} */
  let state = { rows: [], busy: false };

  /** @param {object} message */
  const post = (message) => vscode.postMessage(message);

  const applyAll = () => post({ type: 'applyAll', source: sourceInput.value });
  applyButton.addEventListener('click', applyAll);
  sourceInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') applyAll();
  });
  fetchButton.addEventListener('click', () => post({ type: 'fetch' }));
  refreshButton.addEventListener('click', () => post({ type: 'refresh' }));
  mergeCheckedButton.addEventListener('click', () => post({ type: 'mergeChecked' }));
  checkAll.addEventListener('change', () => post({ type: 'toggleAll', checked: checkAll.checked }));

  window.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'state') render(event.data);
  });

  /**
   * @param {HTMLDataListElement} list
   * @param {string[]} values
   */
  function fillList(list, values) {
    const key = values.join('\n');
    if (list.dataset.key === key) return;
    list.dataset.key = key;
    list.replaceChildren(
      ...values.map((value) => {
        const option = document.createElement('option');
        option.value = value;
        return option;
      }),
    );
  }

  /**
   * @param {string} id
   * @returns {RowView}
   */
  function createRow(id) {
    const tr = document.createElement('tr');
    const cell = () => tr.appendChild(document.createElement('td'));

    const check = document.createElement('input');
    check.type = 'checkbox';
    check.addEventListener('change', () => post({ type: 'toggle', id, checked: check.checked }));
    const checkCell = cell();
    checkCell.className = 'check';
    checkCell.appendChild(check);

    const name = cell();
    name.className = 'name';
    const branch = cell();
    branch.className = 'branch';

    const source = document.createElement('input');
    source.spellcheck = false;
    source.autocomplete = 'off';
    const list = document.createElement('datalist');
    list.id = `sources-${++listCounter}`;
    source.setAttribute('list', list.id);
    source.addEventListener('change', () => post({ type: 'setSource', id, source: source.value }));
    const sourceCell = cell();
    sourceCell.append(source, list);

    const counts = cell();
    counts.className = 'counts';
    const status = cell();

    const button = document.createElement('button');
    button.type = 'button';
    button.addEventListener('click', () => post({ type: button.dataset.action, id }));
    const actionCell = cell();
    actionCell.className = 'action';
    actionCell.appendChild(button);

    return { tr, check, name, branch, source, list, counts, status, button };
  }

  /**
   * @param {RowView} view
   * @param {any} row
   */
  function update(view, row) {
    const mergeable = row.status.canMerge && !row.busy;
    view.check.checked = row.checked && mergeable;
    view.check.disabled = !mergeable;
    view.check.setAttribute('aria-label', `Include ${row.name}`);
    view.name.textContent = row.name;
    view.name.title = row.root;
    view.branch.textContent = row.branch;
    if (document.activeElement !== view.source) view.source.value = row.source;
    view.source.disabled = row.busy;
    view.source.setAttribute('aria-label', `Branch to merge into ${row.name}`);
    fillList(view.list, row.sources);
    view.counts.textContent = row.counts;
    view.status.textContent = row.status.text;
    view.status.className = `status ${row.status.severity}`;
    if (row.status.canAbort) {
      view.button.textContent = 'Abort';
      view.button.dataset.action = 'abort';
      view.button.className = 'secondary';
      view.button.disabled = row.busy;
      view.button.setAttribute('aria-label', `Abort the merge in ${row.name}`);
    } else {
      view.button.textContent = 'Merge';
      view.button.dataset.action = 'merge';
      view.button.className = '';
      view.button.disabled = !mergeable || state.busy;
      view.button.setAttribute('aria-label', `Merge ${row.source} into ${row.name}`);
    }
  }

  /** @param {any} next */
  function render(next) {
    state = next;
    if (!headerFilled) {
      sourceInput.value = state.preferred;
      headerFilled = true;
    }
    fillList(allSources, state.allSources);

    const seen = new Set();
    for (const row of state.rows) {
      let view = views.get(row.id);
      if (!view) {
        view = createRow(row.id);
        views.set(row.id, view);
      }
      tbody.appendChild(view.tr);
      update(view, row);
      seen.add(row.id);
    }
    for (const [id, view] of views) {
      if (!seen.has(id)) {
        view.tr.remove();
        views.delete(id);
      }
    }

    const mergeable = state.rows.filter((/** @type {any} */ r) => r.status.canMerge && !r.busy);
    const checked = mergeable.filter((/** @type {any} */ r) => r.checked);
    checkAll.checked = mergeable.length > 0 && checked.length === mergeable.length;
    checkAll.indeterminate = checked.length > 0 && checked.length < mergeable.length;
    checkAll.disabled = mergeable.length === 0;
    mergeCheckedButton.textContent = checked.length > 0 ? `Merge Checked (${checked.length})` : 'Merge Checked';
    mergeCheckedButton.disabled = state.busy || checked.length === 0;
    fetchButton.disabled = state.busy;
    fetchButton.textContent = state.busy ? 'Fetching…' : 'Fetch All';
    empty.hidden = state.rows.length > 0;
  }

  post({ type: 'ready' });
})();
