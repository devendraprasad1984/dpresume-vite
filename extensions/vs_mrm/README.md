# Multi-Repo Merge (VS Code)

A local VS Code extension. It shows every open Git repository in one table, with a **Merge** button on each row. It's the VS Code version of the IntelliJ plugin in `andor_ij/multi-repo-merge-plugin`.

It isn't published, and it's never committed: `vscode-plugins/.gitignore` ignores everything.

## What it does

Run **Git: Merge Across Repositories…** from the Command Palette (⇧⌘P), or click the merge icon in the Source Control title bar.

| | Repository | Branch | Merge from | ↓ Behind ↑ Ahead | Status | |
|---|---|---|---|---|---|---|
| ☑ | andor-nextjs | DISC-35-headless-app | origin/develop | ↓3 ↑7 | 3 commits to merge | **Merge** |

- **Merge from** (toolbar) and **Apply to All** set the source branch for every row. The choice is saved per workspace and defaults to `origin/develop`. Each row can also be changed separately; its field suggests that repository's remote and local branches.
- **Merge** (per row) or **Merge Checked** asks for confirmation. It then saves open files and runs `git merge --autostash --no-edit <branch>` in each repository, in parallel.
  - Local changes are stashed first and re-applied afterwards. If the merge stops on a conflict, they're re-applied once you commit or abort the merge.
- **Conflicts:** the row shows how many files are conflicted and an **Abort** button. Resolve the files in Source Control (VS Code's merge editor), then commit there.
- **Fetch All** runs `git fetch --all` through VS Code's Git extension, so your usual credentials work.
- **Refresh** re-reads every repository. The table also refreshes itself when a repository changes, and when you return to the tab.
- **Merge is disabled** when the branch is already up to date, HEAD is detached, a rebase, merge, cherry-pick or revert is in progress, or the source branch doesn't exist.

## Opening several repositories

VS Code only lists repositories that are open in the window. To see the three AndOr repos together, open `../andor-repos.code-workspace` (File › Open Workspace from File…).

## Install

```sh
cd ~/dp/code/andor_ij/vscode-plugins/multi-repo-merge
npm install
npm run package          # creates dist/multi-repo-merge.vsix
code --install-extension dist/multi-repo-merge.vsix
```

If the `code` command isn't on your PATH, use Extensions view › `…` › **Install from VSIX…** instead.

## Develop

| Command | What it does |
|---|---|
| `npm test` | Unit tests for `src/logic.js` (Node's built-in test runner) |
| `npm run typecheck` | Type-checks the JavaScript (`// @ts-check` with strict TypeScript) |
| `npm run package` | Builds `dist/multi-repo-merge.vsix` |

To debug, open this folder in VS Code and press F5 (**Run Extension**). That starts a second window with the extension loaded.

## Files

- `src/extension.js`: registers the command and gets the Git extension API.
- `src/panel.js`: the webview panel, the table state, and merge, abort and fetch.
- `src/git.js`: the git commands. Read-only commands set `GIT_OPTIONAL_LOCKS=0`, so the table doesn't trigger its own refreshes.
- `src/logic.js`: pure logic (parsing and row status), unit-tested in `test/logic.test.js`.
- `media/`: the webview script and styles. They use VS Code theme colours and a strict Content-Security-Policy.

## Limitations

- **No cross-repository rollback.** Each repository merges on its own; a conflict in one doesn't undo the others. IntelliJ's merge can roll them back.
- **No merge options in the table.** It can't use `--no-ff`, `--squash`, a custom message or rebase. Use **Git: Merge…** (or the terminal) for those.
- **Fast-forwards when possible.** Git's defaults apply, so a branch that's only behind moves forward without a merge commit, just as `git merge` does.
- **Closes on window reload.** The table isn't restored when the VS Code window reloads; run the command again.
