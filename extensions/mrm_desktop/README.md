# Multi-Repo Merge (`mrm`)

A fast, open-source multi-repository Git workbench available as a **native cross-platform Desktop App** (Tauri v2 + pure Rust), **Browser Web UI**, **Terminal TUI**, **CLI**, and **MCP Server** (with Zed, IntelliJ, and VS Code integrations).

Manage dozens of microservices or workspace repositories from one table — inspect ahead/behind counts, merge, stage/unstage, commit (with optional hook bypass), push, pull, stash, switch branches, browse commit logs, view side-by-side diffs, and export patches.

---

## Key Features

- **Multi-Repo Merge & Sync Table**
  - Automatically discovers Git repositories across **All Folders** you've opened (default view), or filter to a single workspace folder from the dropdown.
  - Shows current branch, target merge branch (`origin/develop` default, configurable globally or per repo), `↓behind ↑ahead` counts, and live status.
  - **Merge / Merge Checked:** Runs `git merge --autostash --no-edit` in parallel; detects conflicts and offers one-click **Abort**.
  - **Fetch All & Pull All:** Fetch or pull (`--autostash`) across every repository at once.
- **Full Working-Tree Git Operations (Repository Inspector)**
  - Click any repository row to inspect both **Changed** (staged, unstaged, untracked, conflicted) and **Unchanged** tracked files with instant search.
  - **Stage**, **Unstage**, and confirmed **Discard** on individual files.
  - **Working-Tree Diff Viewer:** Click to preview unified diff, or **double-click** for a full-width **Side-by-Side / Unified Diff Viewer**.
  - **Inline Commit Composer:** Write commit messages right in **Merge & Sync** (`Cmd/Ctrl+Enter` to commit) targeting **Active Repo**, **Checked Files**, or **All Dirty Repos**, with **Amend**, **Bypass Git hooks**, and **Commit & Push**.
  - **Branch & Stash Controls:** Switch branches, create new branches, **Stash** (`-u`), and **Pop Stash**.
- **Commit & Push Across Repos**
  - **Commit All** stages and commits every dirty repository with one message; continues on failures and shows hook error details.
  - **Push / Push All** pushes to upstream (or sets upstream on `origin`/sole remote, never forced).
  - Separate **Bypass Git hooks** (commit) and **Bypass hooks on push** toggles (`--no-verify` + `core.hooksPath=/dev/null` + `HUSKY=0`), persisted per workspace.
- **Commit Log, Diff Viewer & Patches**
  - Scope filters (`Local and remote`, `Current branch`, `All local`, `All remote`), live search, changed files list, **double-click Side-by-Side / Unified Diff Viewer**, external `git difftool` launcher, copy hash, and `.patch` copy/save.

---

## Install & Use

### Option 1: Desktop App (macOS `.dmg` / `.app`)

1. Download `Multi-Repo Merge_0.1.0_aarch64.dmg` from Releases (or build it below).
2. Open the `.dmg` and drag **Multi-Repo Merge.app** to **Applications**.
3. On first launch, click **Open Folder…** in the top bar and select one or more folders containing your Git repositories. Your folders are remembered and combined under **All Folders** automatically.

*(macOS Gatekeeper note: If building/downloading unsigned, right-click the app → **Open**, or run `xattr -cr "/Applications/Multi-Repo Merge.app"`.)*

### Option 2: CLI, Terminal TUI & Web UI (macOS / Linux / Windows)

Requires **Node.js >= 20** and **Git** (zero external npm dependencies):

```bash
git clone https://github.com/devendraprasad1984/mrm_dev.git
cd mrm_dev
npm link
```

Then run from any workspace folder:

```bash
mrm_dev web      # Open the full Web UI in your browser
mrm_dev tui      # Open the interactive keyboard-driven Terminal UI
mrm_dev status   # Print multi-repo status table in terminal
mrm_dev --help   # See all CLI subcommands (merge, commit, push, fetch, log, mcp)
```

*(See [`mrm_dev/README.md`](../mrm_dev/README.md) for Zed Dev Extension, Zed Tasks, and MCP setup.)*

---

## Build Desktop App from Source

### Prerequisites

- **Git** (`git` on `PATH`)
- **Rust** via `rustup` (`rustc` + `cargo`)
- **Platform dependencies:**
  - **macOS:** Xcode Command Line Tools (`xcode-select --install`)
  - **Linux:** `libwebkit2gtk-4.1-dev`, `build-essential`, `libssl-dev`, `libgtk-3-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`
  - **Windows:** Visual Studio C++ Build Tools + WebView2 (preinstalled on Windows 10/11)

### Build & Test

```bash
cd extensions/mrm_desktop

# Run pure Rust unit & Git integration tests
cargo test --manifest-path src-tauri/Cargo.toml

# Run in development mode
npx --yes @tauri-apps/cli@2 dev

# Build installable release bundle (.app + .dmg on macOS, .exe/.msi on Windows, .AppImage/.deb on Linux)
npx --yes @tauri-apps/cli@2 build
```

Built macOS artifacts are written to:
- `src-tauri/target/release/bundle/macos/Multi-Repo Merge.app`
- `src-tauri/target/release/bundle/dmg/Multi-Repo Merge_0.1.0_aarch64.dmg`

---

## Architecture

- **Pure Rust Backend (`src-tauri/src/`):** `logic.rs`, `git.rs` (parallel `std::thread::scope` inspection & fetching), `state.rs` (persists in `~/.config/mrm_dev/state.json` or `%APPDATA%\mrm_dev\state.json`), and `lib.rs` (Tauri v2 async commands + native OS folder/save dialogs).
- **Shared Frontend (`../mrm_dev/web/`):** `index.html`, `styles.css`, and `app.js` power both the Tauri Desktop App (`window.__TAURI__.core.invoke`) and `mrm_dev web` (`fetch('/api/...')`) with zero duplicated UI code.

---

## Buy Me a Coffee

If **Multi-Repo Merge** saves you time across your repositories, consider buying me a coffee!

- **UPI (India):** `iamdev007@ptyes`

---

## License

[MIT](./LICENSE)
