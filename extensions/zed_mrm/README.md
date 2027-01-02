# Multi-Repo Merge (`dev-mrm` / Zed Adapter)

Generic, reusable open-source multi-repo Git workbench (**Web UI**, **Terminal UI**, **CLI**, **MCP Context Server**, and **Zed Extension** host adapter) — companion to [`ij_mrm`](../ij_mrm), [`vs_mrm`](../vs_mrm), and [`mrm_desktop`](../mrm_desktop).

## Architecture & Where the UI Lives

Zed's extension API (`zed_extension_api`, compiled to `wasm32-wasip2`) does not allow extensions to render custom GUI panels, sidebar views, tables, buttons, dialogs, or webviews inside the editor.

> **Important:** Installing `zed_mrm` as a Zed Dev Extension does **not** add a new sidebar icon or native table panel inside Zed — it registers the **`multi-repo-merge` MCP Context Server** in Zed's **Agent Panel**. To use the interactive table UI, launch the **Terminal TUI** inside Zed's terminal (`zed-mrm tui` or `Cmd+Shift+M`) or the **Local Web UI** in your browser (`zed-mrm web` or `Cmd+Alt+M`).

To bring the full multi-repo workflow to Zed, `zed_mrm` pairs three interfaces powered by one zero-dependency Node.js engine (`src/logic.mjs` + `src/git.mjs`):

1. **Zed Extension + MCP Context Server** (`extension.toml`, `Cargo.toml`, `src/lib.rs`, `src/mcp-server.mjs`)
   - Registers `[context_servers.multi-repo-merge]` in Zed's Agent Panel with tools:
     `mrm_status`, `mrm_fetch`, `mrm_merge`, `mrm_commit`, `mrm_push`, `mrm_log`, `mrm_create_patch`.
2. **Local Web UI** (`src/web-server.mjs`, `web/`)
   - Full browser dashboard (`127.0.0.1`, guarded by a per-session `X-Zed-Mrm-Token` header):
     - **Merge & Sync tab:** per-row & bulk **Merge** (`git merge --autostash --no-edit`), **Abort**, **Commit (N)** / **Commit All** (`git add --all`), **Push (↑N / new)** / **Push All** (never forced), **Fetch All**, **Refresh**, and **Bypass Git hooks** / **Bypass hooks on push** (`--no-verify`, `core.hooksPath=/dev/null`, `HUSKY=0`), persisted per workspace.
     - **Log tab:** repository & scope selectors (`ALL`, `CURRENT`, `LOCAL`, `REMOTE`), live search, changed files list, inline unified diff + `git difftool` launcher, copy hash, and `.patch` copy/download.
3. **Interactive Terminal UI (TUI) & CLI** (`src/tui.mjs`, `src/cli.mjs`)
   - Keyboard-driven multi-repo table & commit log viewer that runs inside Zed's integrated terminal via Zed Tasks (`zed-config/tasks.json`).

---

## Prerequisites

- **Git** (`git` on `PATH`)
- **Node.js >= 20** (`node` on `PATH` — zero external npm dependencies required; `npm link` exposes both `dev-mrm` and `zed-mrm`)
- **Rust via `rustup`** *(required by Zed to compile the extension to WebAssembly)*:
  - Zed specifically looks for a **`rustup`** toolchain so it can compile to `wasm32-wasip2`. (If you installed Rust via Homebrew/Nix instead of `rustup`, install `rustup` or ensure `wasm32-wasip2` is installed in that toolchain.)

---

## Step-by-Step: Compile & Install as a Zed Dev Extension

### 1. Clone / Navigate to the Source Directory

```bash
git clone https://github.com/devendraprasad1984/dpresume-vite.git
cd dpresume-vite/extensions/zed_mrm
```

### 2. Install Rust (`rustup`) and the `wasm32-wasip2` Target

If `rustup` is not installed yet:

```bash
# macOS / Linux
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
source "$HOME/.cargo/env"
```

Add the WebAssembly target Zed requires:

```bash
rustup target add wasm32-wasip2
```

Verify your toolchain:

```bash
rustc --version
rustup target list --installed | grep wasm32-wasip2
```

### 3. Compile from Source & Run Tests

```bash
# Run unit & Git integration tests (11 tests, zero npm dependencies)
npm test

# Verify the Rust Wasm extension compiles cleanly
cargo build --release --target wasm32-wasip2
# Output: target/wasm32-wasip2/release/multi_repo_merge.wasm
```

*(Note: When you install a Dev Extension in Zed, Zed also runs `cargo` automatically against `Cargo.toml` — running `cargo build` first verifies everything compiles before loading it in Zed.)*

### 4. Load the Dev Extension in Zed

1. Open **Zed**.
2. Open the Command Palette (`Cmd+Shift+P` on macOS, `Ctrl+Shift+P` on Linux/Windows).
3. Run **`zed: install dev extension`** (or open **`zed: extensions`** and click **Install Dev Extension**).
4. Select the **root directory** of this extension (the folder containing `extension.toml`), e.g. `.../zed_mrm` — **do not** select `target/wasm32-wasip2/release`.
5. Zed compiles the Rust crate to Wasm and registers the `multi-repo-merge` MCP context server.

