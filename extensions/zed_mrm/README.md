# Multi-Repo Merge for Zed (`zed_mrm`)

Companion to `ij_mrm` (IntelliJ) and `vs_mrm` (VS Code), adapted to Zed's architecture.

## Why a Hybrid Architecture?

Zed's extension API (`zed_extension_api`, compiled to `wasm32-wasip2`) does **not** allow extensions to render custom GUI panels, tables, buttons, dialogs, or webviews inside the editor. To give you the full `ij_mrm` workflow in Zed, `zed_mrm` ships as three integrated pieces sharing one core engine (`src/logic.mjs` + `src/git.mjs`):

1. **Zed Extension + MCP Context Server** (`extension.toml`, `Cargo.toml`, `src/lib.rs`, `src/mcp-server.mjs`)
   - Exposes `mrm_status`, `mrm_fetch`, `mrm_merge`, `mrm_commit`, `mrm_push`, `mrm_log`, and `mrm_create_patch` directly to Zed's Agent Panel.
2. **Local Web UI** (`src/web-server.mjs`, `web/`)
   - Full `ij_mrm` / `vs_mrm` interactive table in your browser (`127.0.0.1` with per-session CSRF token):
     - Per-row **Merge** / **Abort**, **Commit (N)**, **Push (↑N / new)**, **Merge Checked**, **Commit All**, **Push All**, **Fetch All**, **Refresh**
     - **Bypass Git hooks** (commit) and **Bypass hooks on push** (`--no-verify`, `core.hooksPath=/dev/null`, `HUSKY=0`), persisted per workspace
     - **Log** tab with scope selector (`ALL`, `CURRENT`, `LOCAL`, `REMOTE`), live search, changed files list, inline unified diff viewer, `git difftool` launcher, copy hash, and `.patch` export/copy
3. **Interactive Terminal UI (TUI) & CLI** (`src/tui.mjs`, `src/cli.mjs`)
   - Keyboard-driven multi-repo table & commit log browser that runs directly inside Zed's integrated terminal via Zed Tasks (`zed-config/tasks.json`).

---

## Setup in Zed

### 1. Tasks & Keybindings (Works Immediately — Node.js only)

Copy the tasks from `zed-config/tasks.json` into your global `~/.config/zed/tasks.json` (or workspace `.zed/tasks.json`), and optionally add `zed-config/keymap.json` to `~/.config/zed/keymap.json`:

- **Command Palette → `task: spawn` → `Multi-Repo Merge: Open Web UI`** (or `Cmd+Alt+M`)
- **Command Palette → `task: spawn` → `Multi-Repo Merge: Open TUI`** (or `Cmd+Shift+M`)
- **Command Palette → `task: spawn` → `Multi-Repo Merge: Status`**
- **Command Palette → `task: spawn` → `Multi-Repo Merge: Fetch All`**

*(Optional)* Link `zed-mrm` globally so you can run `zed-mrm web` or `zed-mrm tui` from any terminal:

```bash
cd /Users/devendra/workspace/code/dpresume-vite/extensions/zed_mrm
npm link
```

### 2. MCP Context Server in Zed's Agent Panel

**Option A — Zero-Rust `settings.json` setup (works right now):**

Merge `zed-config/settings.example.json` into `~/.config/zed/settings.json`:

```json
{
  "context_servers": {
    "multi-repo-merge": {
      "command": "node",
      "args": [
        "/Users/devendra/workspace/code/dpresume-vite/extensions/zed_mrm/src/mcp-server.mjs"
      ],
      "env": {
        "ZED_MRM_DEFAULT_SOURCE": "origin/develop"
      }
    }
  }
}
```

*(Optionally set `"ZED_MRM_ROOTS": "/path/one:/path/two"` in `env` if you want to pin multiple workspace roots.)*

**Option B — Install as a Zed Dev Extension (requires `rustup`):**

Zed compiles local Dev Extensions to WebAssembly (`wasm32-wasip2`) via `rustup`:

1. Install Rust via `rustup` if not already installed:
   ```bash
   curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
   ```
2. In Zed, run **`zed: install dev extension`** from the Command Palette (`Cmd+Shift+P`) and select:
   `/Users/devendra/workspace/code/dpresume-vite/extensions/zed_mrm`

---

## CLI Usage

```bash
node src/cli.mjs web [roots...]                        # Start Web UI (auto-opens browser)
node src/cli.mjs tui [roots...]                        # Start interactive Terminal UI
node src/cli.mjs status [--source origin/develop]      # Print multi-repo table
node src/cli.mjs fetch [roots...]                      # git fetch --all --prune across repos
node src/cli.mjs merge [--source origin/develop] [-y]  # Merge --autostash --no-edit
node src/cli.mjs abort [--repo name]                   # git merge --abort
node src/cli.mjs commit -m "msg" [--bypass-hooks]      # git add --all && git commit
node src/cli.mjs push [--bypass-hooks] [-y]            # Push to upstream or origin (never --force)
node src/cli.mjs log <repo> [--scope ALL] [--query q]  # View commit history
```

## Testing

```bash
npm test
```

Runs unit tests (`test/logic.test.mjs`) plus real Git / bare-remote / hook / Web UI / MCP server integration tests (`test/git-integration.test.mjs`).
