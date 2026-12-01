#!/usr/bin/env bash
# Build the static Next.js export and copy it into the GitHub Pages repo.
set -euo pipefail

PAGES_REPO=~/dp/me/devendraprasad1984.github.io

rm -rf .next/ out/
pnpm run build

# Remove previous build artefacts (old Vite assets + Next.js output), keep the repo itself.
rm -rf "$PAGES_REPO/assets/" "$PAGES_REPO/_next/" "$PAGES_REPO/dpresume.js" "$PAGES_REPO/dpresume.css"
# .nojekyll stops GitHub Pages from ignoring the _next/ folder.
touch out/.nojekyll
cp -r out/. "$PAGES_REPO"
