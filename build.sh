#!/usr/bin/env bash
# Build the static Next.js export into ./dist (kept, git-ignored) and copy it into the GitHub Pages repo.
set -euo pipefail

cd "$(dirname "$0")"

DIST_DIR=dist
PAGES_REPO="${PAGES_REPO:-/Users/dpras01/dp/me/devendraprasad1984.github.io}"

# ./dist is not deleted here; Next refreshes it during export and it stays after the copy.
rm -rf .next/ out/
pnpm run build   # next.config.mjs: output "export" + distDir "dist"

if [[ ! -f "$DIST_DIR/index.html" ]]; then
  echo "build.sh: $DIST_DIR/index.html missing — static export failed" >&2
  exit 1
fi
# .nojekyll stops GitHub Pages from ignoring the _next/ folder.
touch "$DIST_DIR/.nojekyll"
echo "build.sh: bundle ready in ./$DIST_DIR"

if [[ ! -d "$PAGES_REPO" ]]; then
  echo "build.sh: $PAGES_REPO not found — skipping deploy copy" >&2
  exit 0
fi
# Remove previous build artefacts (old Vite assets + Next.js output), keep the repo itself.
rm -rf "$PAGES_REPO/assets/" "$PAGES_REPO/_next/" "$PAGES_REPO/dpresume.js" "$PAGES_REPO/dpresume.css"
cp -R "$DIST_DIR/." "$PAGES_REPO"
echo "build.sh: copied ./$DIST_DIR into $PAGES_REPO"
