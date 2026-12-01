/** @type {import('next').NextConfig} */
const nextConfig = {
  // GitHub Pages: emit a fully static site into ./dist (a custom distDir is the export target)
  output: "export",
  distDir: "dist",
  trailingSlash: true,
  images: {unoptimized: true},
  reactStrictMode: true,
  // Restrict file tracing/turbopack to this app, not the sibling projects at the repo root.
  turbopack: {root: import.meta.dirname},
};

export default nextConfig;