> **Using the MCP server in Zed's Agent Panel:**
> Open the Agent Panel settings (`Settings → AI → MCP Servers` or `settings.json`) and enable `multi-repo-merge`. When using the Dev Extension, configure only `"settings"` under `"multi-repo-merge"` (you do not need `"command"`/`"args"`):
>
> ```json
> {
>   "context_servers": {
>     "multi-repo-merge": {
>       "settings": {
>         "workspace_roots": ["/path/to/your/workspace"],
>         "default_source": "origin/develop"
>       }
>     }
>   }
> }
> ```

---

## Step-by-Step: Enable Web UI, TUI, and Keybindings in Zed

Because Zed extensions cannot draw custom sidebars or tables yet, install the `zed-mrm` CLI command and wire it to Zed Tasks for instant access to the **Web UI** and **Terminal TUI**:

### 1. Link `zed-mrm` Globally

```bash
cd /path/to/zed_mrm
npm link
```

Verify it works:

```bash
zed-mrm --help
```

### 2. Add Zed Tasks & Keybindings

Copy the entries from:
- `zed-config/tasks.json` → `~/.config/zed/tasks.json` (or `.zed/tasks.json` in your project)
- `zed-config/keymap.json` → `~/.config/zed/keymap.json`

Then inside Zed:
- Press **`Cmd+Shift+M`** (or `task: spawn` → **Multi-Repo Merge: Open TUI**) to open the interactive TUI inside Zed's terminal.
- Press **`Cmd+Alt+M`** (or `task: spawn` → **Multi-Repo Merge: Open Web UI**) to launch the full browser dashboard for the current `$ZED_WORKTREE_ROOT`.

---

## Alternative: Quick Start Without Rust (`settings.json` only)

If you don't want to install `rustup` yet, you can still use both the MCP server and the Web UI / TUI with just Node.js:

1. Run `npm link` inside `zed_mrm`.
2. Add `zed-config/settings.example.json` to `~/.config/zed/settings.json`:
   ```json
   {
     "context_servers": {
       "multi-repo-merge": {
         "command": "zed-mrm",
         "args": ["mcp"],
         "env": {
           "ZED_MRM_DEFAULT_SOURCE": "origin/develop"
         }
       }
     }
   }
   ```
3. Add `zed-config/tasks.json` to `~/.config/zed/tasks.json`.

---

## CLI Reference

```bash
zed-mrm web [--port <n>] [--no-open] [roots...]       # Start Web UI (Merge + Log tabs)
zed-mrm tui [roots...]                                # Start interactive Terminal UI
zed-mrm mcp                                           # Run stdio MCP Context Server
zed-mrm status [--source <branch>] [--json] [roots...]
zed-mrm fetch [roots...]                              # git fetch --all --prune
zed-mrm merge [--source <branch>] [--repo <name>] [-y] [roots...]
zed-mrm abort [--repo <name>] [roots...]              # git merge --abort
zed-mrm commit -m "msg" [--bypass-hooks] [--repo <name>] [roots...]
zed-mrm push [--bypass-hooks] [--repo <name>] [-y] [roots...]
zed-mrm log <repo> [--scope ALL|CURRENT|LOCAL|REMOTE] [--query <q>] [--limit <n>]
```

---

## Troubleshooting

- **Dev extension build fails in Zed (`running rustc: No such file or directory`):**
  - **Restart Zed completely (`Cmd+Q` on macOS, then reopen Zed)** if you installed `rustup` while Zed was already running — Zed captures your shell `PATH` at startup and won't see `~/.cargo/bin/rustc` until restarted.
  - If launching Zed from Spotlight/Dock still doesn't pick up `~/.cargo/bin`, ensure `. "$HOME/.cargo/env"` is in `~/.zshenv` (or launch Zed from a terminal where `which rustc` succeeds).
  - Run `zed: open log` from the Command Palette, or launch Zed from a terminal with `zed --foreground` to inspect compiler errors.
  - Ensure `rustup` (not only Homebrew `rust`) is installed and `rustup target list --installed` includes `wasm32-wasip2`.
  - Confirm `cargo build --release --target wasm32-wasip2` succeeds directly in the `zed_mrm` directory.
- **Dev extension fails with `No extension manifest found`:**
  - Make sure you picked the root `zed_mrm` folder containing `extension.toml`, not `target/` or `target/wasm32-wasip2/release`.
- **MCP server fails to start or times out (`Context server request timeout`):**
  - Ensure `node` (>= 20) is available on your `PATH`.
  - Pass explicit `workspace_roots` in `context_servers.multi-repo-merge.settings` (or `ZED_MRM_ROOTS` env var) if your repos are outside the process working directory.
  - Run `zed: open log` and check `Zed.log` for `multi-repo-merge` messages.

---

## Publishing / Open Source Notes

This directory includes an MIT `LICENSE` file at the extension root (required by Zed's extension registry CI). To publish to the official Zed Extension Store:

1. Host `zed_mrm` in a public Git repository (either its own repo or a submodule path with `extension.toml`, `Cargo.toml`, `src/`, and `LICENSE`).
2. Fork [`zed-industries/extensions`](https://github.com/zed-industries/extensions), add your extension as a Git submodule under `extensions/`, and register it in `extensions.toml`.
3. Open a pull request against `zed-industries/extensions`.

---

## License

[MIT](./LICENSE)
