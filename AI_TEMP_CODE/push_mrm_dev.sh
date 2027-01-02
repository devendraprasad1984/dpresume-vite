#!/usr/bin/env bash
set -euo pipefail

SRC_EXT="/Users/devendra/workspace/code/dpresume-vite/extensions"
STAGE="$(mktemp -d /tmp/mrm_dev_push.XXXXXX)"
trap 'rm -rf "$STAGE"' EXIT

# 1) Root: mrm_dev (CLI/TUI/Web/MCP/Zed extension)
rsync -a \
  --exclude='.git' \
  --exclude='node_modules' \
  --exclude='target' \
  --exclude='*.wasm' \
  --exclude='.DS_Store' \
  --exclude='notes.txt' \
  "$SRC_EXT/mrm_dev/" "$STAGE/"

# 2) desktop/: mrm_desktop (Tauri v2 pure Rust desktop app)
mkdir -p "$STAGE/desktop"
rsync -a \
  --exclude='.git' \
  --exclude='node_modules' \
  --exclude='src-tauri/target' \
  --exclude='src-tauri/gen' \
  --exclude='.DS_Store' \
  --exclude='notes.txt' \
  "$SRC_EXT/mrm_desktop/" "$STAGE/desktop/"

# Point desktop frontendDist to root ../web inside standalone mrm_dev repo
python3 - <<PY
from pathlib import Path
p = Path("$STAGE/desktop/src-tauri/tauri.conf.json")
p.write_text(p.read_text().replace("../../mrm_dev/web", "../../web"))
r = Path("$STAGE/desktop/README.md")
r.write_text(r.read_text().replace("../mrm_dev/web", "../web").replace("../mrm_dev/README.md", "../README.md"))
PY

# 3) editors/vscode/: vs_mrm source
mkdir -p "$STAGE/editors/vscode"
rsync -a \
  --exclude='.git' \
  --exclude='node_modules' \
  --exclude='dist' \
  --exclude='.DS_Store' \
  --exclude='notes.txt' \
  "$SRC_EXT/vs_mrm/" "$STAGE/editors/vscode/"

# 4) editors/intellij/: ij_mrm source
mkdir -p "$STAGE/editors/intellij"
rsync -a \
  --exclude='.git' \
  --exclude='.gradle' \
  --exclude='build' \
  --exclude='*.zip' \
  --exclude='*.jar' \
  --exclude='.DS_Store' \
  --exclude='notes.txt' \
  "$SRC_EXT/ij_mrm/" "$STAGE/editors/intellij/"

# Replace ij_mrm's local-only '*' .gitignore with a standard Gradle .gitignore for the repo
cat > "$STAGE/editors/intellij/.gitignore" <<'EOF'
.gradle/
build/
*.zip
.DS_Store
EOF

# Update root .gitignore to cover Cargo.lock or keep desktop clean
cat > "$STAGE/.gitignore" <<'EOF'
node_modules/
target/
desktop/src-tauri/target/
desktop/src-tauri/gen/
*.wasm
.DS_Store
notes.txt
EOF

cd "$STAGE"
npm test

git init -b main
git remote add origin https://github.com/devendraprasad1984/mrm_dev.git
git add .
git status --short
git commit -m "Initial open-source release of mrm_dev (CLI, Web UI, TUI, MCP, Tauri desktop, Zed/VS Code/IntelliJ)"
git push -u origin main
