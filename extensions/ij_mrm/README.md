# Multi-Repo Merge (local IntelliJ plugin)

Replaces the repository dropdown of **Git › Merge…** with one table of every Git repository in the project's loaded modules:

| ☑ | Repository | Current branch | Merge from ▾ | Behind / ahead | Status | | |
|---|---|---|---|---|---|---|---|
| ☑ | andor-nextjs | DISC-35-headless-app | origin/develop | ↓12 ↑3 | 12 commits to merge | **Merge** | **Commit (3)** |

- **Merge from:** set it once at the top, then **Apply to All** (or press Enter). You can override it per row. The value is remembered per project, and defaults to `origin/develop`.
- **Merge** (per row) or **Merge Checked** (all checked rows). Both ask for confirmation first.
- **Fetch All** and **Refresh** are at the bottom left. Rows also refresh when a repository changes and when the window regains focus.
- Merges run IntelliJ's own merge engine (`GitBranchWorker`, the same one `GitBrancher.merge` uses): local changes are smart-stashed, conflicts open the resolver, and checked rows that merge the same branch run as one operation, so IntelliJ can roll them all back together.
- A row can't be merged while its repository is in a detached HEAD, a merge, a rebase, or a cherry-pick or revert, or when it has nothing to merge.
- **Only repositories inside a loaded module are listed.** IntelliJ keeps Git roots from **Settings › Version Control › Directory Mappings** even after a project is unloaded, and a mapping can point at a folder that isn't in the project at all. Those roots are skipped and named in a note under the table. To get rid of one for good, remove its mapping.

### Commit

- **Commit** (per row, showing the number of changed files) or **Commit All** (every row with local changes, checked or not). Both open one message box, which remembers the last message.
- Each commit runs `git add --all` (tracked and untracked files, respecting `.gitignore`), then `git commit -m <message>`. A repository with nothing staged is reported as "Nothing to commit".
- **Bypass Git hooks** (checkbox under the table, also in the message box, remembered per project) adds `--no-verify`, plus `-c core.hooksPath=/dev/null` and `HUSKY=0`, so pre-commit, commit-msg, post-commit and husky or lint-staged hooks are all skipped. `--no-verify` alone would still run `post-commit`.
- Commit All carries on after a failure. Each row shows its result (`Committed abc1234: …`, or the hook's last error line), and a notification lists every repository with the hook output of the first failure. Full git output is also written to `idea.log`.
- Commit doesn't push, and a row can't commit during a merge, rebase, cherry-pick or revert, or in a detached HEAD.

### Push

- **Push** (per row, showing `↑N` commits ahead, or `new` when the branch has no upstream) or **Push All** (every row with something to push). A confirmation lists each repository, target and commit count first.
- Pushes the current branch to its upstream. Without one, it creates the same-named branch on `origin` (or on the only remote) with `--set-upstream`. With several remotes and no `origin` the row can't push.
- Never forces. A push the remote rejects (it has commits you don't) is reported as "Push rejected, merge or pull first".
- **Bypass hooks on push** (separate checkbox, remembered per project) adds `--no-verify`, `-c core.hooksPath=/dev/null` and `HUSKY=0`, so pre-push and husky hooks are skipped.
- Push All carries on after a failure, with per-row results and a notification like Commit.

Open it from **Git › Merge Across Repositories…** (just below **Merge…**), or from Find Action (⇧⌘A).

### Window or docked

The same table works two ways, with the same buttons and settings (Merge from, hook checkboxes):

- **As a window:** **Git › Merge Across Repositories…** opens the modeless dialog. Its **Dock** button (bottom left) closes it and shows the tool window instead.
- **Docked:** the **Multi-Repo Merge** tool window (bottom stripe, or **Git › Show Multi-Repo Merge Tool Window**). Like any tool window it can be moved to any side, floated, undocked, split or put in its own window. Its buttons sit under the table. The title bar has **Reload Repository List** and **Open as Window**.
- The tool window rebuilds its table when IntelliJ finds or drops a Git root, and refreshes rows each time it's shown. Both can be open at once, and each refreshes when a repository changes.

## Install

```bash
cd ~/dp/code/andor_ij/multi-repo-merge-plugin
./gradlew buildPlugin        # writes build/distributions/multi-repo-merge-0.1.0.zip
```

Then in IntelliJ go to **Settings › Plugins › ⚙ › Install Plugin from Disk…**, pick the zip, and restart if asked.

## Develop

| Command | What it does |
|---|---|
| `./gradlew test` | Unit tests for the pure logic: `MergeLogicTest.kt`, and `CommitLogicTest.kt`, which also commits in temporary real Git repositories with failing pre-commit, commit-msg and husky hooks, with and without bypass, and `PushLogicTest.kt`, which pushes to a temporary bare remote (pre-push and husky hooks, new branch, rejection, Push All) |
| `./gradlew verifyPlugin` | JetBrains Plugin Verifier against the installed IDE |
| `./gradlew runIde` | Starts a sandbox IDE with the plugin installed |

- **Builds against the installed IDE** (`localIdePath` in `gradle.properties`), so no IDE is downloaded. IntelliJ 2026.3 is compiled for Java 25, so the build uses Homebrew `openjdk@25` (`org.gradle.java.installations.paths`).
- **`untilBuild` is open-ended**, but git4idea is not a stable API. After a major IDE update, run `./gradlew buildPlugin verifyPlugin` again and reinstall the plugin.
- **`verifier-ignored-problems.txt`** ignores Plugin Verifier false positives. On 2026.3 the verifier can't read the modules of `plugins/platform-vcs-plugin` (`intellij.platform.vcs.dvcs`, `intellij.platform.vcs` and `intellij.platform.vcs.impl`), so it reports `dvcs.repo`, `VcsNotifier` and `VcsDirtyScopeManager` as missing even though `plugin.xml` declares those modules and the IDE's own Git plugin uses them.

## Not supported

- The merge options of the built-in dialog: `--no-ff`, `--squash`, `--no-commit` and `-m`. `GitBranchWorker.merge` doesn't take them.
- Rebase.
- Picking files to commit, amend, sign-off, force push and choosing a push target other than the upstream. Use the Commit and Push dialogs for those.

Use **Git › Merge…** for those.

## Git

This folder is local only. Its `.gitignore` is `*`, so nothing here is ever committed, even if a parent folder becomes a repository.
