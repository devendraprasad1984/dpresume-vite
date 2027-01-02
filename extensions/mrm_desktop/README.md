# Multi-Repo Merge Desktop (`mrm_desktop`)

Native cross-platform desktop application for **Multi-Repo Merge**, built with **Tauri v2** and a **pure Rust** Git backend while reusing the shared frontend UI from [`zed_mrm/web`](../zed_mrm/web).

## Architecture

- **Pure Rust Backend (`src-tauri/src/`):**
  - `logic.rs` — Pure merge/commit/push/log/patch rules & parsers
  - `git.rs` — Native `std::process::Command` Git execution, parallel `std::thread::scope` repo inspection & fetching, `--autostash` merging, hook-bypass commits/pushes, branch checkout, pull, stash, staging/discard, commit log, file diffs, `git difftool`, and patch export
  - `state.rs` — Cross-platform per-workspace preferences & recent folders (`~/.config/dev_mrm/state.json` on macOS/Linux, `%APPDATA%\dev_mrm\state.json` on Windows, migrating from `zed_mrm` automatically); defaults to **All Folders** on launch
  - `lib.rs` — Tauri v2 async commands + native OS folder/save dialogs (`tauri-plugin-dialog`)
- **Shared Frontend (`../zed_mrm/web/`):**
  - Branded **Multi-Repo Merge — Dev** (`index.html`, `styles.css`, `app.js`), running seamlessly in both **Tauri Desktop** (`window.__TAURI__.core.invoke`) and **`dev-mrm web`** (`fetch('/api/...')`) with zero duplicated UI code.

---

## Prerequisites

- **Git** (`git` on `PATH`)
- **Rust** via `rustup` (`rustc` + `cargo`)
- **Tauri CLI** (either `cargo install tauri-cli --version "^2"` or Node.js + `npm install` for `@tauri-apps/cli`)
- **Platform build tools:**
  - **macOS:** Xcode Command Line Tools (`xcode-select --install`)
  - **Linux:** `libwebkit2gtk-4.1-dev`, `build-essential`, `libssl-dev`, `libgtk-3-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`
  - **Windows:** Visual Studio C++ Build Tools + WebView2 (preinstalled on Windows 10/11)

---

## Build & Run

### 1. Run Pure Rust Tests

```bash
cd /Users/devendra/workspace/code/dpresume-vite/extensions/mrm_desktop
cargo test --manifest-path src-tauri/Cargo.toml
```

### 2. Install Tauri CLI (once)

```bash
cargo install tauri-cli --version "^2"
```

*(Alternatively, run `npm install -D @tauri-apps/cli` inside `mrm_desktop` and use `npm run dev` / `npm run build:mac`.)*

### 3. Run in Development Mode

```bash
cargo tauri dev
```

### 4. Build Installable App (`.app` + `.dmg` on macOS, `.exe`/`.msi` on Windows, `.AppImage`/`.deb` on Linux)

```bash
# macOS (.app and .dmg)
cargo tauri build --bundles app,dmg

# All platform targets
cargo tauri build
```

Built macOS bundles are output to:
- `src-tauri/target/release/bundle/macos/Multi-Repo Merge.app`
- `src-tauri/target/release/bundle/dmg/Multi-Repo Merge_0.1.0_*.dmg`

---

## License

[MIT](./LICENSE)
