#!/usr/bin/env bash
# Build the static Next.js export into a fresh ./dist (kept, git-ignored) and mirror it into the GitHub Pages repo.
set -euo pipefail

cd "$(dirname "$0")"

DIST_DIR=dist
PAGES_REPO="${PAGES_REPO:-/Users/devendra/workspace/code/devendraprasad1984.github.io}"

# Start from a clean slate; ./dist is recreated by the export and kept afterwards.
rm -rf out/ "$DIST_DIR/"
pnpm run build   # next.config.mjs: output "export" + distDir "dist"

if [[ ! -f "$DIST_DIR/index.html" ]]; then
  echo "build.sh: $DIST_DIR/index.html missing — static export failed" >&2
  exit 1
fi
find "$DIST_DIR" -name .DS_Store -delete
# .nojekyll stops GitHub Pages from ignoring the _next/ folder.
touch "$DIST_DIR/.nojekyll"
echo "build.sh: bundle ready in ./$DIST_DIR ($(du -sh "$DIST_DIR" | cut -f1))"

if [[ ! -d "$PAGES_REPO" ]]; then
  echo "build.sh: $PAGES_REPO not found — skipping deploy copy" >&2
  exit 0
fi
# Wipe the Pages repo so it mirrors ./dist exactly; keep only git metadata and repo-level files.
find "$PAGES_REPO" -mindepth 1 -maxdepth 1 \
  ! -name .git ! -name .gitignore ! -name README.md ! -name CNAME ! -name '*.iml' \
  -exec rm -rf {} +
cp -R "$DIST_DIR/." "$PAGES_REPO"
echo "build.sh: mirrored ./$DIST_DIR into $PAGES_REPO"
