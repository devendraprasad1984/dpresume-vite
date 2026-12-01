import {PHASE_DEVELOPMENT_SERVER} from "next/constants.js";

/** @type {(phase: string) => import('next').NextConfig} */
export default function nextConfig(phase) {
  return {
    // GitHub Pages: emit a fully static site into ./dist (a custom distDir is the export target).
    // `next dev` keeps its caches in .next so builds wiping ./dist don't break a running dev server.
    output: "export",
    distDir: phase === PHASE_DEVELOPMENT_SERVER ? ".next" : "dist",
    trailingSlash: true,
    images: {unoptimized: true},
    reactStrictMode: true,
    // Restrict file tracing/turbopack to this app, not the sibling projects at the repo root.
    turbopack: {
      root: import.meta.dirname,
      // react-code-blocks only uses PrismAsyncLight; the stock one emits ~280 per-language chunks.
      resolveAlias: {"react-syntax-highlighter": "./src/lib/prismAsyncLight.js"},
    },
  };
}
