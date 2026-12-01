# Copilot instructions for `dpresume`

Personal resume/portfolio site. **Next.js 16 (App Router, static export) + React 19**, plain
**JavaScript** (no TypeScript), package manager **pnpm**. Hosted on **GitHub Pages** (no Vercel).

Dependency versions are pinned exactly (no `^`) in the `catalog:` of `pnpm-workspace.yaml`;
`package.json` refers to them as `"catalog:"` (`catalogMode: strict`, `saveExact: true`). To bump
a dependency, edit the catalog and run `pnpm install`. The pnpm version stays pinned in
`package.json#packageManager`, because pnpm can't read it from the catalog.

## Commands

- `pnpm dev` — Next.js dev server.
- `pnpm build` — `next build`; with `output: "export"` this writes a fully static site to `./dist`
  (`distDir: "dist"` is the export target).
- `pnpm start` — serve `./dist` locally (`npx serve dist`) to check the production build.
- `pnpm lint` — ESLint 9 flat config (`eslint.config.mjs`, `eslint-config-next/core-web-vitals`)
  over `src`, with `--max-warnings 0` (zero-warning gate).
- `./build.sh` — clean-build `dist/`, then mirror it (wiping everything except `.git`, `.gitignore`,
  `README.md`, `CNAME`, `*.iml`) into the sibling `../devendraprasad1984.github.io`
  repo (GitHub Pages deploy; adds `.nojekyll` so `_next/` is served).

**There is no working test setup.** There is no `test` script and no jest config. The root
`__tests__/` folder is legacy CRA + enzyme (enzyme isn't installed and it imports paths such as
`../configs` and `../components/common/*` that no longer exist). Don't try to run it or treat it
as current.

## Architecture (the big picture)

- App Router lives in `src/app/`: `layout.jsx` (all global CSS imports, metadata, inline
  theme bootstrap script, CDN stylesheets) wraps every page in the client `src/components/appShell.jsx`.
- Pages: `/` (`app/page.jsx`), `/about`, `/projects`, `/resume`, `/apps`, `/apps/[id]`,
  `/js-concepts`, plus `not-found.jsx`. Each page file is a thin server component that exports
  `metadata` and renders the existing client component from `src/components/routes/*` or `src/apps/*`.
- `AppShell` swaps the **whole body component** for desktop vs mobile via `useMobile()`
  (`BodyDesktop` vs `BodyMobile`, which render `{children}`) — responsiveness is
  component-level, not just CSS. It also redirects legacy HashRouter URLs (`/#/about`) to `/about/`.
- Navigation uses `next/link` and `next/navigation` (`usePathname`, `useRouter`, `useParams`).
  `src/components/navigation/navLink.jsx` is a `Link` wrapper that adds the active class.
- `next.config.mjs`: `output: "export"`, `distDir: "dist"`, `trailingSlash: true` (each route → `route/index.html`
  for GitHub Pages), `images.unoptimized: true`. Static export means **no** API routes,
  middleware, server actions, or runtime dynamic params.
- **Mini-apps/demos** live under `src/apps/*`. They are loaded through `appMap` in
  `src/hooks/useAppSelectorComponentMap.js` (`next/dynamic` with `ssr: false`), keyed by
  `src/enums/appEnum.js`. To add a demo: add a key in `appEnum` (this also feeds
  `generateStaticParams` in `app/apps/[id]/page.jsx`), a `dynamic(...)` import, and an `appMap` entry.
- Anything using hooks, browser APIs or event handlers needs `"use client"`. Browser-only state
  (theme, random footer signature) uses `useSyncExternalStore` with a server snapshot so the
  static HTML hydrates without mismatches.
- Static content/data (projects, experiences, links, badges, colors, about) lives in `src/core/*`.
- DOM ids and element keys are centralized in `src/enums/DOMEnum.js`; layout sizing in
  `src/core/rootNames.js`.
- Static assets are in `public/` and referenced with absolute paths (`/images/...`, `/docs/...`).

## Repo layout caveat (important)

Everything in `public/` is copied verbatim into `dist/`, so keep it to assets the app actually
references. Unreferenced or source assets (e.g. the original logo, epub, docx) live in
`assets-archive/` and are not deployed.

This repository contains many **unrelated standalone projects** as sibling folders — e.g.
`webapps/`, `next-test/`, `payload-cms-test/`, `SanskarApp/`, `php-server/`, `node-server/`,
`npm-express-redis/`, `aws-tunnel/`, `oneliners/`. These are **not** part of the main Next.js app and
are not built with it. When working on the resume site, stay within `src/` and the root
config files; don't edit sibling projects (and ignore their own `README`/`CLAUDE.md`/`AGENTS.md`).

## Conventions

- The `oneliners` npm package is used heavily for utilities (e.g. `oneliners.core.coalesce`,
  `oneliners.core.isPresent`) — prefer it where the codebase already does.
- Styling is intentionally mixed: hand-written CSS in `src/styles/*`, Tailwind v4 via
  `@tailwindcss/postcss` (`postcss.config.mjs`, entry `src/styles/tailwind.css`), plus MUI, emotion, and styled-components are all present.
- Redux in `src/_redux/` uses **legacy** `redux` + `redux-thunk` (not Redux Toolkit) and no
  `<Provider>` is wired into `app/layout.jsx`/`AppShell` — treat it as demo/app-scoped state, not global
  app state.
- Secrets exist in `.npmrc` and `run-sonar-scanner.sh`; never surface, log, or commit them.
