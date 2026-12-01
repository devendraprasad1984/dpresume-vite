# dpresume

Personal resume/portfolio site built with **Next.js (App Router) + React**, JavaScript, statically
exported and hosted on GitHub Pages.

```bash
pnpm install
pnpm dev      # local dev server
pnpm lint     # zero-warning ESLint gate
pnpm build    # static export to ./dist
pnpm start    # serve ./dist locally
./build.sh    # clean-build ./dist and mirror it into ../devendraprasad1984.github.io
```

App code lives in `src/` (routes in `src/app/`) and static assets in `public/`. Other root
folders are unrelated standalone projects.
