/** @type {import('next').NextConfig} */
const nextConfig = {
  // GitHub Pages: emit a fully static site into ./out
  output: "export",
  trailingSlash: true,
  images: {unoptimized: true},
  reactStrictMode: true,
  // Restrict file tracing/turbopack to this app, not the sibling projects at the repo root.
  turbopack: {root: import.meta.dirname},
};

export default nextConfig;
